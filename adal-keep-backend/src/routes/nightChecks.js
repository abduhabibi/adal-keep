/** Settings → Robots at night (services/nightChecks.js). Off: ADAL_NIGHT_CHECKS=0. */
import express from 'express'
import { nightOn, readNight, saveNight } from '../services/nightChecks.js'
const router = express.Router()
router.get('/night-checks', async (req, res) => {
  if (!nightOn()) return res.json({ enabled: false })
  const db = req.app.locals.db
  res.json({ enabled: true, ...(await readNight(db)), last_night: (await db('settings').where('key', 'night_checks_day').first())?.value || null })
})
router.put('/night-checks', async (req, res) => {
  if (!nightOn()) return res.status(404).json({ error: 'off' })
  try { res.json({ enabled: true, ...(await saveNight(req.app.locals.db, req.body || {})) }) } catch (e) { res.status(500).json({ error: e.message }) }
})
export default router
