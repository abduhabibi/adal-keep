/**
 * /api/branch-share — branches linked with one password, a profile shared with one click (services/branchShare.js).
 *   GET  /branch-share                     the linked branches, what came lately
 *   POST /branch-share/code                a link password for another branch (a day, once)
 *   POST /branch-share/join   {code}       the other branch's link password: linked
 *   POST /branch-share/unlink {other}
 *   POST /branch-share/send   {profileId, to}
 * Linking needs "change settings", sharing "export and back up". Off: ADAL_BRANCH_SHARE=0 (404).
 */
import express from 'express'
import { branchShareOn, makeCode, joinCode, links, unlink, shareProfile, agencyRpc, shareStatus } from '../services/branchShare.js'
import { permsFor } from '../services/staffRoles.js'
import { getConfig } from '../services/telegramBackup.js'

const router = express.Router()
router.use('/branch-share', (req, res, next) => branchShareOn() ? next() : res.status(404).json({ error: 'Branch sharing is off on this PC.' }))

const may = (perm) => async (req, res, next) => {
  try {
    const { perms } = await permsFor(req.app.locals.db, req)
    if (perms[perm]) return next()
    res.status(403).json({ error: perm === 'export_backup' ? 'Your role cannot share profiles with another branch. Ask the admin.' : 'Your role cannot link branches. Ask the admin.', forbidden: perm })
  } catch (e) { res.status(500).json({ error: e.message }) }
}
const run = (fn) => async (req, res) => {
  try { const db = req.app.locals.db; res.json(await fn(db, await agencyRpc(db), req)) } catch (e) { res.status(e.status || 500).json({ error: e.message }) }
}

router.get('/branch-share', run(async (db, rpc) => ({ links: await links(db, rpc), took: shareStatus.took, error: shareStatus.error, channel: !!getConfig().chat_id })))
router.post('/branch-share/code', may('change_settings'), run((db, rpc) => makeCode(db, rpc)))
router.post('/branch-share/join', may('change_settings'), run((db, rpc, req) => joinCode(db, rpc, req.body?.code)))
router.post('/branch-share/unlink', may('change_settings'), run(async (db, rpc, req) => { await unlink(db, rpc, String(req.body?.other || '')); return { ok: true } }))
router.post('/branch-share/send', may('export_backup'), run((db, rpc, req) =>
  shareProfile(db, rpc, { profileId: Number(req.body?.profileId), to: String(req.body?.to || ''), chat: getConfig().chat_id })))

export default router
