/** The robots' results (services/robotResults.js). Off: ADAL_ROBOT_RESULTS=0. */
import express from 'express'
import { resultsOn, robotResults } from '../services/robotResults.js'
const router = express.Router()
router.get('/robot-results', async (req, res) => {
  if (!resultsOn()) return res.json({ on: false })
  try { res.json({ on: true, ...(await robotResults(req.app.locals.db, { days: Math.min(90, Math.max(1, Number(req.query.days) || 14)) })) }) } catch (e) { res.status(500).json({ error: e.message }) }
})
export default router
