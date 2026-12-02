/** "Update all statuses" (services/statusSweep.js). Off: ADAL_STATUS_SWEEP=0. */
import express from 'express'
import { sweepOn, sweep, readSweep, runSweep } from '../services/statusSweep.js'

const router = express.Router()

router.get('/status-sweep', async (req, res) => {
  if (!sweepOn()) return res.json({ on: false })
  const kept = await readSweep(req.app.locals.db)
  res.json({ on: true, running: sweep.running, site: sweep.site, started_at: sweep.started_at, now: sweep.sites, sites: kept.sites || {}, girls: kept.girls || {}, at: kept.at || null })
})
router.post('/status-sweep', (req, res) => {
  if (!sweepOn()) return res.status(404).json({ error: 'off' })
  if (sweep.running) return res.json({ busy: true, site: sweep.site })
  runSweep(req.app.locals.db).catch(e => console.warn('[status-sweep]', e.message))
  res.json({ started: true })
})
// Adal Robots' part: LMIS's list read in its signed-in LMIS tab (asked by Adal Keep's sweep).
router.post('/status-sweep/lmis', async (req, res) => {
  if (!sweepOn()) return res.status(404).json({ error: 'off' })
  try { res.json(await (await import('../services/lmisStatus.js')).lmisStatusOnce(req.app.locals.db)) } catch (e) { res.json({ error: e.message }) }
})

export default router
