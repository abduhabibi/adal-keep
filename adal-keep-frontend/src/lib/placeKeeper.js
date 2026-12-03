/**
 * "Continue where you left off" after a restart too (2026-12-02, the owner: when Adal Keep is closed, Continue reopens
 * exactly that place — the girl, the page and the step). lib/lastPlace.js keeps it in this window's storage; a restart
 * with a new window profile, or another address of the PC, had none. Here it is also kept on the PC, per person
 * (routes/lastPlace.js), with where the page was scrolled to; Continue goes back there and scrolls to it again.
 * Off: localStorage adal-off "placekeeper" (only this window's storage, as before).
 */
const env = (() => { try { return import.meta.env || {} } catch { return {} } })()
export function placeKeeperOn() {
  try { if ((localStorage.getItem('adal-off') || '').split(',').includes('placekeeper')) return false } catch {}
  return env.VITE_DEMO !== '1'
}

/**
 * Yesterday's place (2026-12-03, the owner: "remember what I was on yesterday before I close Adal Keep or the PC"):
 * sent sooner (0.8 s, not 2.5 s), sent at once when the window is closed or hidden (a place still waiting was lost
 * with the window), the dashboard asks only after what is waiting has gone, and the PC's place — kept per signed-in
 * employee — comes first (this window's storage is the same for everyone on a shared PC, and can be wiped).
 * Off: localStorage adal-off "continuepc" (as 2026-12-02).
 */
export function continuePcOn() {
  try { if ((localStorage.getItem('adal-off') || '').split(',').includes('continuepc')) return false } catch {}
  return placeKeeperOn()
}

let timer = null, poster = null, waiting = null, sent = Promise.resolve()
const send = (keep) => {
  clearTimeout(timer); timer = null
  const place = waiting; waiting = null
  if (!place || !poster) return sent
  sent = Promise.resolve(poster('/last-place', { place }, keep ? { adapter: 'fetch', fetchOptions: { keepalive: true } } : undefined)).catch(() => {})
  return sent
}
/** The place on the PC too (a moment later: a quick walk through pages sends one). `post` = api.post. */
export function keepOnPC(place, post) {
  if (!placeKeeperOn() || !place?.path) return
  poster = post || poster
  clearTimeout(timer)
  waiting = place
  timer = setTimeout(() => send(false), continuePcOn() ? 800 : 2500)
}
/** What is still waiting, sent now (Continue / the dashboard); `keep`: the window is closing. */
export function sendPlaceNow(keep = false) { return continuePcOn() ? send(keep) : Promise.resolve() }
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('pagehide', () => { if (waiting) sendPlaceNow(true) })
  if (typeof document !== 'undefined') document.addEventListener?.('visibilitychange', () => { if (document.visibilityState === 'hidden' && waiting) sendPlaceNow(true) })
}

/** The newest of this window's own and the PC's (null when neither). `get` = api.get. */
export async function newestPlace(local, get) {
  if (!placeKeeperOn()) return local
  const first = continuePcOn()
  if (first) await sendPlaceNow()
  try {
    const { data } = await get('/last-place', { adalNoCache: true })
    const pc = data?.place
    // (The PC's first: it is this employee's; the window's only when the PC has none.)
    if (first) return pc?.path ? pc : local
    return pc?.path && (!local || (pc.at || 0) > (local.at || 0)) ? pc : local
  } catch { return local }
}

const RESTORE = 'adal-restore-place'
/** Continue pressed: once the page is there, it is scrolled back to where it was. */
export function goingTo(place) {
  if (!placeKeeperOn() || !place?.path) return
  try { sessionStorage.setItem(RESTORE, JSON.stringify({ path: place.path, scroll: place.scroll || 0, at: Date.now() })) } catch {}
  // The page's own view (its tab, its step): put back where the page reads it when it opens.
  if (continuePcOn() && place.view && typeof place.view === 'object') {
    for (const [k, v] of Object.entries(place.view)) if (/^adal-[a-z0-9-]{1,40}$/.test(k)) { try { localStorage.setItem(k, String(v)) } catch {} }
  }
}
/** On every page change (lib/lastPlace.js): the scroll back, when Continue led here. */
export function arrived(path) {
  let r = null
  try { r = JSON.parse(sessionStorage.getItem(RESTORE) || 'null') } catch {}
  if (!r || r.path !== path || Date.now() - r.at > 30000) return
  try { sessionStorage.removeItem(RESTORE) } catch {}
  if (!(r.scroll > 0)) return
  // The page draws its parts over a few seconds: tried until it is tall enough.
  let tries = 12
  const go = () => {
    if (document.documentElement.scrollHeight >= r.scroll + window.innerHeight / 2 || --tries <= 0) window.scrollTo({ top: r.scroll })
    else setTimeout(go, 400)
  }
  setTimeout(go, 300)
}

/** Where this page is scrolled to, kept with the place (once a second at most). */
export function watchScroll(update) {
  if (!placeKeeperOn() || typeof window === 'undefined') return () => {}
  let t = null
  const on = () => { if (t) return; t = setTimeout(() => { t = null; update(Math.round(window.scrollY || 0)) }, 1000) }
  window.addEventListener('scroll', on, { passive: true })
  return () => window.removeEventListener('scroll', on)
}
