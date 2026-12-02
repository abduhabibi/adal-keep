/**
 * /api/whatsapp — each person's WhatsApp (Settings → WhatsApp), their agents,
 * and the CVs they send (profile page, CVs → WhatsApp). Whose WhatsApp: ?u=
 * (the employee chosen on that PC or phone — also through the phone's online
 * copy, which passes no headers).
 */
import express from 'express'
import os from 'os'
import { linkLog, sendLinkLog } from '../services/waLinkCode.js'
import * as W from '../services/whatsapp.js'
import { lastNumber, keyOf, stateOf, allStates, connect, linkByCode, cancelLink, prepare, openWeb, logout, listChats, chatForNumber, agentRow, agentsOf, sendCV, sendMany, bulk, notifyMany, notices, sendsOf, onChosen, available, agentLimit, roomForAgent, waitingOnly } from '../services/whatsapp.js'

const router = express.Router()
// WhatsApp is in the Standard plan (plans.js): connecting and sending need it; looking does not.
router.use(async (req, res, next) => {
  if (req.method !== 'POST' || !/^\/(whatsapp\/(connect|link|prepare|open-web|bulk|notify)|profiles\/\d+\/whatsapp\/send)/.test(req.path)) return next()
  const { requireFeature } = await import('../services/plans.js')
  requireFeature('whatsapp')(req, res, next)
})
const fail = (res, e) => res.status(400).json({ error: e.message })
const failAs = (res, e) => res.status(e.status || 400).json({ error: e.message })
const now = () => new Date().toISOString()
const who = (req) => keyOf(req.query.u ?? req.body?.u)
const from = (req) => String(req.pcAccess?.name || (req.headers['x-adal-cloud'] ? 'phone' : os.hostname())).slice(0, 80)
const by = (req) => { try { return decodeURIComponent(req.get('x-adal-who') || '') } catch { return '' } }

router.get('/whatsapp', async (req, res) => res.json({ agent_limit: await agentLimit(req.app.locals.db), ...stateOf(who(req)), key: who(req), last_number: lastNumber(who(req)), number_box: process.env.ADAL_WA_NUMBER_BOX !== '0', others: allStates().filter(s => s.key !== who(req) && s.status === 'ready') }))
router.post('/whatsapp/open-web', async (req, res) => { try { res.json(await openWeb(req.app.locals.db, who(req))) } catch (e) { fail(res, e) } })
// With a number: WhatsApp's 8-character code from the browser already open (linkByCode), never a new one.
router.post('/whatsapp/connect', async (req, res) => { try { res.json(req.body?.phone ? await linkByCode(req.app.locals.db, who(req), req.body.phone) : await connect(req.app.locals.db, who(req))) } catch (e) { fail(res, e) } })
router.post('/whatsapp/link', async (req, res) => { try { res.json(await linkByCode(req.app.locals.db, who(req), req.body?.phone || lastNumber(who(req)))) } catch (e) { fail(res, e) } })
// The X on a code being asked: that try stops, WhatsApp's page stays open for the next one.
router.post('/whatsapp/link/cancel', (req, res) => { try { res.json(cancelLink(who(req))) } catch (e) { fail(res, e) } })
// The link's steps on this PC (numbers masked), and "Send this PC's WhatsApp log" to Adal.
router.get('/whatsapp/link-log', (req, res) => res.json({ steps: linkLog(who(req)) }))
router.post('/whatsapp/link-log/send', async (req, res) => { try { res.json(await sendLinkLog(req.app.locals.db, who(req), stateOf(who(req)))) } catch (e) { fail(res, e) } })
// The phone's WhatsApp page opened: the PC loads WhatsApp's page now, so the code is there at once.
router.post('/whatsapp/prepare', (req, res) => { try { res.json(prepare(req.app.locals.db, who(req))) } catch (e) { fail(res, e) } })
router.post('/whatsapp/logout', async (req, res) => { try { await logout(who(req)); res.json(stateOf(who(req))) } catch (e) { fail(res, e) } })
router.get('/whatsapp/chats', async (req, res) => { try { res.json(await listChats(who(req))) } catch (e) { fail(res, e) } })

// Messages (the PC's page and the phone): one chat, send, edit and delete your own.
router.get('/whatsapp/chats/:id/messages', async (req, res) => { try { res.json(await W.chatMessages(who(req), req.params.id, req.query.limit)) } catch (e) { failAs(res, e) } })
router.post('/whatsapp/chats/:id/send', async (req, res) => { try { res.json(await W.sendText(who(req), req.params.id, req.body?.text)) } catch (e) { failAs(res, e) } })
router.post('/whatsapp/messages/:id/edit', async (req, res) => { try { res.json(await W.editText(who(req), req.params.id, req.body?.text)) } catch (e) { failAs(res, e) } })
router.post('/whatsapp/messages/:id/delete', async (req, res) => { try { res.json(await W.deleteText(who(req), req.params.id, { everyone: req.body?.everyone !== false })) } catch (e) { failAs(res, e) } })
router.get('/whatsapp/agents', async (req, res) => {
  const db = req.app.locals.db
  const agents = (await agentsOf(db, who(req)).orderBy('name')).map(agentRow)
  const counts = await db('whatsapp_sends').select('agent_id', 'status').count('* as n').groupBy('agent_id', 'status')
  for (const a of agents) a.counts = Object.fromEntries(counts.filter(c => c.agent_id === a.id).map(c => [c.status, Number(c.n)]))
  res.json(agents)
})

async function agentBody(req) {
  const b = req.body || {}
  const row = {}
  if (b.name !== undefined) row.name = String(b.name).trim().slice(0, 120)
  if (b.chat_id) row.chat_id = String(b.chat_id)
  // (The agency's one is off and this PC has its own: that one looks the number up.)
  else if (b.number) row.chat_id = await chatForNumber(who(req), b.number).catch(async (e) => { const o = await import('../services/waOwn.js'); if (o.ownState().status !== 'ready') throw e; return o.checkNumber(b.number) })
  if (b.template_ids !== undefined) row.template_ids = JSON.stringify((b.template_ids || []).map(Number).filter(Boolean))
  if (b.musaned_office !== undefined) row.musaned_office = String(b.musaned_office || '').trim().slice(0, 200)
  if (b.active !== undefined) row.active = b.active ? 1 : 0
  return row
}
const mine = (req) => agentsOf(req.app.locals.db, who(req)).andWhere('id', req.params.id)

router.post('/whatsapp/agents', async (req, res) => {
  try {
    const db = req.app.locals.db
    const row = await agentBody(req)
    if (!row.name) throw new Error('Type the agent\'s name')
    if (!row.chat_id) throw new Error('Pick the agent\'s chat or type the number')
    await roomForAgent(db)
    const [id] = await db('whatsapp_agents').insert({ template_ids: '[]', active: 1, ...row, user_key: who(req), created_at: now(), updated_at: now() })
    res.json(agentRow(await db('whatsapp_agents').where('id', id).first()))
  } catch (e) { fail(res, e) }
})
router.patch('/whatsapp/agents/:id', async (req, res) => {
  try {
    if (!(await mine(req).first())) throw new Error('Not one of your agents')
    await mine(req).update({ ...(await agentBody(req)), updated_at: now() })
    res.json(agentRow(await mine(req).first()))
  } catch (e) { fail(res, e) }
})
router.delete('/whatsapp/agents/:id', async (req, res) => {
  await mine(req).update({ active: 0, updated_at: now() })
  res.json({ ok: true })
})

// One profile's CV to the chosen agents (none chosen → all of mine).
// Which of these profiles' CVs each agent was ever sent (?profile_ids=1,2,3): { agent_id: [profile ids] }.
router.get('/whatsapp/sent', async (req, res) => {
  try {
    const ids = String(req.query.profile_ids || '').split(',').map(Number).filter(n => n > 0).slice(0, 500)
    if (!ids.length) return res.json({})
    const rows = await req.app.locals.db('whatsapp_sends').whereIn('profile_id', ids).whereNot('status', 'failed').distinct('agent_id', 'profile_id')
    const out = {}
    for (const r of rows) (out[r.agent_id] ||= []).push(r.profile_id)
    res.json(out)
  } catch (e) { fail(res, e) }
})
router.get('/profiles/:id/whatsapp', async (req, res) => { try { res.json(await sendsOf(req.app.locals.db, req.params.id)) } catch (e) { fail(res, e) } })
router.post('/profiles/:id/whatsapp/send', async (req, res) => {
  try { res.json({ results: await sendCV(req.app.locals.db, who(req), Number(req.params.id), req.body?.agent_ids || [], by(req), from(req)) }) }
  catch (e) { fail(res, e) }
})
router.post('/profiles/:id/whatsapp/close', async (req, res) => { try { await onChosen(req.app.locals.db, Number(req.params.id)); res.json(await sendsOf(req.app.locals.db, req.params.id)) } catch (e) { fail(res, e) } })

// CVs → WhatsApp: the ones not chosen yet, and many at once.
router.get('/whatsapp/notices-log', async (req, res) => { try { const m = await import('../services/waNoticeLog.js'); res.json({ enabled: m.noticeLogOn(), rows: m.noticeLogOn() ? m.readNoticeLog(Number(req.query.limit) || 100) : [] }) } catch (e) { fail(res, e) } })
router.get('/whatsapp/available', async (req, res) => { try { res.json(await available(req.app.locals.db, who(req))) } catch (e) { fail(res, e) } })
router.get('/whatsapp/bulk', (req, res) => res.json(bulk[who(req)] || { running: false }))
router.post('/whatsapp/bulk', async (req, res) => {
  try {
    const asked = (req.body?.profile_ids || []).map(Number).filter(Boolean)
    if (!asked.length) throw new Error('Choose the profiles to send')
    // Only the Waiting tab's girls (on Musaned, not chosen yet) go to agents.
    const waiting = await waitingOnly(req.app.locals.db, asked)
    const ids = asked.filter(id => waiting.has(id))
    if (!ids.length) throw new Error('None of them is in Waiting (added to Musaned, not chosen yet): only those CVs go to agents on WhatsApp')
    res.json({ ...sendMany(req.app.locals.db, who(req), ids, req.body?.agent_ids || [], by(req), from(req)), not_waiting: asked.length - ids.length })
  } catch (e) { fail(res, e) }
})

// A message (text and/or a voice note) to each picked profile — her phone or her broker's.
router.get('/whatsapp/notify', (req, res) => res.json(notices[who(req)] || { running: false }))
router.post('/whatsapp/notify', (req, res) => {
  try {
    const ids = (req.body?.profile_ids || []).map(Number).filter(Boolean)
    if (!ids.length) throw new Error('Choose the profiles to message')
    const audio = req.body?.audio?.data ? { data: String(req.body.audio.data), mime: String(req.body.audio.mime || '') } : null
    res.json(notifyMany(req.app.locals.db, who(req), { profileIds: ids, to: ['broker', 'her'].includes(req.body?.to) ? req.body.to : 'agent', text: String(req.body?.text || ''), audio }, by(req)))
  } catch (e) { fail(res, e) }
})

// Profiles to any chat (services/waProfile.js): CV, photos, passport, a short text — only on Send. Off: ADAL_WA_SEND_PROFILE=0.
const P = () => import('../services/waProfile.js')
router.get('/whatsapp/send-profile/on', async (req, res) => res.set('Cache-Control', 'no-store').json({ on: (await P()).waProfileOn() }))
router.get('/whatsapp/send-profile/chats', async (req, res) => { try { res.json(await (await P()).chatsToPick(req.app.locals.db, who(req))) } catch (e) { failAs(res, e) } })
router.get('/profiles/:id/whatsapp/items', async (req, res) => { try { res.json(await (await P()).itemsOf(req.app.locals.db, Number(req.params.id))) } catch (e) { failAs(res, e) } })
router.get('/whatsapp/send-profile', async (req, res) => res.set('Cache-Control', 'no-store').json((await P()).jobs[who(req)] || { running: false }))
router.post('/whatsapp/send-profile', async (req, res) => {
  try {
    const b = req.body || {}
    res.json(await (await P()).sendProfiles(req.app.locals.db, who(req), { profileIds: b.profile_ids, to: b.to, items: b.items, text: b.text }, by(req), from(req)))
  } catch (e) { failAs(res, e) }
})

// The WhatsApp page (services/waAgentPage.js): each agent's header text. Off: ADAL_WA_PAGE=0.
const AP = () => import('../services/waAgentPage.js')
router.get('/whatsapp/agent-headers', async (req, res) => { try { res.json(await (await AP()).headers(req.app.locals.db)) } catch (e) { failAs(res, e) } })
router.post('/whatsapp/agent-headers/:id', async (req, res) => { try { res.json(await (await AP()).setHeader(req.app.locals.db, req.params.id, req.body?.text)) } catch (e) { failAs(res, e) } })
// Each agent's ready girls not sent to it yet (waAgentPage.agentProfiles). Off: ADAL_WA_AGENT_PROFILES=0.
router.get('/whatsapp/agent-profiles', async (req, res) => { try { res.set('Cache-Control', 'no-store').json(await (await AP()).agentProfiles(req.app.locals.db, who(req))) } catch (e) { failAs(res, e) } })

export default router
