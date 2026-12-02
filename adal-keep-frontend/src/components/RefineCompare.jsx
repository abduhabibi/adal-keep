import { Say } from '../lib/shortWords'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import toast from 'react-hot-toast'
import api from '../services/api'

/**
 * Refine, faithful: the picture is cleaned and made bigger — nothing about her changes — and shown
 * next to the original before anything is kept (backend services/faithfulRefine.js, routes/refineCompare.js).
 * The original always stays. Only a click starts it. Her photo does not leave this PC.
 */
const SIZES = [
  ['original', 'Same size', 'Cleans blocks and colour blotches; adds no pixels.'],
  ['2k', '2K (2048 px)', 'Enlarged smoothly. Adds pixels, not new detail.'],
  ['4k', '4K (3840 px)', 'Enlarged more. Adds pixels, not new detail: a small photo stays a small photo, only smoother.'],
]

// v3 (2026-12-01, "I can't see the difference"): the first choice makes a small photo twice as big, cleaned and sharpened.
const SIZES_V3 = [
  ['auto', 'Best (recommended)', 'A small photo is made twice as big: JPEG blocks out, eyes, brows and hair sharper, a plain backdrop evened. She stays exactly as she is.'],
  ['original', 'Same size, cleaned', 'The same cleaning and sharpening, no pixels added.'],
  ['4k', '4K (3840 px)', 'Enlarged smoothly (the older way). Adds pixels, not new detail.'],
]

/** Before and After in ONE frame at the same size: drag the line to compare; "Zoom on the face" shows both at 200 %. */
function CompareSlider({ before, after }) {
  const [at, setAt] = useState(50)
  const [zoom, setZoom] = useState(false)
  const [focus, setFocus] = useState({ x: 50, y: 32 })   // where her face usually is in a portrait; a click moves it
  const box = useRef(null)
  const move = (e) => {
    const r = box.current?.getBoundingClientRect(); if (!r) return
    const x = ((e.touches?.[0]?.clientX ?? e.clientX) - r.left) / r.width * 100
    setAt(Math.max(0, Math.min(100, x)))
  }
  const style = { transform: zoom ? 'scale(2)' : 'none', transformOrigin: `${focus.x}% ${focus.y}%` }
  return (
    <div className="space-y-2">
      <div ref={box} data-compare="" className="relative mx-auto aspect-[4/5] max-h-[60vh] w-full max-w-md select-none overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800 cursor-ew-resize touch-none"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); move(e) }} onPointerMove={(e) => { if (e.buttons) move(e) }}
        onDoubleClick={(e) => { const r = box.current.getBoundingClientRect(); setFocus({ x: (e.clientX - r.left) / r.width * 100, y: (e.clientY - r.top) / r.height * 100 }); setZoom(true) }}>
        <img src={before} alt="Before" draggable={false} className="absolute inset-0 h-full w-full object-contain" style={style} />
        <div className="absolute inset-0" style={{ clipPath: `inset(0 0 0 ${at}%)` }}>
          <img src={after} alt="After" draggable={false} className="absolute inset-0 h-full w-full object-contain" style={style} />
        </div>
        <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow" style={{ left: `${at}%` }} />
        <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">Before</span>
        <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white">After</span>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3 text-xs text-slate-500">
        <span>Drag to compare · double-click a spot to zoom there</span>
        <button type="button" onClick={() => setZoom(z => !z)} className="rounded border px-2 py-0.5 font-semibold">{zoom ? 'Whole photo' : 'Zoom on the face (200%)'}</button>
      </div>
    </div>
  )
}

export default function RefineCompare({ file, fieldName, onClose, onKept }) {
  const [v3, setV3] = useState(false)
  const [size, setSize] = useState('original')
  const [ai, setAi] = useState(false)          // the AI way (a very little of it), only when this PC offers it
  const [offer, setOffer] = useState(false)
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState(null)       // { token, width, height, bytes, from }
  const [err, setErr] = useState('')

  useEffect(() => { api.get('/photo-refine/status', { adalNoCache: true }).then(r => { setOffer(!!r.data?.esrgan); if (r.data?.v3) { setV3(true); setSize('auto') } }).catch(() => {}) }, [])
  const sizes = v3 ? SIZES_V3 : SIZES
  const run = async () => {
    setBusy(true); setErr(''); setRes(null)
    try { setRes((await api.post(`/photo-refine/${file.id}/preview`, { size, engine: ai ? 'esrgan' : 'plain' }, { timeout: 300000 })).data) }
    catch (e) { setErr(e.response?.data?.error || 'Refine failed') }
    setBusy(false)
  }
  const keep = async () => {
    setBusy(true)
    try { await api.post(`/photo-refine/preview/${res.token}/keep`); toast.success('Kept — the original is still below'); onKept?.(); onClose() }
    catch (e) { setErr(e.response?.data?.error || 'Could not save') }
    setBusy(false)
  }
  const kb = (n) => `${Math.round(n / 1024)} KB`
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-3" role="dialog" aria-label="Refine">
      <div className="max-h-[94vh] w-full max-w-4xl overflow-auto rounded-2xl bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">Refine — {fieldName}</h2>
          <button type="button" onClick={onClose} className="text-xl leading-none text-slate-500" aria-label="Close">×</button>
        </div>
        <Say className="text-sm text-slate-600 dark:text-slate-300" info>Cleans the picture and keeps her exactly as she is: no new face, no lighter skin, no change of shape. The original stays. Her photo does not leave this PC.</Say>
        <div className="grid gap-2 sm:grid-cols-3">
          {sizes.map(([k, label, note]) => (
            <label key={k} className={`cursor-pointer rounded-xl border p-3 text-sm ${size === k ? 'border-teal-500 bg-teal-50 dark:bg-teal-900/20' : 'border-slate-300 dark:border-slate-600'}`}>
              <input type="radio" className="mr-2" checked={size === k} onChange={() => setSize(k)} />
              <b>{label}</b><span className="mt-1 block text-xs text-slate-500">{note}</span>
            </label>
          ))}
        </div>
        {offer && (
          <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-300 dark:border-slate-600 p-3 text-sm">
            <input type="checkbox" className="mt-1" checked={ai} onChange={e => setAi(e.target.checked)} />
            <span><b>A very little AI cleaning</b><Say as="span" className="block text-xs text-slate-500" info>A small part (10–30%) of an AI upscaler's cleaning is mixed in, only while the picture stays the same as the original. Runs on this PC; can take up to 3 minutes.</Say></span>
          </label>
        )}
        {err && <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{err}</p>}
        {res && (
          <div className="space-y-2">
            {v3 ? <CompareSlider before={`/api/files/${file.id}/download`} after={`/api/photo-refine/preview/${res.token}`} /> : (
            <div className="grid gap-3 sm:grid-cols-2">
              <figure><img src={`/api/files/${file.id}/download`} alt="Before" className="w-full rounded-lg object-contain max-h-[55vh]" /><figcaption className="mt-1 text-center text-xs text-slate-500">Before — {res.from.width}×{res.from.height}</figcaption></figure>
              <figure><img src={`/api/photo-refine/preview/${res.token}`} alt="After" className="w-full rounded-lg object-contain max-h-[55vh]" /><figcaption className="mt-1 text-center text-xs text-slate-500">After — {res.width}×{res.height}, {kb(res.bytes)}{res.engine === 'esrgan' ? ` · AI ${Math.round(res.blend * 100)}%` : ''}</figcaption></figure>
            </div>)}
            {v3 && <p className="text-center text-xs text-slate-500">Before {res.from.width}×{res.from.height} → After {res.width}×{res.height}, {kb(res.bytes)}
              {res.check?.sharpness && <> · sharpness {res.check.sharpness.after} (plain enlargement {res.check.sharpness.plain})</>}
              {res.check?.same && <> · same girl: structure {Math.round(res.check.same.ssim * 100)}%, outlines {Math.round(res.check.same.edges * 100)}%, her colours moved {res.check.same.shift}</>}</p>}
          </div>
        )}
        {res?.note && <p className="text-xs text-slate-500">{res.note}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={run} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy && !res ? 'Refining…' : res ? 'Refine again' : 'Refine'}</button>
          {res && <button type="button" disabled={busy} onClick={keep} className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Keep the refined picture</button>}
          <button type="button" onClick={onClose} className="ml-auto rounded-lg border px-4 py-2 text-sm">Close</button>
        </div>
      </div>
    </div>, document.body)
}
