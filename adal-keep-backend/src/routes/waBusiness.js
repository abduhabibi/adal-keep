/**
 * /api/wa-business — the official WhatsApp Business sender, optional (services/waBusiness.js). Off by default; ADAL_WA_BUSINESS=0 hard off.
 *   GET  /wa-business         the settings (never the token)
 *   PUT  /wa-business         { enabled, phone_number_id, token, version }
 *   POST /wa-business/test    asks Meta whether the number id and token work
 * Changing it needs "change settings".
 */
import express from 'express'
import { businessAllowed, publicConfig, setConfig, testConnection } from '../services/waBusiness.js'
import { permsFor } from '../services/staffRoles.js'

const router = express.Router()
router.use('/wa-business', (req, res, next) => businessAllowed() ? next() : res.status(404).json({ error: 'WhatsApp Business is off on this PC.' }))
const may = async (req, res, next) => { try { const { perms } = await permsFor(req.app.locals.db, req); if (perms.change_settings) return next(); res.status(403).json({ error: 'Your role cannot change settings.', forbidden: true }) } catch (e) { res.status(500).json({ error: e.message }) } }
const run = (fn) => async (req, res) => { try { res.json(await fn(req.app.locals.db, req)) } catch (e) { res.status(e.status || 500).json({ error: e.message }) } }
router.get('/wa-business', run((db) => publicConfig(db)))
router.put('/wa-business', may, run((db, req) => setConfig(db, req.body || {})))
router.post('/wa-business/test', may, run((db) => testConnection(db)))
export default router
