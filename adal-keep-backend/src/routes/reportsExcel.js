/**
 * /api/reports and /api/excel (services/reports.js, services/excelIo.js; the owner, 2026-12-03, #15 and #16).
 *   GET  /reports/summary?months=12           the reports page (money totals only for a role that may see money)
 *   POST /excel/export { name, sheets }        any list → .xlsx
 *   POST /excel/import/preview  (the file)     her lines checked, nothing saved
 *   POST /excel/import/confirm { rows }        the fine and new ones added
 * Off: ADAL_REPORTS=0, ADAL_EXCEL=0.
 */
import express from 'express'
import { summary } from '../services/reports.js'
import { exportFile, preview, confirm, excelOn } from '../services/excelIo.js'

const router = express.Router()
const fail = (res, e) => res.status(e.status || 400).json({ error: e.message })
const by = (req) => { try { return decodeURIComponent(req.get('x-adal-who') || '') } catch { return '' } }

router.get('/reports/summary', async (req, res) => {
  try {
    const db = req.app.locals.db
    const { mayMoney } = await import('../services/money.js')
    const may = await mayMoney(db, req).then(() => true, () => false)
    res.set('Cache-Control', 'no-store').json(await summary(db, { months: req.query.months, may_money: may }))
  } catch (e) { fail(res, e) }
})
router.get('/excel/on', (req, res) => res.json({ on: excelOn() }))
router.post('/excel/export', (req, res) => {
  try {
    const { name, buf } = exportFile(req.body)
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .set('Content-Disposition', `attachment; filename="export.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`).send(buf)
  } catch (e) { fail(res, e) }
})
router.post('/excel/import/preview', express.raw({ type: () => true, limit: '20mb' }), async (req, res) => {
  try { res.json(await preview(req.app.locals.db, Buffer.isBuffer(req.body) ? req.body : null)) } catch (e) { fail(res, e) }
})
router.post('/excel/import/confirm', async (req, res) => {
  try {
    const { permsFor } = await import('../services/staffRoles.js')
    const { user } = await permsFor(req.app.locals.db, req).catch(() => ({}))
    res.json(await confirm(req.app.locals.db, req.body?.rows, user?.name || by(req)))
  } catch (e) { fail(res, e) }
})

export default router
