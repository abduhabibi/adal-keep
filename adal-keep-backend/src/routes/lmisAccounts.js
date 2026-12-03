import express from 'express'
import { seal } from '../services/accountVault.js'
import { agencyPassword, agencyPasswordOn, markOwnPassword } from '../services/agencyPassword.js'
const router = express.Router()

router.get('/accounts', async (req, res) => {
  try {
    const rows = await req.app.locals.db('lmis_accounts').orderBy('is_default', 'desc').orderBy('name')
    res.json(agencyPasswordOn() ? markOwnPassword(rows) : rows)
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// An LMIS code from the agency's phone (its SMS, sent through the online link).
router.post('/sms-code', async (req, res) => {
  try {
    // Only the agency's codes phone, once one is picked (services/codesPhone.js; off: ADAL_CODES_PHONE=0)
    const ok = await (await import('../services/codesPhone.js')).accepts(req.app.locals.db, { device: req.body?.device, name: req.body?.device_name })
    if (!ok.ok) return res.json({ ok: false, ignored: true, why: ok.why })
    const { addSmsCode } = await import('../services/smsCodes.js'); res.json(addSmsCode(req.body || {}, { db: req.app.locals.db }))
  }
  catch (e) { res.status(e.status || 500).json({ error: e.message }) }
})
// The codes of the last 10 minutes: every PC's document tray shows them to copy.
router.get('/sms-codes', async (req, res) => {
  const { listSmsCodes } = await import('../services/smsCodes.js')
  res.json(listSmsCodes())
})
router.post('/accounts', async (req, res) => {
  try {
    const db = req.app.locals.db
    const b = req.body || {}
    if (!b.name || !String(b.name).trim()) return res.status(400).json({ error: 'Name is required' })
    if (!b.phone || !String(b.phone).trim()) return res.status(400).json({ error: 'Phone is required' })
    // An account may leave its password empty when the agency has one (services/agencyPassword.js).
    if ((!b.password || !String(b.password).trim()) && !(await agencyPassword(db))) return res.status(400).json({ error: 'Password is required' })

    if (b.is_default) await db('lmis_accounts').update({ is_default: false })

    const [id] = await db('lmis_accounts').insert({
      name: String(b.name).trim(),
      phone: String(b.phone).trim(),
      login_value: String(b.phone).trim(),      // phone is the login
      password: seal(String(b.password || '')),
      agency_name: b.agency_name || '',
      is_default: !!b.is_default,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    res.json({ ok: true, id })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

router.patch('/accounts/:id', async (req, res) => {
  try {
    const db = req.app.locals.db
    const upd = {}
    for (const k of ['name', 'phone', 'password', 'agency_name', 'is_default']) {
      if (req.body[k] !== undefined) upd[k] = req.body[k]
    }
    if (upd.password) upd.password = seal(upd.password)
    // keep login_value in sync with phone
    if (upd.phone) upd.login_value = upd.phone
    if (upd.is_default) await db('lmis_accounts').update({ is_default: false })
    upd.updated_at = new Date().toISOString()
    await db('lmis_accounts').where('id', req.params.id).update(upd)
    res.json({ ok: true })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

router.delete('/accounts/:id', async (req, res) => {
  try {
    const { moveToTrash } = await import('../services/trash.js')
    await moveToTrash(req.app.locals.db, 'lmis_account', req.params.id, req)
    res.json({ ok: true })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

export default router