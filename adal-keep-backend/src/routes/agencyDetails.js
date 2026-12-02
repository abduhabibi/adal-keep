import express from 'express'

/**
 * Settings → Agency → Agency details (final-day review, 2026-12-02): the phones and the owner's name were asked once,
 * in the first-start wizard, and could never be changed again. GET shows them; PUT changes the owner's name and the
 * three phones. The agency's name is shown only: the licence and the online copy know the agency by it.
 *   GET /agency-details   { name, owner_name, phone1, phone2, phone3 }
 *   PUT /agency-details   { owner_name?, phone1?, phone2?, phone3? }
 * Off: ADAL_AGENCY_DETAILS=0 (GET says { on: false }, PUT refuses).
 */
export const agencyDetailsOn = () => process.env.ADAL_AGENCY_DETAILS !== '0'
const FIELDS = ['owner_name', 'phone1', 'phone2', 'phone3']
const router = express.Router()
router.get('/agency-details', async (req, res) => {
  if (!agencyDetailsOn()) return res.json({ on: false })
  try {
    const c = await req.app.locals.db('companies').first('name', ...FIELDS)
    res.set('Cache-Control', 'no-store').json({ on: true, exists: !!c, name: c?.name || '', ...Object.fromEntries(FIELDS.map(k => [k, c?.[k] || ''])) })
  } catch (e) { res.status(500).json({ error: e.message }) }
})
router.put('/agency-details', async (req, res) => {
  if (!agencyDetailsOn()) return res.status(404).json({ error: 'Switched off on this PC' })
  try {
    const db = req.app.locals.db
    const c = await db('companies').first('id', ...FIELDS)
    if (!c) return res.status(400).json({ error: 'The agency is not set up yet' })
    const upd = {}
    for (const k of FIELDS) if (req.body?.[k] !== undefined) upd[k] = String(req.body[k] ?? '').trim().slice(0, 120) || null
    if (!Object.keys(upd).length) return res.json({ ok: true })
    const after = { ...c, ...upd }
    if (!after.phone1 && !after.phone2 && !after.phone3) return res.status(400).json({ error: 'Keep at least one agency phone' })
    await db('companies').where('id', c.id).update(upd)
    res.json({ ok: true })
  } catch (e) { res.status(500).json({ error: e.message }) }
})
export default router
