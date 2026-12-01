import { useState, useRef, useEffect, useSyncExternalStore } from 'react'
import FileImage from '../shared/FileImage'
import { tileFile, picKey, picSeed } from '../../lib/pics'
import { sendFiles, onUploads, uploadsOf } from '../../lib/uploads'
import { fastDeleteOn, deleteNow, undoAdded } from '../../lib/fastDelete'
import CropAny, { cropAnyOn } from '../CropAny'
import { usePickFile, ON_PHONE } from '../shared/PickFile'
import { useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import toast from 'react-hot-toast'
import StopX, { waitToast, stopper, wasStopped } from '../shared/StopX'
import api from '../../services/api'
import { useFileCapture } from '../../context/FileCaptureContext'
import FullBodyCropper from '../FullBodyCropper'
import PastePreview from '../PastePreview'
import { pasteFiles, pasteInfo } from '../../lib/clipPaste'
import RefineCompare from '../RefineCompare'
import { printFileOnPhone } from '../../lib/phoneApp'
import { onPhone } from '../../lib/phoneMode'
import { trayFilesDropped, trayFilesFromClip, typingIn, tapMode } from '../../lib/trayDrag'

const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '')

/** Print a stored file (the slip's PDF) straight from the page. */
async function printFile(f) {
  const url = `/api/files/${f.id}/download`
  try {
    if (window.Capacitor?.Plugins?.AdalDiscovery?.printPdf) {
      const { fileBlob } = await import('../../cloud/adapter.js')
      const data = await fileBlob(f.id)
      if (!data) throw new Error('This file is not in the online copy yet')
      const typed = new Blob([data], { type: f.mimetype || data.type || 'application/pdf' })
      await printFileOnPhone(typed, f.original_name || f.filename)
      return
    }
    const blob = await (await fetch(url)).blob()
    const src = URL.createObjectURL(new Blob([blob], { type: f.mimetype || blob.type || 'application/pdf' }))
    const frame = document.createElement('iframe')
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
    frame.src = src
    frame.onload = () => {
      setTimeout(() => {
        try { frame.contentWindow.focus(); frame.contentWindow.print() } catch { window.open(src, '_blank') }
      }, 300)
      setTimeout(() => { frame.remove(); URL.revokeObjectURL(src) }, 60000)
    }
    document.body.appendChild(frame)
  } catch {
    window.open(url, '_blank')
  }
}

/**
 * Her passport from Musaned's HR Pool (the "Add from Musaned" run): needs her
 * passport number to find her there — asked for when the profile has none.
 */
async function addFromMusaned(profileId, navigate) {
  try {
    const { data: p } = await api.get(`/profiles/${profileId}`)
    let pp = String(p.passport_number || '').trim()
    if (!pp) {
      pp = String(prompt('Her passport number (to find her on Musaned):') || '').trim().toUpperCase()
      if (!pp) return
      await api.put(`/profiles/${profileId}`, { passport_number: pp })
    }
    let template_id = null
    try { template_id = Number(localStorage.getItem('adal-musaned-cv-template')) || null } catch {}
    const { data } = await api.post(`/profiles/${profileId}/automations/musaned_cv_import/start`, template_id ? { template_id } : {})
    toast.success('Musaned opens — type the sign-in code when it asks', { duration: 6000 })
    navigate(`/profiles/${profileId}?run=${data.runId}&t=${Date.now()}`)
  } catch (e) { toast.error(e?.response?.data?.error || e.message, { duration: 8000 }) }
}

export default function FieldCard({ field, profileId, onFileUpdate, cvReadiness = null }) {
  const navigate = useNavigate()
  const isCVField = field.name === 'CV'
  const cvReady = isCVField && cvReadiness?.can_generate
  const cvBlockers = cvReadiness?.cv_blockers || []
  const { capturedFiles } = useFileCapture()
  // What is being put in this box (lib/uploads.js): shown at once, saved behind.
  const box = `${profileId}/${field.id}`
  const coming = useSyncExternalStore(onUploads, () => uploadsOf(box))
  const root = useRef(null)
  // The Paste button (lib/clipPaste.js): Photo and Full Body Photo show it first in their frame
  // (PastePreview), saved on Save; every other box takes it at once, as Ctrl+V does (the owner, 2026-11-26).
  const [paste, setPaste] = useState(null)        // { on, here }
  const [pasted, setPasted] = useState(null)      // File[] being looked at
  const [reading, setReading] = useState(false)
  useEffect(() => { let alive = true; pasteInfo().then(i => alive && setPaste(i)); return () => { alive = false } }, [])
  const pasteNow = async () => {
    if (reading) return
    setReading(true)
    try {
      const files = await pasteFiles({ here: !!paste?.here })
      if (isPhotoSlot && files.length === 1 && /^image\//.test(files[0].type)) setPasted(files)
      else if (files.length > 1) handleMultiUpload(files)
      else handleFileSelect(files[0])
    }
    catch (e) { toast.error(e.message, { id: `paste-${field.id}`, duration: e.why === 'nothing' ? 5000 : 9000 }) }
    finally { setReading(false) }
  }
  const savePasted = (files, format) => {
    setPasted(null)
    if (files.length > 1) return handleMultiUpload(files)
    handleFormatChoice(format || 'image', files[0])
  }
  const [refining, setRefining] = useState(false)
  const [compare, setCompare] = useState(false)   // the faithful Refine's before / after
  const [pendingFile, setPendingFile] = useState(null)
  // Full Body Photo: cropped to the CV's 1:3 shape before it is uploaded.
  const [cropFile, setCropFile] = useState(null)
  const isFullBody = field.name === 'Full Body Photo'
  const isPhotoSlot = field.name === 'Photo' || isFullBody
  const [previewFile, setPreviewFile] = useState(null) // PREVIEW_MODAL_MARKER
  const [downloadFiles, setDownloadFiles] = useState([])
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState(false)
  const [isDragOver, setIsDragOver] = useState(false)
  const fileInputRef = useRef(null)
  // Camera · Gallery · Files — one file goes through the crop, several go straight in.
  const pick = usePickFile({ accept: 'image/*,application/pdf,video/*', multiple: true,
    onFiles: (files) => { if (field.files?.length || files.length > 1) handleMultiUpload(files); else handleFileSelect(files[0]) } })
  
  // Counter to prevent flickering when dragging over child elements
  const dragCounter = useRef(0)
  const multiInputRef = useRef(null) // MULTI_UPLOAD_MARKER
  // ✂ Crop on a saved picture (components/CropAny.jsx): the crop goes in as a new picture, the original is not changed.
  const [cropOf, setCropOf] = useState(null)
  const cropped = (file) => { if (isPhotoSlot) handleFormatChoice('image', file); else handleMultiUpload([file]) }

  const handleFileSelect = (file) => {
    if (!file) return
    // Validate it's a real File object
    if (!(file instanceof File) && !(file instanceof Blob)) {
      console.error('Invalid file object:', file)
      toast.error('Invalid file type')
      return
    }
    if (isFullBody && /^image\//.test(file.type || '')) { setCropFile(file); return }
    // Her photo: one click or drop and it is in (kept as an image, no format question).
    if (isPhotoSlot && /^image\//.test(file.type || '')) { handleFormatChoice('image', file); return }
    setPendingFile(file)
  }

  const handleFormatChoice = async (targetFormat, direct = null) => {
    const file = direct || pendingFile
    if (!file) return
    setPendingFile(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
    await sendFiles({
      key: box, url: `/profiles/${profileId}/fields/${field.id}/upload`, files: [file], name: 'file', fields: { targetFormat },
      onSaved: (res, url) => {
        const files = res.data.files
        const shown = tileFile({ name: field.name, files })
        const same = url && /^image\//.test(shown?.mimetype || '') && shown.id === files?.[0]?.id
        if (same) picSeed(picKey(shown), url)
        // Undo only when nothing was there before (an upload that replaced one is not undone here: the old is in the Trash).
        const added = !(field.files || []).length ? files : null
        if (!added || !undoAdded({ files: added, what: targetFormat ? 'Saved' : 'Uploaded', after: () => onFileUpdate(field.id, []) }))
          toast.success(targetFormat ? 'Saved' : 'Uploaded')
        onFileUpdate(field.id, files)
        return same
      },
    }).catch(() => {})   // (said in the box, with Try again)
  }
  const handleMultiUpload = async (fileList) => {
    if (!fileList || fileList.length === 0) return
    // One full body photo, cropped like any other upload of it.
    const firstImage = isFullBody && Array.from(fileList).find(f => /^image\//.test(f.type || ''))
    if (firstImage) { if (multiInputRef.current) multiInputRef.current.value = ''; setCropFile(firstImage); return }
    const files = Array.from(fileList)
    if (multiInputRef.current) multiInputRef.current.value = ''
    await sendFiles({
      key: box, url: `/profiles/${profileId}/fields/${field.id}/files`, files,
      onSaved: (res) => {
        const now = (f) => onFileUpdate(field.id, f)
        api.get(`/profiles/${profileId}/fields`, { adalNoCache: true }).then(r => now(r.data.find(x => x.id === field.id)?.files || []))
          .catch(() => now([...(field.files || []), ...(res.data?.files || [])]))
        if (!undoAdded({ files: res.data?.files, what: `${files.length} file(s) added`, after: () => api.get(`/profiles/${profileId}/fields`, { adalNoCache: true }).then(r => onFileUpdate(field.id, r.data.find(x => x.id === field.id)?.files || [])).catch(() => {}) }))
          toast.success(`${files.length} file(s) added`)
      },
    }).catch(() => {})
  }


  // --- DRAG & DROP HANDLERS ---

  const handleDragEnter = (e) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current++
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDragOver(true)
    }
  }

  const handleDragLeave = (e) => {
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current--
    if (dragCounter.current === 0) {
      setIsDragOver(false)
    }
  }

  const handleDragOver = (e) => {
    // CRITICAL: Must preventDefault to allow drop
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy'
    }
  }

  const handleDrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setIsDragOver(false)
    dragCounter.current = 0

    let fileToUpload = null

    // 1. Check for External File (from Desktop/Finder)
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      fileToUpload = e.dataTransfer.files[0]
    }
    // 2. Tray files (one or several, from the tray or its arrival pop-up)
    else if (e.dataTransfer.getData('application/x-tray-file-id') || window.__DRAGGED_TRAY_FILE__) {
      const list = trayFilesDropped(e, capturedFiles)
      if (list.length > 1) { handleMultiUpload(list); return }
      fileToUpload = list[0] || null
    }

    if (fileToUpload) {
      handleFileSelect(fileToUpload)
    } else {
      // Only show error if it wasn't a text drag (e.g. dragging text selection)
      if (e.dataTransfer.types.includes('Files')) {
        toast.error('Could not read file')
      }
    }
  }

  // Ctrl+V (Cmd+V) with the mouse over this box: the clipboard's picture or
  // file — or tray files copied with Ctrl+C in the tray — goes into THIS box,
  // the same way as a drop (a full body photo is cropped first). Not while
  // typing in a text box.
  const [hovered, setHovered] = useState(false)
  const showPasteHint = hovered && !tapMode()
  useEffect(() => {
    const onPaste = (e) => {
      if (!root.current?.matches(':hover')) return
      // The cursor left in a search box: a picture goes into this box all the same (text goes to the
      // search box). It was ignored, and people pasted twice (2026-11-25).
      const pictures = [...(e.clipboardData?.items || [])].some(i => i.kind === 'file') && !(e.clipboardData?.getData('text/plain') || '').trim()
      if (!pictures && (typingIn(document.activeElement) || typingIn(e.target))) return
      let files = Array.from(e.clipboardData?.files || [])
      if (!files.length) {
        for (const item of e.clipboardData?.items || []) if (item.kind === 'file') { const f = item.getAsFile(); if (f) files.push(f) }
      }
      if (!files.length) files = trayFilesFromClip(e.clipboardData?.getData('text/plain') || '', capturedFiles)
      if (!files.length) return
      e.preventDefault()
      e.stopImmediatePropagation() // not into the tray as well
      if (files.length > 1) handleMultiUpload(files)
      else handleFileSelect(files[0])
    }
    document.addEventListener('paste', onPaste, true)
    return () => document.removeEventListener('paste', onPaste, true)
  }, [capturedFiles, field])

  // --- OTHER HANDLERS ---

  const handleDelete = async (fileId) => {
    // At once, Undo in the toast (lib/fastDelete.js); the PC does it behind.
    if (fastDeleteOn()) {
      const before = field.files || []
      const f = before.find(x => x.id === fileId)
      const refresh = () => api.get(`/profiles/${profileId}/fields`, { adalNoCache: true }).then(res => { const u = res.data.find(x => x.id === field.id); onFileUpdate(field.id, u ? u.files : []) }).catch(() => {})
      deleteNow({ url: `/files/${fileId}`, what: f?.original_name || `${field.name} file`, id: `file-${fileId}`,
        gone: () => onFileUpdate(field.id, before.filter(x => x.id !== fileId)), back: () => { onFileUpdate(field.id, before); refresh() }, after: refresh })
      return
    }
    if (!confirm('Delete this specific file?')) return
    try {
      await api.delete(`/files/${fileId}`)
      toast.success('File deleted')
      const res = await api.get(`/profiles/${profileId}/fields`)
      const updatedField = res.data.find(f => f.id === field.id)
      onFileUpdate(field.id, updatedField ? updatedField.files : [])
    } catch (err) {
      console.error('Delete error:', err)
      toast.error('Delete failed')
    }
  }

  const handleDownloadClick = async () => {
    try {
      const res = await api.get(`/profiles/${profileId}/fields/${field.id}/files`)
      setDownloadFiles(res.data)
      setIsDownloadModalOpen(true)
    } catch {
      toast.error('Failed to load files')
    }
  }

  const isImage = (f) => f?.mimetype?.startsWith('image/')
  // Photo and Full Body Photo: the newest picture is shown (it is the one the CV takes; a refined one is newest).
  const mainFile = tileFile(field)

  return (
    <div
      ref={root}
      data-field-name={field.name}
      className={`panel p-2.5 sm:p-4 flex flex-col gap-2 sm:gap-3 relative bg-white dark:bg-slate-800 border rounded-xl shadow-sm transition-all duration-200 ${
        isDragOver
          ? 'border-teal-500 ring-2 ring-teal-500/30 bg-teal-50/50 dark:bg-teal-900/10 scale-[1.02]'
          : 'border-slate-200 dark:border-slate-700'
      }`}
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      {showPasteHint && !isDragOver && (
        <>
          <span aria-hidden="true" className="pointer-events-none absolute inset-0 z-[1] rounded-xl ring-2 ring-[var(--primary)] ring-offset-0" />
          <span className="pointer-events-none absolute -top-2.5 right-3 z-[2] rounded-full bg-[var(--primary)] px-2 py-0.5 text-[10px] font-semibold text-white shadow dark:text-[#140e38]">{MAC ? '⌘V' : 'Ctrl+V'} to paste here</span>
        </>
      )}
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <h3 className="font-display text-[13px] sm:text-sm font-bold leading-tight text-slate-800 dark:text-slate-100 flex items-center gap-2 min-w-0">
          {field.name}
          {(field.name === 'Self Video' || field.name === 'Photo') && (
            <span className="text-[10px] px-2 py-0.5 bg-purple-100 text-purple-700 dark:bg-purple-900/40 dark:text-purple-300 rounded-full font-medium">Multiple OK</span>
          )}
        </h3>
        
        <div className="flex items-center gap-1 sm:gap-2">
          {field.name === 'Appointment Slip' && field.files?.length > 0 && (
            <button
              type="button"
              onClick={() => printFile(field.files.reduce((a, b) => (b.id > a.id ? b : a)))}
              className="text-[10px] px-2 py-0.5 rounded-md bg-slate-800 text-white hover:bg-slate-700 dark:bg-slate-600 dark:hover:bg-slate-500 font-semibold"
              title="Print the newest slip"
            >🖨 Print</button>
          )}
          {(field.name === 'Photo' || field.name === 'Full Body Photo') && isImage(mainFile) && !onPhone() && (
            <button
              type="button"
              disabled={refining}
              onClick={async () => {
                // The faithful Refine (before / after, a person keeps it); the old one only when this PC turned it off.
                try { if ((await api.get('/photo-refine/status', { adalNoCache: true })).data?.faithful) { setCompare(true); return } } catch {}
                setRefining(true)
                const s = stopper()
                const t = waitToast('Refining the picture… (up to a minute)', { onStop: () => { s.stop(); setRefining(false) }, said: 'Stopped waiting. The PC may still finish it: a refined picture then shows here, the original kept.' })
                try {
                  const { data } = await api.post(`/files/${mainFile.id}/refine`, {}, { timeout: 300000, signal: s.signal })
                  const res = await api.get(`/profiles/${profileId}/fields`)
                  const updated = res.data.find(f => f.id === field.id)
                  onFileUpdate(field.id, updated ? updated.files : [])
                  toast.success(`Refined to ${data.width}×${data.height}${data.ai ? ' with AI' : ''} — the original is kept below`, { id: t, duration: 6000 })
                } catch (e) { if (!wasStopped(e)) toast.error(e.response?.data?.error || 'Refine failed', { id: t }) }
                setRefining(false)
              }}
              className="text-[10px] px-2 py-0.5 rounded-md bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50 font-semibold"
              title="Clean the picture, make it a little more beautiful and 4K — the same girl; the original stays"
            >{refining ? '⏳' : '✨'}<span className="hidden sm:inline"> {refining ? 'Refining…' : 'Refine'}</span></button>
          )}
          {compare && <RefineCompare file={mainFile} fieldName={field.name} onClose={() => setCompare(false)}
            onKept={async () => { const res = await api.get(`/profiles/${profileId}/fields`); const u = res.data.find(f => f.id === field.id); onFileUpdate(field.id, u ? u.files : []) }} />}
          {paste?.on && (
            <button type="button" data-testid="field-paste" onClick={pasteNow} disabled={reading}
              className="text-[10px] px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 hover:bg-teal-100 dark:bg-teal-900/30 dark:text-teal-400 disabled:opacity-50"
              title="Put what is copied into this box (a picture, or a file copied in Explorer) — you see it first">
              {reading ? '⏳' : '📋'}<span className="hidden sm:inline"> Paste</span></button>
          )}
          <button
            type="button"
            data-tour="field-upload"
            onClick={pick.open}
            className="text-[10px] px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 hover:bg-teal-100 dark:bg-teal-900/30 dark:text-teal-400 disabled:opacity-50"
            title="Add more files to this field"
          >＋<span className="hidden sm:inline"> Add files</span></button>
          <input
            ref={multiInputRef}
            type="file"
            multiple
            className="hidden"
            accept="image/*,application/pdf,video/*"
            onChange={(e) => handleMultiUpload(e.target.files)}
          />
        </div>
{field.files?.length > 0 && (
          <span className="chip bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-400 ring-1 ring-teal-200 dark:ring-teal-800 text-[10px] px-2 py-0.5 rounded-full font-medium">
            {field.files.length}<span className="hidden sm:inline"> file{field.files.length > 1 ? 's' : ''}</span>
          </span>
        )}
      </div>

      {/* CV_AUTO_LINK — special panel for CV field */}
      {isCVField && cvReadiness && (
        cvReady ? (
          <div className="rounded-lg border-2 border-teal-400 bg-teal-50/70 dark:bg-teal-900/20 p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-teal-500 text-white flex items-center justify-center text-[11px] font-bold">✓</span>
              <span className="text-xs font-semibold text-teal-800 dark:text-teal-300">Ready to generate</span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400">All required info is available for this profile.</p>
            <button
              type="button"
              onClick={() => navigate(`/cvs/new?profile=${profileId}&auto=1`)}
              className="w-full py-2 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-700 transition-colors"
            >
              📄 Preview &amp; Download CV
            </button>
            <p className="text-[10px] text-slate-400 text-center">Or upload a custom file below</p>
          </div>
        ) : (
          <div className="rounded-lg border-2 border-amber-300 bg-amber-50/70 dark:bg-amber-900/20 p-3 space-y-2">
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-amber-400 text-white flex items-center justify-center text-[11px] font-bold">!</span>
              <span className="text-xs font-semibold text-amber-800 dark:text-amber-300">CV not ready</span>
            </div>
            <ul className="text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5 list-disc list-inside">
              {cvBlockers.slice(0, 4).map((b, i) => <li key={i}>{b}</li>)}
              {cvBlockers.length > 4 && <li>+{cvBlockers.length - 4} more…</li>}
            </ul>
            {/* SMART_FIX_MARKER — smart fix button */}
            <button
              type="button"
              onClick={() => {
                const needsPhoto = cvBlockers.some(b => /photo/i.test(b))
                if (needsPhoto) {
                  const el = document.querySelector('[data-field-name="Photo"]')
                    || document.querySelector('[data-field-name="Full Body Photo"]')
                  if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); return }
                }
                // Otherwise go to the CV form where the fields can be filled inline
                navigate(`/cvs/new?profile=${profileId}`)
              }}
              className="w-full py-1.5 text-[11px] font-semibold rounded-lg border border-amber-400 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/40 transition-colors"
            >
              {cvBlockers.some(b => /photo/i.test(b)) ? 'Scroll to photo upload ↓' : 'Open CV form to fill →'}
            </button>
          </div>
        )
      )}

      {/* What is being put here: shown at once */}
      {coming.map(u => (
        <div key={u.id} data-testid="upload-coming" data-state={u.state} className="flex flex-col gap-1.5">
          {u.url && <div className="relative aspect-square w-full overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700"><img src={u.url} alt="" className="h-full w-full object-cover" /></div>}
          {u.state === 'failed' ? (
            <div className="rounded-lg bg-red-50 p-2 text-xs text-red-700 dark:bg-red-900/20 dark:text-red-300">
              Not saved: {u.why}
              <div className="mt-1 flex gap-2">
                <button type="button" onClick={u.retry} className="rounded-md bg-red-600 px-2 py-1 font-semibold text-white hover:bg-red-700">↻ Try again</button>
                <button type="button" onClick={u.forget} className="rounded-md border border-red-300 px-2 py-1 font-semibold">Leave it</button>
              </div>
            </div>
          ) : <p className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400"><span className="min-w-0 flex-1">{u.state === 'stopping' ? 'Stopping — asking the PC whether it arrived…' : u.state === 'again' ? `${u.why} It is sent again by itself.` : `Saving${u.url ? '' : ` ${u.name}`}…`}</span>
            {u.state !== 'stopping' && <StopX title="Stop saving it" onStop={async () => {
              const r = await u.stop?.()
              const said = { saved: 'It had already reached the PC: it is saved.', 'not saved': 'Stopped: it is not saved.', unknown: 'Stopped. The PC did not say whether it arrived — look at the box in a moment.' }
              toast(said[r] || said.unknown, { icon: '✋', id: `stop-${u.id}`, duration: 6000 })
            }} />}</p>}
        </div>
      ))}

      {/* Content Area */}
      {coming.some(u => u.url) ? null : field.files?.length > 0 ? (
        <div className="flex flex-col gap-3">
          <div className={`relative w-full overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 ${
            field.name === 'Self Video' ? 'aspect-video' : 'aspect-square'
          }`}>
            {field.name === 'Self Video' && field.files[0] ? (
              <video 
                src={`/api/files/${field.files[0].id}/download`} 
                controls 
                className="h-full w-full object-cover rounded"
                muted
              />
            ) : isImage(mainFile) ? (
              <FileImage
                src={`/api/files/${mainFile.id}/thumbnail`}
                keep={picKey(mainFile)}
                alt=""
                className="h-full w-full object-cover cursor-zoom-in transition-transform hover:scale-[1.02]"
                onClick={() => setPreviewFile(mainFile)}
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center text-slate-400 dark:text-slate-500 gap-2">
                <svg className="h-10 w-10" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
                <span className="text-xs font-medium">Document</span>
              </div>
            )}
          </div>
          <div className="space-y-2 max-h-32 overflow-y-auto custom-scrollbar pr-1">
            {field.files.map(f => (
              <div key={f.id} className="flex items-center justify-between p-2 bg-slate-50 dark:bg-slate-900/50 rounded-lg border border-slate-200 dark:border-slate-700 group">
                <div className="flex items-center gap-2 overflow-hidden flex-1 min-w-0">
                  <div className={`w-6 h-6 rounded flex items-center justify-center shrink-0 ${isImage(f) ? 'bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400' : 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400'}`}>
                    {isImage(f) ? (
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                    ) : (
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
                    )}
                  </div>
                  <span className="text-xs text-slate-600 dark:text-slate-300 truncate font-medium" title={f.original_name}>{f.original_name}</span>
                </div>
                <div className="flex gap-1 shrink-0 ml-2">
                  <a href={`/api/files/${f.id}/download`} data-name={f.original_name || undefined} target="_blank" rel="noopener noreferrer" className="p-1.5 text-slate-400 hover:text-teal-600 hover:bg-teal-50 dark:hover:bg-teal-900/30 rounded-md transition-colors" title="Download">
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                  </a>
                  {isImage(f) && cropAnyOn() && (
                    <button type="button" onClick={() => setCropOf(f)} className="p-1.5 text-slate-400 hover:text-sky-600 hover:bg-sky-50 dark:hover:bg-sky-900/30 rounded-md transition-colors" title="Crop" data-crop-file={f.id}>✂</button>
                  )}
                  <button type="button" onClick={() => handleDelete(f.id)} className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-md transition-colors" title="Delete">
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.133 21H7.867a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                  </button>
                </div>
              </div>
            ))}
          </div>
          {cropOf && <CropAny file={cropOf} onCropped={cropped} onClose={() => setCropOf(null)} />}
        </div>
      ) : (
        <div onClick={isPhotoSlot ? (e) => { if (!e.target.closest('button')) pick.open() } : undefined}
          className={`${isPhotoSlot ? 'cursor-pointer ' : ''}flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed bg-slate-50/50 dark:bg-slate-900/50 py-6 text-center transition-all duration-200 ${
          isDragOver ? 'border-teal-500 bg-teal-50 dark:bg-teal-900/20' : 'border-slate-200 dark:border-slate-700 hover:border-teal-400 hover:bg-teal-50/50 dark:hover:bg-teal-900/10'
        }`}>
          <svg className={`h-8 w-8 transition-colors ${isDragOver ? 'text-teal-500' : 'text-slate-300 dark:text-slate-600'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" /></svg>
          {field.name === 'Passport' && !isDragOver ? (
            // No passport yet: scan one from the files here, or copy hers from Musaned's HR Pool.
            <div className="flex w-full flex-col gap-1.5 px-3">
              <button type="button" onClick={pick.open}
                className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700">📁 Scan from my files</button>
              {!onPhone() && <button type="button" onClick={() => addFromMusaned(profileId, navigate)}
                className="rounded-lg border border-teal-300 px-3 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50 dark:border-teal-700 dark:text-teal-300 dark:hover:bg-teal-900/20">📥 Add from Musaned</button>}
            </div>
          ) : (
          <button type="button" onClick={pick.open}
            className="cursor-pointer text-xs font-semibold text-teal-700 dark:text-teal-400 hover:text-teal-800 dark:hover:text-teal-300 disabled:opacity-60">
            {isDragOver ? 'Drop files here!' : ON_PHONE ? '📷 Camera · 🖼️ Gallery · 📁 Files' : 'Click to upload (or drop files here)'}
          </button>
          )}
          <input type="file" ref={fileInputRef} className="hidden" />
          <span className="text-[10px] text-slate-400 dark:text-slate-500">Max 10MB (Image or PDF)</span>
        </div>
      )}

      {pick.element}

      {pasted && <PastePreview field={field} files={pasted} onCancel={() => setPasted(null)} onSave={savePasted} />}

      {/* Upload Format Modal */}
      {cropFile && (
        <FullBodyCropper
          file={cropFile}
          onCancel={() => { setCropFile(null); if (fileInputRef.current) fileInputRef.current.value = '' }}
          onDone={(f) => { setCropFile(null); handleFormatChoice('image', f) }}
        />
      )}

      {/* On top of the page itself (a portal): inside the card its glass and hover showed through and made it flicker. */}
      {pendingFile && createPortal(
        <div className="fixed inset-0 bg-black/60 z-[95] flex items-center justify-center p-4" onClick={() => setPendingFile(null)}>
          <div className="solid-sheet bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden border border-slate-200 dark:border-slate-700" onClick={e => e.stopPropagation()}>
            <div className="p-5 border-b border-slate-100 dark:border-slate-700">
              <h4 className="font-bold text-slate-800 dark:text-white text-lg">Choose Save Format</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">File: {pendingFile.name}</p>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-sm text-slate-600 dark:text-slate-300 text-center">We will save both the original and the converted version.</p>
              <div className="grid grid-cols-2 gap-3">
                <button onClick={() => handleFormatChoice('image')} className="flex flex-col items-center gap-2 p-4 bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400 border border-blue-200 dark:border-blue-800 rounded-xl hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors">
                  <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                  <span className="font-semibold text-sm">Image</span>
                </button>
                <button onClick={() => handleFormatChoice('pdf')} className="flex flex-col items-center gap-2 p-4 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-800 rounded-xl hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors">
                  <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
                  <span className="font-semibold text-sm">PDF</span>
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-50 dark:bg-slate-900/50 border-t border-slate-100 dark:border-slate-700 flex justify-end">
              <button onClick={() => setPendingFile(null)} className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg transition-colors">Cancel</button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Download Format Modal */}
      {isDownloadModalOpen && createPortal(
        <div className="fixed inset-0 bg-black/60 z-[95] flex items-center justify-center p-4" onClick={() => setIsDownloadModalOpen(false)}>
          <div className="solid-sheet bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden border border-slate-200 dark:border-slate-700" onClick={e => e.stopPropagation()}>
            <div className="p-5 border-b border-slate-100 dark:border-slate-700 flex justify-between items-center">
              <h3 className="font-bold text-slate-800 dark:text-white text-lg">Download Format</h3>
              <button onClick={() => setIsDownloadModalOpen(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <div className="p-4 space-y-2 max-h-80 overflow-y-auto custom-scrollbar">
              {downloadFiles.map(f => (
                <a key={f.id} href={`/api/files/${f.id}/download`} className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-teal-50 dark:hover:bg-teal-900/20 hover:border-teal-300 dark:hover:border-teal-800 transition-colors group">
                  <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${isImage(f) ? 'bg-blue-100 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400' : 'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400'}`}>
                    {isImage(f) ? (
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                    ) : (
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-200 truncate">{f.original_name}</p>
                    <p className="text-xs text-slate-400 dark:text-slate-500">{f.mimetype?.includes('pdf') ? 'PDF Document' : 'Image File'}</p>
                  </div>
                  <svg className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                </a>
              ))}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Full-screen file preview — Portal + Telegram style */}
      {previewFile && createPortal(
        <div
          className="fixed inset-0 z-[99999] bg-black/95 flex items-center justify-center p-6"
          onClick={() => setPreviewFile(null)}
        >
          {/* Top bar */}
          <div
            className="absolute top-0 left-0 right-0 px-6 py-4 flex items-center justify-between z-10"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="text-white/70 text-xs font-medium truncate max-w-[60%]">
              {previewFile.original_name}
            </span>
            <div className="flex items-center gap-2">
              <a
                href={`/api/files/${previewFile.id}/download`}
                data-name={previewFile.original_name || undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
                title="Download"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
              </a>
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
                title="Close"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                    d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          {/* Media */}
          {previewFile.mimetype?.startsWith('image/') ? (
            <div className="relative min-h-[12rem] min-w-[16rem] rounded-3xl" onClick={(e) => e.stopPropagation()}>
              <FileImage
                src={`/api/files/${previewFile.id}/download`}
                under={`/api/files/${previewFile.id}/thumbnail`}
                underKeep={picKey(previewFile)}
                alt={previewFile.original_name}
                className="max-w-[92vw] max-h-[88vh] object-contain rounded-3xl shadow-2xl select-none"
                draggable={false}
              />
            </div>
          ) : previewFile.mimetype?.includes('pdf') ? (
            <iframe
              src={`/api/files/${previewFile.id}/download#toolbar=1&view=FitH`}
              title={previewFile.original_name}
              onClick={(e) => e.stopPropagation()}
              className="w-[92vw] h-[88vh] rounded-3xl bg-white shadow-2xl border-0"
            />
          ) : (
            <div className="text-center text-white/70" onClick={(e) => e.stopPropagation()}>
              <p className="text-sm mb-3">No preview available.</p>
              <a
                href={`/api/files/${previewFile.id}/download`}
                className="inline-block px-4 py-2 rounded-lg bg-teal-600 text-white text-sm hover:bg-teal-700"
              >
                Download
              </a>
            </div>
          )}
        </div>,
        document.body
      )}

    </div>
  )
}
