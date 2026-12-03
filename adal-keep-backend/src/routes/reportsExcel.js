/**
 * /api/reports and /api/excel (services/reports.js, services/excelIo.js; the owner, 2026-12-03, #15 and #16).
 *   GET  /reports/summary?months=12           the reports page (money totals only for a role that may see money)
 *   POST /excel/export { name, sheets }        any list → .xlsx
 *   POST /excel/import/preview  (the file)     her lines checked, nothing saved
 *   POST /excel/import/confirm { rows }        the fine and new ones added
 *   GET  /search/all?q=                       girls, agents, offices, brokers, employees (services/searchAll.js)
 * Off: ADAL_REPORTS=0, ADAL_EXCEL=0, ADAL_SEARCH_ALL=0.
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
// Recent: who did what, newest first (services/recentActivity.js). Only a role with "see reports". Off: ADAL_REPORTS_RECENT=0.
router.get('/reports/recent', async (req, res) => {
  try {
    const R = await import('../services/recentActivity.js'), db = req.app.locals.db
    await R.mayRecent(db, req)
    const out = await R.recent(db, req.query)
    if (req.query.people === '1') out.people = await R.people(db)
    res.set('Cache-Control', 'no-store').json(out)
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

// Search everything (services/searchAll.js, #37). Off: ADAL_SEARCH_ALL=0.
router.get('/search/all', async (req, res) => {
  try { const { searchAll } = await import('../services/searchAll.js'); res.set('Cache-Control', 'no-store').json(await searchAll(req.app.locals.db, req.query.q)) } catch (e) { fail(res, e) }
})

// What's new after an update (services/whatsNew.js, #39): the release's src/whats-new.json. Off: ADAL_WHATS_NEW=0.
router.get('/app/whats-new', async (req, res) => { const { whatsNew } = await import('../services/whatsNew.js'); res.set('Cache-Control', 'no-store').json(whatsNew()) })

export default router
