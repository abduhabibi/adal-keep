/**
 * Each Saudi agent's EPRO design and "Make EPRO" on a girl (services/eproDesigns.js). Off: ADAL_EPRO_DESIGNS=0 → 404.
 *   GET  /epro/agents                  the agents, with or without a design
 *   GET  /epro/designs/:agentId        its design (the default page when it has none yet)
 *   PUT  /epro/designs/:agentId        save it { html_content, css_content, header, signature, stamp }
 *   POST /epro/designs/:agentId/preview  { profile_id?, html_content?, css_content? } → the filled page (HTML)
 *   GET  /epro/for/:profileId          the agent who chose her (pre-chosen in "Make EPRO")
 *   POST /epro/make/:profileId         { agent_id? } → her EPRO PDF in her documents
 */
import { Router } from 'express'
import * as E from '../services/eproDesigns.js'

const router = Router()
router.use('/epro', (req, res, next) => (E.eproOn() ? next() : res.status(404).json({ error: 'EPRO designs are turned off on this PC.' })))
const wrap = (fn) => async (req, res) => { try { await fn(req, res, req.app.locals.db) } catch (e) { res.status(e.status || 500).json({ error: e.message }) } }

router.get('/epro/agents', wrap(async (req, res, db) => res.json({ agents: await E.agentsWithDesigns(db) })))
router.get('/epro/designs/:agentId', wrap(async (req, res, db) => {
  const d = await E.designOf(db, req.params.agentId)
  res.json(d || { agent_id: Number(req.params.agentId), html_content: E.DEFAULT_HTML, css_content: E.DEFAULT_CSS, header: null, signature: null, stamp: null, is_default: true })
}))
router.put('/epro/designs/:agentId', wrap(async (req, res, db) => res.json(await E.saveDesign(db, req.params.agentId, req.body || {}))))
router.post('/epro/designs/:agentId/preview', wrap(async (req, res, db) => {
  const saved = await E.designOf(db, req.params.agentId)
  const design = { ...(saved || {}), ...Object.fromEntries(Object.entries(req.body || {}).filter(([k, v]) => v !== undefined && ['html_content', 'css_content', 'header', 'signature', 'stamp'].includes(k))) }
  const agent = await db('whatsapp_agents').where('id', Number(req.params.agentId)).first()
  const p = req.body?.profile_id ? await db('profiles').where('id', Number(req.body.profile_id)).first() : null
  const data = p ? await E.dataFor(db, p, agent, design) : { full_name: 'Her name', passport_number: 'EP0000000', nationality: 'Ethiopian', date_of_birth: '2000-01-01', religion: 'Muslim', employer_name: 'Employer', contract_number: '—', visa_number: '—', agent_name: agent?.name || 'Agent', musaned_office: agent?.musaned_office || '', today: new Date().toISOString().slice(0, 10), header: design.header || '', signature: design.signature || '', stamp: design.stamp || '' }
  res.type('html').send(E.pageOf(design, data))
}))
router.get('/epro/for/:profileId', wrap(async (req, res, db) => {
  const p = await db('profiles').where('id', Number(req.params.profileId)).first()
  const a = p ? await E.agentForHer(db, p) : null
  res.json({ agent: a ? { id: a.id, name: a.name, has_design: !!(await E.designOf(db, a.id)) } : null })
}))
router.post('/epro/make/:profileId', wrap(async (req, res, db) => res.json(await E.makeEpro(db, req.params.profileId, req.body?.agent_id || null))))
export default router
