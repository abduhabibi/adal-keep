/**
 * /api/agent-page — the agent page (services/agentPage.js). Off: ADAL_AGENT_PAGE=0 (404).
 *   POST /agent-page/links {profileIds, agent, title?, hours?}   a private link (shown once here: copy it)
 *   GET  /agent-page/links                                        the links made and whether they are still open
 *   POST /agent-page/links/:hash/revoke                           ends a link at once
 *   GET  /agent-page/choices                                      asks Supabase for new answers now (the PC also asks every 15 s)
 * Sharing needs "export and back up" (the same right as sharing with a branch).
 */
import express from 'express'
import { agentPageOn, makeLink, listLinks, revokeLink, pullChoices, agencyStore } from '../services/agentPage.js'
import { agencyRpc } from '../services/branchShare.js'
import { permsFor } from '../services/staffRoles.js'

const router = express.Router()
router.use('/agent-page', (req, res, next) => agentPageOn() ? next() : res.status(404).json({ error: 'The agent page is off on this PC.' }))
const may = async (req, res, next) => {
  try { const { perms } = await permsFor(req.app.locals.db, req); if (perms.export_backup) return next(); res.status(403).json({ error: 'Your role cannot share CVs with agents. Ask the admin.', forbidden: true }) }
  catch (e) { res.status(500).json({ error: e.message }) }
}
const run = (fn) => async (req, res) => { try { res.json(await fn(req.app.locals.db, req)) } catch (e) { res.status(e.status || 500).json({ error: e.message }) } }
const baseOf = async () => {
  if (process.env.ADAL_AGENT_PAGE_URL) return process.env.ADAL_AGENT_PAGE_URL
  const { cloudConfig } = await import('../services/chatCloud.js'); return `${cloudConfig().url}/functions/v1/agent-page`
}

router.post('/agent-page/links', may, run(async (db, req) => makeLink(db, await agencyRpc(db), await agencyStore(db), { ...req.body, baseUrl: await baseOf() })))
router.get('/agent-page/links', run((db) => listLinks(db)))
router.post('/agent-page/links/:hash/revoke', may, run(async (db, req) => { await revokeLink(db, await agencyRpc(db), req.params.hash); return { ok: true } }))
router.get('/agent-page/choices', run(async (db) => ({ made: await pullChoices(db, await agencyRpc(db)) })))

export default router
