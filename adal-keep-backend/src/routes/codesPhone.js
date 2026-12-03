/**
 * /api/codes-phone — which phone is the agency's codes phone (services/codesPhone.js). Off: ADAL_CODES_PHONE=0 (404).
 *   GET    /codes-phone            { current, seen: [phones that sent a code lately] }
 *   PUT    /codes-phone {device, name}   pick (the phone app's switch, or Settings)
 *   DELETE /codes-phone            no one picked: every phone's codes are taken
 */
import express from 'express'
import { codesPhoneOn, current, seenPhones, pick, clear } from '../services/codesPhone.js'
const router = express.Router()
router.use('/codes-phone', (req, res, next) => codesPhoneOn() ? next() : res.status(404).json({ error: 'The codes phone is off on this PC.' }))
const run = (fn) => async (req, res) => { try { res.json(await fn(req.app.locals.db, req)) } catch (e) { res.status(e.status || 500).json({ error: e.message }) } }
router.get('/codes-phone', run(async (db) => ({ current: await current(db), seen: await seenPhones(db) })))
router.put('/codes-phone', run((db, req) => pick(db, req.body || {})))
router.delete('/codes-phone', run((db) => clear(db)))
export default router
