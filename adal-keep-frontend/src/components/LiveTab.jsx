import GlassSelect from './shared/GlassSelect'
import StopX from './shared/StopX'
import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { clickIs, isClick, stateOf } from '../lib/liveClicks'
import LiveTabs from './LiveTabs'
import LiveCanvas from './LiveCanvas'
import RobotWindow from './RobotWindow'
import { noInnerBrowser } from '../lib/noInnerBrowser'
import { onBack, IN_PHONE_APP } from '../lib/phoneApp'

/**
 * The run's tab on the PC, live, and driven from here.
 *  📄 Page    — the tab read as a light, phone-sized page (backend
 *               services/pageMirror.js): its text, fields, lists, ticks and
 *               buttons; fill and tap them here, the PC does it on the real
 *               page. Captcha pictures / the reCAPTCHA box come as cut-outs.
 *  🖼 Picture — the tab's screen: tap to click, swipe to scroll, pinch or
 *               ＋/－ to magnify.
 * Live (Supabase Realtime) in the phone app and wherever the link is up;
 * elsewhere it is asked about once a second.
 */
const VIEW_KEY = 'adal-live-view'
const KEYS = ['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Delete', 'PageDown', 'PageUp', 'Home', 'End']
const PHONE = IN_PHONE_APP || (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches)

/** Sign in was pressed: the code is ready to paste; where nothing can copy, it shows. */
async function copyCode(code) {
  try { await navigator.clipboard.writeText(code) }
  catch {
    const box = document.createElement('textarea')
    box.value = code
    document.body.append(box)
    box.select()
    const done = document.execCommand('copy')
    box.remove()
    if (!done) return toast(`Musaned code: ${code}`, { id: 'sign-in-code', icon: '🔑', duration: 15000 })
  }
  toast.success('Musaned code copied', { id: 'sign-in-code', duration: 3000 })
}

// No browser inside Adal Keep (lib/noInnerBrowser.js): the status and "Open the robot window" instead.
export default function LiveTab(props) {
  if (!noInnerBrowser()) return <LiveTabView {...props} />
  const { runId, startFull, onClose } = props
  if (!startFull) return <RobotWindow runId={runId} onClose={onClose} />
  return (
    <div className="fixed inset-0 z-[95] grid place-items-center bg-black/30 p-4" onClick={onClose}>
      <div className="w-full max-w-sm" onClick={e => e.stopPropagation()}><RobotWindow runId={runId} onClose={onClose} /></div>
    </div>
  )
}

function LiveTabView({ runId: opened, fill = false, startFull = false, onClose }) {
  // Another tab of the robot browser, picked in the strip (full screen only; LiveTabs).
  const [runId, setRunId] = useState(opened)
  useEffect(() => setRunId(opened), [opened])
  // On a PC it always opens as the real picture: the "Page" view rebuilds the page as text and buttons and
  // cannot show another site's frame — Google's "I'm not a robot" stayed an empty space there and could not
  // be clicked (2026-11-24). "Page" stays one click away; the phone keeps its choice.
  const [view, setView] = useState(() => { if (!PHONE) return 'picture'; try { return localStorage.getItem(VIEW_KEY) || 'mirror' } catch { return 'mirror' } })
  // On a PC: the one stream every view of this run shares (lib/liveView.js). Not there (an older main PC): as before.
  const [shared, setShared] = useState(!PHONE)
  const [src, setSrc] = useState(null)
  const [page, setPage] = useState(null)        // the light page
  const [meta, setMeta] = useState({ url: '', title: '' })
  const [address, setAddress] = useState('')
  const [editing, setEditing] = useState(false)
  const [err, setErr] = useState(null)
  const [text, setText] = useState('')
  const [full, setFull] = useState(startFull)
  const [mode, setMode] = useState('…')
  const [fps, setFps] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [busy, setBusy] = useState(false)
  const [codeBox, setCodeBox] = useState(false)
  const [typeCode, setTypeCode] = useState(false)   // the browser would not read the clipboard: paste by hand
  const streamFailed = useRef(false)
  const last = useRef(null)
  const live = useRef(null)          // the live link (cloud/live.js) when it is up
  const frames = useRef([])
  const drag = useRef(null)
  const pinch = useRef(null)
  const poke = useRef(null)          // ask for the next picture / page at once

  const pickView = (v) => { setView(v); try { localStorage.setItem(VIEW_KEY, v) } catch {} }
  const tick = () => {
    const now = Date.now()
    frames.current = [...frames.current.filter(t => now - t < 3000), now]
    setFps(Math.round(frames.current.length / 3))
  }
  const show = (url) => {
    if (last.current) URL.revokeObjectURL(last.current)
    last.current = url
    setSrc(url); setErr(null); tick()
  }
  const GONE = 'This run\'s tab on the PC was closed. Press ▶ Continue — the run opens it again and it shows here.'

  const shrink = () => { setFull(false); setRunId(opened); onClose?.() }
  const pick = (key) => { queue.current = []; setErr(null); setPage(null); setMeta({ url: '', title: '' }); setCodeBox(false); setRunId(key) }
  // Back closes full screen first (phone app).
  useEffect(() => full ? onBack(shrink) : undefined, [full])

  useEffect(() => {
    let alive = true, timer = null, off = null, renew = null
    live.current = null
    if (shared && view === 'picture') { setMode('live'); setErr(null); return }
    const start = async () => {
      if (window.__ADAL_CLOUD) {
        const L = await import('../cloud/live.js')
        if (L.liveReady()) {
          live.current = L
          setMode('live')
          const { gunzipJSON } = await import('../cloud/adapter.js')
          off = L.onLive(async (m) => {
            if (Number(m.run) !== Number(runId) || !alive) return
            if (m.t === 'inputError') { setErr(m.error); return }
            if (m.t === 'signInCode') { copyCode(m.code); return }
            if (m.codeBox !== undefined) setCodeBox(!!m.codeBox)
            if (m.gone && (m.t === 'frame' || m.t === 'mirror')) { setErr(GONE); return }
            if (m.t === 'frame' && view === 'picture') {
              const bin = atob(m.img), bytes = new Uint8Array(bin.length)
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
              show(URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })))
              setMeta({ url: m.url || '', title: m.title || '' })
            } else if (m.t === 'mirror' && view === 'mirror' && m.gz) {
              const p = await gunzipJSON(m.gz)
              if (!alive) return
              setCodeBox(!!p.codeBox)
              setPage(p); setErr(null); tick(); setMeta({ url: p.url || '', title: p.title || '' })
            }
          })
          const watch = () => document.hidden || L.sendLive({ t: 'watch', run: runId, view })
          watch()
          renew = setInterval(watch, 8000)
          document.addEventListener('visibilitychange', watch)
          const offVis = () => document.removeEventListener('visibilitychange', watch)
          const prev = off; off = () => { prev(); offVis() }
          return
        }
      }
      // Otherwise: asked about once a second (slower while the app is hidden).
      setMode('pictures')
      const step = async () => {
        try {
          if (view === 'mirror') {
            const r = await api.get(`/automations/${runId}/mirror`)
            if (!alive) return
            setCodeBox(!!r.data.codeBox)
            setPage(r.data); setErr(null); tick(); setMeta({ url: r.data.url || '', title: r.data.title || '' })
          } else if (!PHONE && !streamFailed.current) {
            // The PC sends the picture as it changes; only the address is asked for.
            const r = await api.get(`/automations/${runId}/tab`)
            if (!alive) return
            setCodeBox(!!r.data.codeBox); setMeta({ url: r.data.url || '', title: r.data.title || '' }); setErr(null)
            const url = document.hidden ? null : `${api.defaults.baseURL}/automations/${runId}/stream`
            setSrc(s => s === url ? s : url)
            setMode('live')
          } else {
            const r = await api.get(`/automations/${runId}/screen`, { responseType: 'blob' })
            if (!alive) return
            show(URL.createObjectURL(r.data))
            const u = r.headers?.['x-tab-url']
            if (u) setMeta(m => ({ ...m, url: decodeURI(u) }))
          }
        } catch (e) {
          if (alive) setErr(e.response?.status === 404 ? GONE : 'The PC tab did not answer.')
        }
        if (alive) timer = setTimeout(step, document.hidden ? 5000 : !PHONE && view === 'picture' && !streamFailed.current ? 1500 : 900)
      }
      poke.current = () => { clearTimeout(timer); timer = setTimeout(step, 250) }
      step()
    }
    start()
    return () => { alive = false; clearTimeout(timer); clearInterval(renew); off?.(); poke.current = null }
  }, [runId, view, shared])

  useEffect(() => () => { if (last.current) URL.revokeObjectURL(last.current) }, [])
  useEffect(() => { if (!editing) setAddress(meta.url) }, [meta.url, editing])

  const send = async (body) => {
    if (live.current) return live.current.sendLive({ t: 'input', run: runId, ack: true, ...body })
    setBusy(true)
    try {
      // 10 s at most (a navigation 50 s): a request that hangs on a slow PC or line never holds the next click.
      const r = await api.post(`/automations/${runId}/input`, body, { timeout: ['nav', 'reload'].includes(body.kind) ? 55000 : 10000 })
      if (r.data?.code) copyCode(r.data.code)
      setErr(null)
    }
    catch (e) { setErr(e.response?.data?.error || 'The PC did not do it.') }
    finally { setBusy(false); poke.current?.() }
  }

  // The page asks for a code: what the person copied from the authenticator goes in.
  const giveCode = (raw) => {
    const code = String(raw || '').replace(/\s/g, '').match(/\d{4,8}/)?.[0]
    if (!code) return toast.error('No code found: copy it from your authenticator first.', { id: 'paste-code' })
    setTypeCode(false)
    send({ kind: 'code', code })
    toast.success('Code sent', { id: 'paste-code', duration: 2000 })
  }
  const pasteCode = async () => {
    try { giveCode(await navigator.clipboard.readText()) }
    catch { setTypeCode(true) }
  }

  // Picture: tap = click there; drag = scroll the page (or the picture when magnified); two fingers = magnify.
  const point = (e) => { const t = e.touches?.[0] || e.changedTouches?.[0] || e; return { x: t.clientX, y: t.clientY } }
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
  const down = (e) => {
    if (e.touches?.length === 2) { pinch.current = { d: dist(e.touches), z: zoom }; drag.current = null; return }
    drag.current = { ...point(e), moved: false }
  }
  const move = (e) => {
    if (pinch.current && e.touches?.length === 2) {
      setZoom(Math.max(1, Math.min(4, +(pinch.current.z * dist(e.touches) / pinch.current.d).toFixed(2))))
      return
    }
    if (!drag.current) return
    const p = point(e), dy = drag.current.y - p.y, dx = drag.current.x - p.x
    if (Math.abs(dy) > 12 || Math.abs(dx) > 12) drag.current.moved = true
    if (zoom > 1) return                    // the box scrolls the magnified picture itself
    if (Math.abs(dy) > 25 || Math.abs(dx) > 25) {
      const r = e.currentTarget.getBoundingClientRect()
      const k = 1000 / r.width
      send({ kind: 'scroll', dy: Math.round(dy * k * 1.3), dx: Math.round(dx * k * 1.3) })
      drag.current = { ...p, moved: true }
    }
  }
  const up = (e) => {
    if (pinch.current) { if (!e.touches?.length) pinch.current = null; return }
    const d = drag.current; drag.current = null
    if (!d || d.moved) return
    const r = e.currentTarget.getBoundingClientRect(), p = point(e)
    send({ kind: 'click', x: (p.x - r.left) / r.width, y: (p.y - r.top) / r.height })
  }
  const wheel = (e) => { if (zoom === 1) send({ kind: 'scroll', dy: Math.round(e.deltaY), dx: Math.round(e.deltaX) }) }

  const submit = async (e) => {
    e.preventDefault()
    if (text) await send({ kind: 'type', text })
    await send({ kind: 'key', key: 'Enter' })
    setText('')
  }
  // On a PC it is a browser (2026-11-21): the mouse (hover, press, drag, select,
  // right/middle button, double click), the wheel where the pointer is, every
  // key with Ctrl/Shift/Alt, and paste — sent in order, one after the other;
  // mouse moves waiting to go are merged into the newest.
  const queue = useRef([])
  const pumping = useRef(false)
  const pump = async () => {
    if (pumping.current) return
    pumping.current = true
    try {
      while (queue.current.length) {
        const b = queue.current.shift()
        if (live.current) { live.current.sendLive({ t: 'input', run: runId, ack: true, ...b }); continue }
        try {
          const r = await api.post(`/automations/${runId}/input`, b, { timeout: 10000 })
          if (r.data?.code) copyCode(r.data.code)
          if (isClick(b)) clickIs(runId, stateOf(r.data))
          setErr(null)
        } catch (e) { if (isClick(b)) clickIs(runId, 'failed'); setErr(e.response?.data?.error || (e.code === 'ECONNABORTED' ? 'The PC is slow just now: click again.' : 'The PC did not do it.')) }
      }
    } finally { pumping.current = false }
  }
  const put = (b) => {
    const q = queue.current
    if (b.kind === 'mouse' && b.type === 'move' && q.length && q[q.length - 1].kind === 'mouse' && q[q.length - 1].type === 'move') q[q.length - 1] = b
    else q.push(b)
    pump()
  }
  const mods = (e) => ({ ctrl: e.ctrlKey || undefined, shift: e.shiftKey || undefined, alt: e.altKey || undefined, meta: e.metaKey || undefined })
  const at = (e) => { const r = e.currentTarget.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height } }
  const lastMove = useRef(0)
  const mouse = (type) => (e) => {
    if (type === 'move') { const now = performance.now(); if (now - lastMove.current < 30) return; lastMove.current = now }
    if (type === 'down') { e.preventDefault(); e.currentTarget.parentElement?.focus() }
    put({ kind: 'mouse', type, ...at(e), button: e.button, buttons: e.buttons, clickCount: e.detail || 1, ...mods(e) })
  }
  const wheelAt = (e) => { if (zoom === 1) put({ kind: 'wheel', ...at(e), dx: Math.round(e.deltaX), dy: Math.round(e.deltaY), ...mods(e) }) }
  const keyboard = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') return   // the paste event brings the text
    e.preventDefault()
    if (e.key.length !== 1 && !KEYS.includes(e.key) && !/^F\d{1,2}$/.test(e.key)) return
    put({ kind: 'key', key: e.key === ' ' ? 'Space' : e.key, ...mods(e) })
  }
  const paste = (e) => { const t = e.clipboardData?.getData('text'); if (t) { e.preventDefault(); put({ kind: 'paste', text: t }) } }
  const go = (e) => { e.preventDefault(); setEditing(false); if (address.trim()) send({ kind: 'nav', url: address.trim() }) }

  const btn = 'shrink-0 rounded-lg border border-slate-300 dark:border-slate-600 px-2 py-1.5 text-xs font-semibold active:bg-slate-100 dark:active:bg-slate-800'
  const tabBtn = (v, label) => (
    <button type="button" onClick={() => pickView(v)}
      className={`ak-seg-item flex-1 !min-h-[28px] text-xs ${view === v ? 'is-on' : ''}`}>{label}</button>
  )
  return (
    <div className={fill
      ? 'h-full flex flex-col gap-1.5'
      : full
      ? 'fixed inset-0 z-[90] bg-white dark:bg-slate-950 p-2 flex flex-col gap-2'
      : 'rounded-xl border-2 border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-950 p-2 space-y-2'}>
      <div className="flex items-center gap-1.5">
        <button type="button" className={btn} onClick={() => send({ kind: 'back' })} title="Back">←</button>
        <button type="button" className={btn} onClick={() => send({ kind: 'forward' })} title="Forward">→</button>
        <button type="button" className={btn} onClick={() => send({ kind: 'reload' })} title="Reload">↻</button>
        <form onSubmit={go} className="flex-1 min-w-0">
          <input value={address} onFocus={() => setEditing(true)} onBlur={() => setTimeout(() => setEditing(false), 200)}
            onChange={(e) => setAddress(e.target.value)} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono truncate" />
        </form>
        {!fill && (full
          ? <button type="button" className={btn} onClick={shrink} title="Smaller">✕</button>
          : <button type="button" className={`${btn} border-indigo-400 text-indigo-700 dark:text-indigo-300`} onClick={() => setFull(true)}>⛶ Expand</button>)}
      </div>
      <div className="flex items-center gap-2">
        <div className="ak-seg flex flex-1">
          {tabBtn('mirror', 'Page')}
          {tabBtn('picture', 'Picture')}
        </div>
        <span className="shrink-0 text-[10px] text-slate-500">{busy ? '⏳' : mode === 'live' ? (fps ? `⚡ ${fps}/s` : '⚡ live') : mode === 'pictures' ? '🔄' : '…'}</span>
      </div>
      {meta.title && !fill && <p className="text-[10px] text-slate-500 truncate">{meta.title}</p>}
      {err && <p className="text-xs rounded-lg bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 px-2 py-1.5">{err}</p>}

      {codeBox && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 px-2 py-1.5">
          <button type="button" onClick={pasteCode} className={`${btn} border-indigo-500 bg-indigo-600 text-white`}>📋 Paste my code</button>
          {typeCode
            ? <input autoFocus inputMode="numeric" aria-label="Paste your code here" placeholder="Paste your code here" onPaste={(e) => { e.preventDefault(); giveCode(e.clipboardData.getData('text')) }}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); giveCode(e.currentTarget.value) } }}
                className="w-40 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1.5 text-sm" />
            : <span className="text-xs text-indigo-800 dark:text-indigo-200">Copy the code from your authenticator, then press this.</span>}
        </div>
      )}

      {full && !fill && !PHONE && <LiveTabs current={runId} onPick={pick} />}
      {view === 'mirror' && (
        page
          ? <Mirror page={page} send={send} className={fill || full ? 'flex-1 min-h-0 overflow-y-auto overscroll-contain' : 'max-h-[70vh] overflow-y-auto'} />
          : !err && <div className="flex h-40 items-center justify-center gap-3 rounded-lg bg-slate-100 text-xs text-slate-500 dark:bg-slate-900"><span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" />Opening the robot’s page…<StopX title="Stop — close the robot view" onStop={() => (onClose ? onClose() : shrink())} /></div>
      )}

      {view === 'picture' && <>
        {shared && (
          <div className={`relative ${full || fill ? 'flex-1 min-h-0' : 'max-h-[50vh] min-h-[10rem]'} overflow-auto rounded-lg border border-slate-200 outline-none focus:border-indigo-400 dark:border-slate-800`}
            data-live-keys="" tabIndex={0} onKeyDown={keyboard} onPaste={paste} style={{ touchAction: zoom > 1 ? 'pan-x pan-y' : 'none' }}>
            <LiveCanvas key={runId} runId={runId} onPicture={tick} onMeta={(m) => { setCodeBox(!!m.codeBox); setMeta({ url: m.url || '', title: m.title || '' }) }}
              onState={(st) => setErr(st === 'gone' ? GONE : null)} onUnsupported={() => setShared(false)}
              onMouseDown={mouse('down')} onMouseMove={mouse('move')} onMouseUp={mouse('up')} onWheel={wheelAt} onContextMenu={(e) => e.preventDefault()}
              style={{ width: `${zoom * 100}%`, maxWidth: 'none' }} className="block select-none cursor-default" />
          </div>
        )}
        {!shared && src && (
          <div className={`${full || fill ? 'flex-1 min-h-0' : 'max-h-[50vh]'} overflow-auto rounded-lg border border-slate-200 outline-none focus:border-indigo-400 dark:border-slate-800`}
            data-live-keys="" tabIndex={PHONE ? undefined : 0} onKeyDown={PHONE ? undefined : keyboard} onPaste={PHONE ? undefined : paste}
            style={{ touchAction: zoom > 1 ? 'pan-x pan-y' : 'none' }}>
            <img src={src} alt="The run's tab on the PC" draggable={false}
              onError={() => { if (!String(src).startsWith('blob:')) { streamFailed.current = true; setSrc(null); poke.current?.() } }}
              {...(PHONE
                ? { onMouseDown: down, onMouseMove: (e) => e.buttons && move(e), onMouseUp: up, onWheel: wheel }
                : { onMouseDown: mouse('down'), onMouseMove: mouse('move'), onMouseUp: mouse('up'), onWheel: wheelAt, onContextMenu: (e) => e.preventDefault() })}
              onTouchStart={down} onTouchMove={move} onTouchEnd={up}
              style={{ width: `${zoom * 100}%`, maxWidth: 'none' }}
              className={`block select-none ${PHONE ? 'cursor-crosshair' : 'cursor-default'}`} />
          </div>
        )}
        {!shared && !src && !err && <div className="flex h-40 items-center justify-center gap-3 rounded-lg bg-slate-100 text-xs text-slate-500 dark:bg-slate-900"><span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-indigo-600" />Opening the robot’s page…<StopX title="Stop — close the robot view" onStop={() => (onClose ? onClose() : shrink())} /></div>}
        {!PHONE && (
          <div className="flex flex-wrap gap-1.5">
            {[['▲ Up', { kind: 'scroll', dy: -600 }], ['▼ Down', { kind: 'scroll', dy: 600 }], ['⇟ To the bottom', { kind: 'bottom' }]].map(([l, b]) => (
              <button key={l} type="button" onClick={() => send(b)} className={btn}>{l}</button>
            ))}
          </div>
        )}
        {PHONE && <><div className="flex items-center gap-1.5">
          <button type="button" className={btn} onClick={() => setZoom(z => Math.max(1, +(z - 0.5).toFixed(1)))}>－</button>
          <span className="text-[11px] w-10 text-center tabular-nums">{Math.round(zoom * 100)}%</span>
          <button type="button" className={btn} onClick={() => setZoom(z => Math.min(4, +(z + 0.5).toFixed(1)))}>＋</button>
          <span className="text-[10px] text-slate-400 truncate">pinch to magnify · tap to click</span>
        </div>
        <form onSubmit={submit} className="flex gap-1.5">
          <input value={text} onChange={e => setText(e.target.value)} placeholder="Type here — tap the box in the picture first"
            className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-2 text-sm" autoCapitalize="off" autoCorrect="off" />
          <button type="submit" className="rounded-lg bg-indigo-600 text-white text-xs font-semibold px-3">Type ⏎</button>
        </form>
        <div className="flex flex-wrap gap-1.5">
          {[['⌫', { kind: 'key', key: 'Backspace' }], ['Tab', { kind: 'key', key: 'Tab' }], ['Esc', { kind: 'key', key: 'Escape' }],
            ['▲', { kind: 'scroll', dy: -500 }], ['▼', { kind: 'scroll', dy: 500 }], ['⇞ Top', { kind: 'key', key: 'Home' }], ['⇟ End', { kind: 'bottom' }]].map(([l, b]) => (
            <button key={l} type="button" onClick={() => send(b)} className={btn}>{l}</button>
          ))}
        </div></>}
      </>}
    </div>
  )
}

// ------------------------------------------------------------ the light page
function Mirror({ page, send, className }) {
  // While the run moves to its next page the tab is briefly empty: the last
  // page stays (and where the person had scrolled to), not a blank box.
  const kept = useRef(null)
  if (page.blocks?.length) kept.current = page
  const shown = page.blocks?.length ? page : kept.current || page
  const loading = shown !== page
  const blocks = shown.blocks || []
  const box = useRef(null)
  const firstUrl = useRef(null)
  const touched = useRef(0)           // when the person last scrolled here
  const atEnd = useRef(false)         // at the bottom: stays there as the page grows
  const [down, setDown] = useState(false)
  const onScroll = () => {
    const el = box.current; if (!el) return
    const end = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    atEnd.current = end
    setDown(!end && el.scrollHeight > el.clientHeight * 1.5)
  }
  const mark = () => { touched.current = Date.now() }
  const toEnd = () => { const el = box.current; if (el) { el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }); atEnd.current = true } }
  useEffect(() => {
    const el = box.current; if (!el) return
    if (atEnd.current) el.scrollTop = el.scrollHeight
    onScroll()
  })
  // What the page needs from a person: its error words, captchas, required
  // fields still empty, the field it is waiting in.
  const needs = []
  blocks.forEach((b, i) => {
    if (b.k === 't' && b.err) needs.push([i, '⚠️ ' + b.text.slice(0, 60)])
    else if (b.k === 'shot' && (b.frame || /captcha|robot|verif|code/i.test(b.label || ''))) needs.push([i, b.frame ? '🧩 ' + (b.label || 'Check box') : '🔤 ' + (b.label || 'Picture code')])
    else if ((b.k === 'input' || b.k === 'textarea' || b.k === 'select') && b.req && !b.value && !b.dis) needs.push([i, '✏️ ' + (b.label || 'Empty field')])
    else if (b.id && b.id === shown.focus && b.k !== 'button' && b.k !== 'link') needs.push([i, '👉 ' + (b.label || 'Here')])
  })
  const jump = (i) => {
    const el = box.current?.querySelector(`[data-i="${i}"]`)
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    el?.classList.add('ring-2', 'ring-amber-400'); setTimeout(() => el?.classList.remove('ring-2', 'ring-amber-400'), 1500)
    const b = blocks[i]; if (b?.k === 'shot' && b.off) send({ kind: 'reveal', id: b.id })
  }
  // A new page: start at what it needs (or the top).
  useEffect(() => {
    if (firstUrl.current === shown.url) return
    const first = firstUrl.current === null
    firstUrl.current = shown.url
    // Not while the person is scrolling here: the run's own moves do not pull them away.
    if (!first && Date.now() - touched.current < 8000) return
    atEnd.current = false
    if (needs.length) setTimeout(() => jump(needs[0][0]), 100)
    else box.current?.scrollTo({ top: 0 })
  }, [shown.url])  // eslint-disable-line react-hooks/exhaustive-deps

  if (!blocks.length) return <p className="text-xs text-slate-500 p-4 text-center">The page is empty or still loading.</p>
  // Buttons side by side wrap into one row, like the website's own bar.
  const rows = []
  blocks.forEach((b, i) => {
    const small = (b.k === 'button' && !b.opt && b.text.length <= 24) || b.k === 'link' && b.text.length <= 24
    const last = rows[rows.length - 1]
    if (small && last?.row) last.items.push([b, i])
    else rows.push(small ? { row: true, items: [[b, i]] } : { items: [[b, i]] })
  })
  return (
    <div ref={box} className={`relative ${className}`} onScroll={onScroll} onTouchStart={mark} onWheel={mark} onPointerDown={mark}>
      {loading && <div className="sticky top-0 z-20 mb-1 h-0.5 overflow-hidden rounded bg-indigo-100 dark:bg-indigo-900"><div className="h-full w-1/3 animate-pulse bg-indigo-500" /></div>}
      {needs.length > 0 && (
        <div className="sticky top-0 z-10 -mx-0.5 mb-1.5 flex gap-1.5 overflow-x-auto bg-amber-50/95 dark:bg-amber-950/90 backdrop-blur px-1.5 py-1.5 rounded-lg">
          <span className="shrink-0 self-center text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">Needs you</span>
          {needs.slice(0, 12).map(([i, t]) => (
            <button key={i} type="button" onClick={() => jump(i)}
              className="shrink-0 max-w-[60vw] truncate rounded-full border border-amber-300 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-amber-900 dark:text-amber-200">{t}</button>
          ))}
        </div>
      )}
      <div className="space-y-1.5 text-sm px-0.5 pb-16">
        {rows.map((r, n) => r.row
          ? <div key={n} className="flex flex-wrap gap-1.5">{r.items.map(([b, i]) => <div key={b.id || i} data-i={i} className="rounded-lg"><Block b={b} send={send} focus={false} /></div>)}</div>
          : r.items.map(([b, i]) => <div key={b.id ? `e${b.id}` : `t${i}`} data-i={i} className="rounded-lg"><Block b={b} send={send} focus={shown.focus === b.id} /></div>))}
      </div>
      {down && (
        <div className="sticky bottom-2 z-20 h-0 flex justify-end pr-1">
          <button type="button" onClick={toEnd} aria-label="To the bottom"
            className="-translate-y-12 h-11 w-11 rounded-full bg-indigo-600 text-white text-xl shadow-lg active:scale-95">↓</button>
        </div>
      )}
    </div>
  )
}

const field = 'w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2.5 py-2 text-[15px] disabled:opacity-50'
const Label = ({ children, req }) => children ? <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-0.5">{children}{req && <span className="text-red-500"> *</span>}</span> : null

function Block({ b, send, focus }) {
  switch (b.k) {
    case 't':
      if (b.h) return <p className={`font-bold text-slate-900 dark:text-white ${b.h <= 2 ? 'text-base pt-2' : 'text-sm pt-1'}`}>{b.text}</p>
      return <p className={`text-[13px] leading-snug ${b.err ? 'text-red-600 font-semibold' : 'text-slate-700 dark:text-slate-300'}`}>{b.text}</p>
    case 'input': case 'textarea': return <TextField b={b} send={send} focus={focus} />
    case 'select':
      return (
        <label className="block">
          <Label>{b.label}</Label>
          <GlassSelect className={field} disabled={b.dis} value={b.value} onChange={(e) => send({ kind: 'pick', id: b.id, value: e.target.value })}>
            {(b.options || []).map(([v, t, , d], i) => <option key={i} value={v} disabled={d}>{t || v || '—'}</option>)}
          </GlassSelect>
        </label>
      )
    case 'checkbox': case 'radio':
      return (
        <button type="button" disabled={b.dis} onClick={() => send({ kind: 'tap', id: b.id })}
          className="w-full flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-2 text-left text-[13px] disabled:opacity-50">
          <span className={`shrink-0 grid place-items-center w-5 h-5 border-2 ${b.k === 'radio' ? 'rounded-full' : 'rounded'} ${b.on ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-400'}`}>{b.on ? '✓' : ''}</span>
          <span className="min-w-0">{b.label || '—'}</span>
        </button>
      )
    case 'button':
      return (
        <button type="button" disabled={b.dis} onClick={() => send({ kind: 'tap', id: b.id })}
          className={`${b.opt ? 'w-full text-left' : 'max-w-full'} rounded-lg px-3 py-2 text-[13px] font-semibold disabled:opacity-40 ${b.sel ? 'bg-indigo-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 active:bg-indigo-100'}`}>
          {b.text}
        </button>
      )
    case 'link':
      return <button type="button" onClick={() => send({ kind: 'tap', id: b.id })} className={`block text-left text-[13px] underline ${b.sel ? 'font-bold text-indigo-700' : 'text-indigo-600 dark:text-indigo-400'}`}>{b.text}</button>
    case 'file':
      return <p className="text-[12px] rounded-lg border border-dashed border-slate-300 px-2.5 py-2 text-slate-500">📎 {b.label || 'File'} — the run puts the files in; use 🖼 Picture to look.</p>
    case 'shot': return <Shot b={b} send={send} />
    default: return null
  }
}

function TextField({ b, send, focus }) {
  const [v, setV] = useState(b.value)
  const [mine, setMine] = useState(false)       // being typed here: the PC's value waits
  useEffect(() => { if (!mine) setV(b.value) }, [b.value, mine])
  const put = (enter) => {
    setMine(false)
    if (b.type === 'password' && !v && !enter) { setV(b.value); return }   // looked, typed nothing: keep the PC's
    if (v !== b.value || enter) send({ kind: 'set', id: b.id, value: v, enter })
  }
  const type = { password: 'password', email: 'email', number: 'text', tel: 'tel', date: 'date', search: 'search' }[b.type] || 'text'
  const common = {
    value: v, disabled: b.dis, readOnly: b.ro, placeholder: b.ph || '',
    onFocus: () => setMine(true), onChange: (e) => setV(e.target.value), onBlur: () => put(false),
    autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false,
    className: `${field} ${focus ? 'ring-2 ring-indigo-400' : ''}`,
  }
  return (
    <label className="block">
      <Label req={b.req}>{b.label}</Label>
      {b.k === 'textarea'
        ? <textarea rows={3} {...common} />
        : <input type={b.type === 'password' && !mine ? 'text' : type} inputMode={b.type === 'number' ? 'decimal' : undefined}
            {...common} value={b.type === 'password' && !mine ? b.value : v}
            onFocus={() => { setMine(true); if (b.type === 'password') setV('') }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); put(true); e.currentTarget.blur() } }} />}
    </label>
  )
}

function Shot({ b, send }) {
  if (b.off || !b.img) return (
    <button type="button" onClick={() => send({ kind: 'reveal', id: b.id })}
      className="w-full rounded-lg border border-dashed border-slate-300 dark:border-slate-600 py-2 text-[12px] text-slate-500">
      {b.frame ? '🧩' : '🖼'} {b.label || (b.frame ? 'A box from another site (captcha …)' : 'A picture')} — tap to show
    </button>
  )
  const tap = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    send({ kind: 'tapAt', id: b.id, fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height })
  }
  return (
    <img src={`data:image/jpeg;base64,${b.img}`} alt={b.label || ''} onClick={b.click ? tap : undefined} draggable={false}
      style={{ aspectRatio: b.ar || undefined }}
      className={`block max-w-full rounded-md border border-slate-200 dark:border-slate-700 ${b.click ? 'cursor-pointer' : ''} ${b.frame ? 'w-full' : ''}`} />
  )
}
