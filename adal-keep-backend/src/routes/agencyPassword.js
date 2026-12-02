import express from 'express'
import { agencyPasswordOn, agencyPasswordStatus, setAgencyPassword } from '../services/agencyPassword.js'

/**
 * Settings → Portals → Agency password (services/agencyPassword.js):
 *   GET    /portals/agency-password   { on, set }   (never the password itself)
 *   PUT    /portals/agency-password   { password }  sets it ('' clears it)
 *   DELETE /portals/agency-password
 * Off: ADAL_AGENCY_PASSWORD=0 — GET says { on: false }, the others refuse.
 */
const router = express.Router()
router.get('/agency-password', async (req, res) => {
  try { res.set('Cache-Control', 'no-store').json(await agencyPasswordStatus(req.app.locals.db)) }
  catch (e) { res.status(500).json({ error: e.message }) }
})
router.put('/agency-password', async (req, res) => {
  if (!agencyPasswordOn()) return res.status(404).json({ error: 'The agency password is switched off on this PC' })
  try { res.json({ ok: true, ...(await setAgencyPassword(req.app.locals.db, req.body?.password)) }) }
  catch (e) { res.status(500).json({ error: e.message }) }
})
router.delete('/agency-password', async (req, res) => {
  if (!agencyPasswordOn()) return res.status(404).json({ error: 'The agency password is switched off on this PC' })
  try { res.json({ ok: true, ...(await setAgencyPassword(req.app.locals.db, '')) }) }
  catch (e) { res.status(500).json({ error: e.message }) }
})
export default router
