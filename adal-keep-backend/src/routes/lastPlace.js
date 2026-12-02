/**
 * "Continue where you left off" kept on the PC too (2026-12-02, the owner: when Adal Keep is closed, Continue reopens
 * exactly that place — the girl, the page, the step — also after a restart). The window keeps it in its own storage
 * (lib/lastPlace.js); a restart, a new window profile or another address of the PC had none, so Continue was gone.
 * Kept per person (the employee signed in, by her name; "pc" when none) in settings, which every PC of the agency
 * has: she continues on another PC too.
 *   GET  /last-place          { place } or { place: null }
 *   POST /last-place {place}  { path, kind, name, step, scroll, at }
 * Off: ADAL_LAST_PLACE=0 (only the window's own storage, as before).
 */
import express from 'express'

const router = express.Router()
const on = () => process.env.ADAL_LAST_PLACE !== '0'
const whoOf = (req) => { try { return decodeURIComponent(String(req.headers['x-adal-who'] || '')).trim().slice(0, 80) || 'pc' } catch { return 'pc' } }
const keyOf = (req) => `last_place:${whoOf(req).toLowerCase()}`

/** Only a place inside Adal Keep (a path of its own pages), never an address elsewhere. */
export function cleanPlace(p) {
  if (!p || typeof p !== 'object') return null
  const path = String(p.path || '')
  if (!/^\/[A-Za-z0-9/_\-?=&%.~]*$/.test(path) || path.startsWith('//') || path.length > 300) return null
  return { path, kind: String(p.kind || '').slice(0, 40), name: String(p.name || '').slice(0, 80), step: String(p.step || '').slice(0, 80),
    scroll: Math.max(0, Math.min(1e6, Number(p.scroll) || 0)), at: Number(p.at) || Date.now() }
}

router.get('/last-place', async (req, res) => {
  if (!on()) return res.json({ place: null })
  try {
    const row = await req.app.locals.db('settings').where({ key: keyOf(req) }).first()
    res.json({ place: cleanPlace(JSON.parse(row?.value || 'null')) })
  } catch { res.json({ place: null }) }
})

router.post('/last-place', async (req, res) => {
  if (!on()) return res.json({ ok: false })
  const place = cleanPlace(req.body?.place)
  if (!place) return res.status(400).json({ error: 'Not a place in Adal Keep' })
  try {
    const db = req.app.locals.db, key = keyOf(req), now = new Date().toISOString()
    const old = await db('settings').where({ key }).first()
    // (An older one never replaces a newer one: two windows of the same person.)
    try { if (old && (JSON.parse(old.value)?.at || 0) > place.at) return res.json({ ok: true, kept: 'newer' }) } catch {}
    if (old) await db('settings').where({ key }).update({ value: JSON.stringify(place), updated_at: now })
    else await db('settings').insert({ key, value: JSON.stringify(place), created_at: now, updated_at: now })
    res.json({ ok: true })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

export default router
