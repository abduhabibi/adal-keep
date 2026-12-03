/**
 * /api/money — money per girl (services/money.js). Every call needs "see money" (Admin always). Off: ADAL_MONEY=0.
 *   GET  /money/me                      { on, may } — the pages show the money parts only when may
 *   GET  /money/types[?all=1]           the kinds; POST /money/types, PATCH /money/types/:id   (name, kind, active)
 *   GET  /profiles/:id/money            her lines and totals; POST adds one; DELETE /money/lines/:id puts one away
 *   GET  /money/per-girl?from=&to=      every girl's totals
 */
import express from 'express'
import * as M from '../services/money.js'

const router = express.Router()
const by = (req) => { try { return decodeURIComponent(req.get('x-adal-who') || '') } catch { return '' } }
const run = (fn) => async (req, res) => {
  try { const user = await M.mayMoney(req.app.locals.db, req); res.set('Cache-Control', 'no-store').json(await fn(req.app.locals.db, req, user)) }
  catch (e) { res.status(e.status || 400).json({ error: e.message }) }
}

router.get('/money/me', async (req, res) => {
  if (!M.moneyOn()) return res.json({ on: false, may: false })
  try { await M.mayMoney(req.app.locals.db, req); res.json({ on: true, may: true }) } catch { res.json({ on: true, may: false }) }
})
router.get('/money/types', run((db, req) => M.types(db, { all: req.query.all === '1' })))
router.post('/money/types', run((db, req) => M.saveType(db, null, req.body)))
router.patch('/money/types/:id', run((db, req) => M.saveType(db, req.params.id, req.body)))
router.get('/profiles/:id/money', run((db, req) => M.ofProfile(db, req.params.id)))
router.post('/profiles/:id/money', run((db, req, user) => M.addLine(db, req.params.id, req.body, user?.name || by(req))))
router.delete('/money/lines/:id', run((db, req) => M.removeLine(db, req.params.id)))
router.get('/money/per-girl', run((db, req) => M.perGirl(db, req.query)))

export default router
