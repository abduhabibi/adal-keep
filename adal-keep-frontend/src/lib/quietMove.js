/**
 * No asking, no loop (2026-12-02, the owner: "I don't want it to ask me to work on this PC or that PC" and "adal keep
 * tells me to reload itself again and again"). A reload, or a move to this PC's own copy, happens by itself:
 *   - only when nobody is typing (no key, click or touch for 20 s, and no text box in use);
 *   - at most once in 30 minutes in this window, whatever asks for it: a second one waits for that time, it is never
 *     asked as a question.
 * Off: localStorage 'adal-off' holding "quietmove" (or ?adal_off=quietmove) — the notes with a button, as before.
 */
import { off } from './offSwitch.js'

export const quietMoveOn = () => !off('quietmove')
export const OWN_COPY = 'http://127.0.0.1:4140'   // a Companion's own full copy (adal-companion full.go)

const STAMP = 'adal-quiet-move-at'
const GAP = 30 * 60 * 1000
const IDLE = 20 * 1000
let touched = Date.now()
if (typeof window !== 'undefined') for (const e of ['keydown', 'pointerdown', 'wheel', 'touchstart', 'input']) window.addEventListener(e, () => { touched = Date.now() }, { passive: true, capture: true })

const lastAt = () => { try { return Number(localStorage.getItem(STAMP) || sessionStorage.getItem(STAMP) || 0) } catch { return 0 } }
const mark = () => { const v = String(Date.now()); try { localStorage.setItem(STAMP, v) } catch {} try { sessionStorage.setItem(STAMP, v) } catch {} }
function typing() {
  const a = typeof document !== 'undefined' ? document.activeElement : null
  return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))
}
/** May the window reload or move now? (Exported for tests.) */
export const freeNow = (now = Date.now()) => now - touched >= IDLE && !typing() && now - lastAt() >= GAP

const waiting = new Map()
/** fn runs once, by itself, as soon as the window is free (see above). The same key twice: one wait. */
export function whenFree(key, fn) {
  if (waiting.has(key)) return
  const t = setInterval(() => {
    if (!freeNow()) return
    clearInterval(t); waiting.delete(key)
    mark(); fn()
  }, 5000)
  waiting.set(key, t)
}
export function stopWaiting(key) { const t = waiting.get(key); if (t) { clearInterval(t); waiting.delete(key) } }

/** This PC's own copy answers (a Companion): asked without reading anything (no-cors), so any page can ask. */
export async function ownCopyAnswers() {
  try { await fetch(`${OWN_COPY}/api/health`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(3000) }); return true } catch { return false }
}

// (for tests)
export const _reset = () => { touched = 0; try { localStorage.removeItem(STAMP); sessionStorage.removeItem(STAMP) } catch {} for (const k of [...waiting.keys()]) stopWaiting(k) }
