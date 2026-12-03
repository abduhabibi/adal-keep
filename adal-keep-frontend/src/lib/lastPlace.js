// Where the person was: the dashboard's "Continue" button opens it again,
// also after Adal Keep was closed (kept in this browser).
import { keepOnPC, arrived, watchScroll, continuePcOn } from './placeKeeper.js'

const KEY = 'adal-last-place'
const PAGES = [
  [/^\/profiles\/new/, 'አዲስ ፕሮፋይል'], [/^\/profiles\/\d+\/edit/, 'ፕሮፋይል'], [/^\/profiles\/\d+/, 'ፕሮፋይል'], [/^\/profiles/, 'ፕሮፋይሎች'],
  [/^\/cvs\/new/, 'አዲስ ሲቪ'], [/^\/cvs/, 'ሲቪዎች'], [/^\/chat/, 'ቻት'], [/^\/tasks/, 'ተግባሮች'], [/^\/checklist/, 'የክትትል ዝርዝር'],
  [/^\/brokers\/\d+/, 'አመቻቾች'], [/^\/brokers/, 'አመቻቾች'], [/^\/employees/, 'ሰራተኞች'], [/^\/settings/, 'ማስተካከያዎች'],
  [/^\/notifications/, 'ማሳወቂያዎች'], [/^\/trash/, 'መጣያ'],
]

let stopScroll = null, post = null, saveNow = null, savePage = '', view = {}, viewOf = ''
/** api.post, given once by the layout (this file stays free of the API module). */
export function placePoster(p) { post = p }

export function rememberPlace(path) {
  if (!path || path === '/' || path.startsWith('/login')) return
  const kind = PAGES.find(([re]) => re.test(path))?.[1] || 'ገጽ'
  let scroll = 0, named = ''
  const page = path.split('?')[0]
  if (viewOf !== page) { view = {}; viewOf = page }   // (the same page with another search keeps its view)
  const save = (name) => {
    if (name !== undefined) named = name
    const place = { path, kind, name: named || '', scroll, at: Date.now(), ...(continuePcOn() && Object.keys(view).length ? { view: { ...view } } : {}) }
    try { localStorage.setItem(KEY, JSON.stringify(place)) } catch {}
    keepOnPC(place, post)   // on the PC too (lib/placeKeeper.js): Continue after a restart
  }
  save('')
  saveNow = save; savePage = page
  arrived(path)
  stopScroll?.()
  stopScroll = watchScroll((y) => { if (window.location.pathname + window.location.search === path) { scroll = y; save() } })
  // A profile or broker page: its name too, once the page has drawn it.
  if (/^\/(profiles|brokers)\/\d+/.test(path)) {
    const look = (tries) => setTimeout(() => {
      if (window.location.pathname + window.location.search !== path) return
      const h = (document.querySelector('main h1') || document.querySelector('h1'))?.textContent?.trim()
      if (h) save(h.slice(0, 60))
      else if (tries > 0) look(tries - 1)
    }, 1500)
    look(6)
  }
}

/**
 * A page's own view kept with the place (2026-12-03): the keys it reads from this window's storage when it opens
 * (e.g. ProfilesPage: { 'adal-list-phase': 'cv', 'adal-list-step': 'medical' }); Continue puts them back first.
 */
export function keepView(v) {
  if (!continuePcOn() || !v) return
  // (A page's first view comes before the layout has its new place: kept for it, sent with it.)
  const here = typeof window !== 'undefined' ? window.location.pathname : ''
  if (viewOf !== here) { view = {}; viewOf = here }
  const next = { ...view }
  for (const [k, x] of Object.entries(v)) { if (x === null || x === undefined || x === '') delete next[k]; else next[k] = String(x) }
  if (JSON.stringify(next) === JSON.stringify(view)) return
  view = next
  if (savePage === here) saveNow?.()
}

export function lastPlace() {
  try { const p = JSON.parse(localStorage.getItem(KEY) || 'null'); return p?.path ? p : null } catch { return null }
}
