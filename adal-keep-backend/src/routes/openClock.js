/**
 * The agency's "Open until" (services/openClock.js). Off: ADAL_CLOCK=0 ({ on: false }).
 *   GET  /clock         where it stands: { mode, until, daysLeft, … } (the line at the top of every page)
 *   POST /clock/code    { code } the 5-digit code Adal gives (no internet needed): opened → { ok, until }
 *   POST /clock/check   read Adal's date from Supabase now
 */
import { Router } from 'express'
import * as C from '../services/openClock.js'

const router = Router()
// At most 6 wrong codes in 10 minutes per computer (25 of 100,000 codes are right at any moment: no guessing).
const misses = new Map()
const tooMany = (ip) => { const l = (misses.get(ip) || []).filter(t => Date.now() - t < 600000); misses.set(ip, l); return l.length >= 6 }
async function pcs() { try { const s = (await import('../services/subscription.js')); const st = s.statusPayload(); return [s.pcNumber(), st.pcNumber].filter(Boolean) } catch { return [] } }

router.get('/clock', async (req, res) => {
  try { res.json(await C.clockState(req.app.locals.db)) } catch (e) { res.json({ on: false, mode: 'open', error: e.message }) }
})
router.post('/clock/code', async (req, res) => {
  if (!C.clockOn()) return res.status(404).json({ error: 'The clock is off on this PC' })
  const ip = String(req.socket?.remoteAddress || '')
  if (tooMany(ip)) return res.status(429).json({ error: 'Too many wrong codes — wait 10 minutes' })
  try {
    const r = await C.useCode(req.app.locals.db, req.body?.code)
    if (!r.ok) { misses.get(ip)?.push(Date.now()); return res.status(400).json(r) }
    C.viewOnlyNow(req.app.locals.db)
    res.json({ ...r, state: await C.clockState(req.app.locals.db) })
  } catch (e) { res.status(500).json({ error: e.message }) }
})
router.post('/clock/check', async (req, res) => {
  try { await C.fetchClock(req.app.locals.db, { pcs: await pcs() }); res.json(await C.clockState(req.app.locals.db)) } catch (e) { res.status(500).json({ error: e.message }) }
})
export { pcs }
export default router
