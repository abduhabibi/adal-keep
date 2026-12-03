/**
 * "Continue where you left off" kept on the PC too (2026-12-02, the owner: when Adal Keep is closed, Continue reopens
 * exactly that place — the girl, the page, the step — also after a restart). The window keeps it in its own storage
 * (lib/lastPlace.js); a restart, a new window profile or another address of the PC had none, so Continue was gone.
 * Kept per person (the employee signed in, by her name; "pc" when none) in settings, which every PC of the agency
 * has: she continues on another PC too.
 *   GET  /last-place          { place } or { place: null }
 *   POST /last-place {place}  { path, kind, name, step, scroll, at }
 * Off: ADAL_LAST_PLACE=0 (only the window's own storage, as before).
 *
 * Why it still forgot (2026-12-03, the owner: "remember what I was on yesterday before I close Adal Keep or the PC"):
 *   - it was kept under the NAME the window sends (X-Adal-Who, from the window's own storage): a window whose storage
 *     was wiped sends none and read "pc", and two employees of one PC sharing a name shared a place;
 *   - the time it was made was the window's clock: one window with its clock ahead kept every later place out.
 * Now (ADAL_LAST_PLACE_STAFF=0: as above): kept per signed-in employee (her signed key, staffRoles.whoIsAsking — the
 * same as her role), what was kept under her name before still read; a time from the future counts as now; a page's
 * own view (its tab and step, `view`) kept with it.
 */
import express from 'express'
import { whoIsAsking } from '../services/staffRoles.js'

const router = express.Router()
const on = () => process.env.ADAL_LAST_PLACE !== '0'
const whoOf = (req) => { try { return decodeURIComponent(String(req.headers['x-adal-who'] || '')).trim().slice(0, 80) || 'pc' } catch { return 'pc' } }
const nameKey = (req) => `last_place:${whoOf(req).toLowerCase()}`
export const staffOn = () => process.env.ADAL_LAST_PLACE_STAFF !== '0'
/** [the key it is kept under, the key it was kept under before (her name)]. */
async function keysOf(req) {
  if (!staffOn()) return [nameKey(req)]
  const w = await whoIsAsking(req.app.locals.db, req).catch(() => null)
  return w?.user?.id ? [`last_place:staff:${w.user.id}`, nameKey(req)] : [nameKey(req)]
}
const VIEW_KEY = /^adal-[a-z0-9-]{1,40}$/
function cleanView(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const out = {}
  for (const [k, x] of Object.entries(v).slice(0, 8)) if (VIEW_KEY.test(k) && (typeof x === 'string' || typeof x === 'number')) out[k] = String(x).slice(0, 80)
  return Object.keys(out).length ? out : undefined
}

/** Only a place inside Adal Keep (a path of its own pages), never an address elsewhere. */
export function cleanPlace(p) {
  if (!p || typeof p !== 'object') return null
  const path = String(p.path || '')
  if (!/^\/[A-Za-z0-9/_\-?=&%.~]*$/.test(path) || path.startsWith('//') || path.length > 300) return null
  return { path, kind: String(p.kind || '').slice(0, 40), name: String(p.name || '').slice(0, 80), step: String(p.step || '').slice(0, 80),
    scroll: Math.max(0, Math.min(1e6, Number(p.scroll) || 0)),
    at: staffOn() ? Math.min(Number(p.at) || Date.now(), Date.now()) : (Number(p.at) || Date.now()),   // (a clock ahead: now)
    ...(staffOn() && cleanView(p.view) ? { view: cleanView(p.view) } : {}) }
}

router.get('/last-place', async (req, res) => {
  if (!on()) return res.json({ place: null })
  try {
    const db = req.app.locals.db
    let place = null
    for (const key of await keysOf(req)) {
      place = cleanPlace(JSON.parse((await db('settings').where({ key }).first())?.value || 'null'))
      if (place) break
    }
    res.json({ place })
  } catch { res.json({ place: null }) }
})

router.post('/last-place', async (req, res) => {
  if (!on()) return res.json({ ok: false })
  const place = cleanPlace(req.body?.place)
  if (!place) return res.status(400).json({ error: 'Not a place in Adal Keep' })
  try {
    const db = req.app.locals.db, [key] = await keysOf(req), now = new Date().toISOString()
    const old = await db('settings').where({ key }).first()
    // (An older one never replaces a newer one: two windows of the same person.)
    try { if (old && Math.min(JSON.parse(old.value)?.at || 0, staffOn() ? Date.now() : Infinity) > place.at) return res.json({ ok: true, kept: 'newer' }) } catch {}
    if (old) await db('settings').where({ key }).update({ value: JSON.stringify(place), updated_at: now })
    else await db('settings').insert({ key, value: JSON.stringify(place), created_at: now, updated_at: now })
    res.json({ ok: true })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

export default router
