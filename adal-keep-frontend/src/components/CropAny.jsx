import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import api from '../services/api'
import { off } from '../lib/offSwitch'

/**
 * The Scan button's crop for any picture already saved (the owner, 2026-12-01: "crop on every device, not only after a
 * scan"). The stored picture itself is opened (never its small copy); a frame dragged over it (mouse or finger) takes that
 * part at the picture's own pixels, nothing resized: a PNG stays PNG, anything else a JPEG at full quality. The original is
 * not changed: the box takes the crop as a new picture (a box that holds one, like Photo, keeps the old in the Trash).
 * Off: ADAL_CROP_ANY=0 on the PC (asked once a window), or ?adal_off=cropany.
 */
let on = (() => { try { return localStorage.getItem('adal-crop-any') !== '0' } catch { return true } })()
api.get('/app/crop-any').then(r => { on = r.data?.on !== false; try { localStorage.setItem('adal-crop-any', on ? '1' : '0') } catch {} }).catch(() => {})
export const cropAnyOn = () => on && !off('cropany')

export default function CropAny({ file, onCropped, onClose }) {
  const [url, setUrl] = useState(null)
  const [err, setErr] = useState('')
  const [sel, setSel] = useState(null)
  const [busy, setBusy] = useState(false)
  const box = useRef(null)
  const drag = useRef(null)
  useEffect(() => {
    let u = null, alive = true
    api.get(`/files/${file.id}/download`, { responseType: 'blob', timeout: 120000 })
      .then(r => { if (!alive) return; u = URL.createObjectURL(r.data); setUrl(u) })
      .catch(() => alive && setErr('The picture could not be opened.'))
    return () => { alive = false; if (u) URL.revokeObjectURL(u) }
  }, [file.id])
  useEffect(() => { const esc = (e) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc) }, [onClose])
  const at = (e) => { const r = box.current.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) } }
  const down = (e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = at(e); setSel(null) }
  const move = (e) => { if (!drag.current) return; const p = at(e), s = drag.current; setSel({ x0: Math.min(s.x, p.x), y0: Math.min(s.y, p.y), x1: Math.max(s.x, p.x), y1: Math.max(s.y, p.y) }) }
  const up = () => { drag.current = null; setSel(s => (s && (s.x1 - s.x0 < 0.02 || s.y1 - s.y0 < 0.02) ? null : s)) }
  const save = async () => {
    if (!sel) return
    setBusy(true)
    try {
      const img = box.current.querySelector('img')
      const w = img.naturalWidth, h = img.naturalHeight
      const sx = Math.round(sel.x0 * w), sy = Math.round(sel.y0 * h), sw = Math.round((sel.x1 - sel.x0) * w), sh = Math.round((sel.y1 - sel.y0) * h)
      const c = document.createElement('canvas'); c.width = sw; c.height = sh
      c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
      const png = /png/i.test(file.mimetype || '') || /\.png$/i.test(file.original_name || '')
      const blob = await new Promise(r => c.toBlob(r, png ? 'image/png' : 'image/jpeg', 1))
      if (!blob) throw new Error('no picture')
      const base = String(file.original_name || 'picture').replace(/\.[^.]+$/, '')
      onCropped(new File([blob], `${base}-crop.${png ? 'png' : 'jpg'}`, { type: png ? 'image/png' : 'image/jpeg' }))
      onClose()
    } catch { setErr('The crop could not be made.') } finally { setBusy(false) }
  }
  return createPortal(
    <div className="fixed inset-0 z-[9990] flex items-center justify-center bg-slate-900/70 p-3" onPointerDown={e => { if (e.target === e.currentTarget) onClose() }} data-crop-any>
      <div className="max-h-full w-full max-w-4xl overflow-auto rounded-2xl bg-white p-4 shadow-xl dark:bg-slate-800">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="font-semibold text-slate-800 dark:text-slate-100">✂ Crop — {file.original_name || 'picture'}</h3>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700" aria-label="Close">✕</button>
        </div>
        {err && <p className="mb-2 text-sm text-red-600">{err}</p>}
        {!url && !err && <p className="py-10 text-center text-sm text-slate-500">Opening the picture at full size…</p>}
        {url && (
          <div ref={box} className="relative mx-auto w-fit max-w-full touch-none select-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} data-crop-box>
            <img src={url} alt="To crop" className="block max-h-[65vh] max-w-full" draggable={false} />
            {sel && <div className="pointer-events-none absolute border-2 border-sky-500 bg-sky-400/10"
              style={{ left: `${sel.x0 * 100}%`, top: `${sel.y0 * 100}%`, width: `${(sel.x1 - sel.x0) * 100}%`, height: `${(sel.y1 - sel.y0) * 100}%`, boxShadow: '0 0 0 9999px rgba(0,0,0,.35)' }} />}
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className="text-xs text-slate-500">{sel ? 'Only the part in the frame is kept, at its full quality. Drag again to change it.' : 'Drag over the part to keep.'}</span>
          <button type="button" disabled={!sel || busy} onClick={save} className="ml-auto rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" data-crop-save>{busy ? 'Saving…' : 'Save the crop'}</button>
        </div>
      </div>
    </div>, document.body)
}
