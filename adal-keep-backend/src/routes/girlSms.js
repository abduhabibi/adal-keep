/**
 * /api/girl-sms — SMS to the girls when their status changes, sent by the agency's phone (services/girlSms.js). Off by default; ADAL_GIRL_SMS=0 hard off.
 *   GET  /girl-sms                       { settings, log }
 *   PUT  /girl-sms {enabled}             switch on/off (needs "change settings")
 *   GET  /girl-sms/next                  the phone asks for the next message to send
 *   POST /girl-sms/:id/result {ok,error} the phone says how it went
 *   GET/PUT /girl-sms/optout/:profileId  the per-girl opt-out ({out})
 */
import express from 'express'
import { girlSmsAllowed, settings, setEnabled, next, result, log, optedOut, setOptOut } from '../services/girlSms.js'
import { permsFor } from '../services/staffRoles.js'
const router = express.Router()
router.use('/girl-sms', (req, res, next2) => girlSmsAllowed() ? next2() : res.status(404).json({ error: 'SMS to the girls is off on this PC.' }))
const may = async (req, res, n) => { try { const { perms } = await permsFor(req.app.locals.db, req); if (perms.change_settings) return n(); res.status(403).json({ error: 'Your role cannot change settings.', forbidden: true }) } catch (e) { res.status(500).json({ error: e.message }) } }
const run = (fn) => async (req, res) => { try { res.json(await fn(req.app.locals.db, req)) } catch (e) { res.status(e.status || 500).json({ error: e.message }) } }
router.get('/girl-sms', run(async (db, req) => ({ settings: await settings(db), log: await log(db, Number(req.query.limit) || 100) })))
router.put('/girl-sms', may, run((db, req) => setEnabled(db, !!req.body?.enabled)))
router.get('/girl-sms/next', run(async (db) => ({ message: await next(db) })))
router.post('/girl-sms/:id/result', run((db, req) => result(db, req.params.id, req.body || {})))
router.get('/girl-sms/optout/:profileId', run(async (db, req) => ({ out: await optedOut(db, req.params.profileId) })))
router.put('/girl-sms/optout/:profileId', run((db, req) => setOptOut(db, req.params.profileId, !!req.body?.out)))
export default router
