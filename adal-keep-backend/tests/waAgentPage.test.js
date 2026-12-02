// The WhatsApp page (the owner, 2026-12-02): each agent's own header above her CV, her record line per agent,
// and switched off (ADAL_WA_PAGE=0) everything as before. Through the real routes; no WhatsApp is reached.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knexLib from 'knex'

process.env.ADAL_WHATSAPP = '0'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-wapage-'))
const AP = await import('../src/services/waAgentPage.js')
const { default: router } = await import('../src/routes/whatsapp.js')
const { default: autoRouter } = await import('../src/routes/automations.js')
const db = knexLib({ client: 'sqlite3', connection: { filename: path.join(dir, 'db.sqlite') }, useNullAsDefault: true })
let base, srv
before(async () => {
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name'); t.string('musaned_stage'); t.string('contract_checked_at') })
  await db.schema.createTable('whatsapp_agents', t => { t.increments('id'); t.string('name'); t.string('number'); t.string('chat_id') })
  await db.schema.createTable('whatsapp_sends', t => { t.increments('id'); t.integer('profile_id'); t.integer('agent_id'); t.integer('template_id'); t.string('status'); t.string('sent_at') })
  await db.schema.createTable('profile_days', t => { t.increments('id'); t.integer('profile_id'); t.string('day'); t.text('data'); t.string('updated_at') })
  await (await import('../src/migrations/073_wa_agent_headers.js')).up(db)
  await db('profiles').insert({ id: 1, full_name: 'Amina Ali' })
  await db('whatsapp_agents').insert([{ id: 7, name: 'Al-Riyadh Office', number: '966500000001' }, { id: 8, name: 'Jeddah Office', number: '966500000002' }])
  const app = express(); app.use(express.json()); app.locals.db = db; app.use('/api', router); app.use('/api', autoRouter)
  await new Promise(ok => { srv = app.listen(0, '127.0.0.1', ok) }); base = `http://127.0.0.1:${srv.address().port}/api`
})
after(async () => { srv?.close(); await db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })
const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { s: r.status, d: await r.json() } }

test('each agent\'s header: set once, above her name on what goes to that agent; none set → as before', async () => {
  let r = await call('POST', '/whatsapp/agent-headers/7', { text: '  Adal Agency — for Al-Riyadh Office  ' })
  assert.equal(r.s, 200); assert.equal(r.d.header_text, 'Adal Agency — for Al-Riyadh Office')
  r = await call('GET', '/whatsapp/agent-headers')
  assert.deepEqual(r.d, { 7: 'Adal Agency — for Al-Riyadh Office' })
  assert.equal(await AP.captionFor(db, { id: 7 }, 'Amina Ali · EP1'), 'Adal Agency — for Al-Riyadh Office\nAmina Ali · EP1')
  assert.equal(await AP.captionFor(db, { id: 8 }, 'Amina Ali · EP1'), 'Amina Ali · EP1', 'an agent without a header: the caption as before')
  assert.equal((await call('POST', '/whatsapp/agent-headers/99', { text: 'x' })).s, 404)
})

test('her day-by-day record: one line per agent her CV went to', async () => {
  const at = new Date().toISOString()
  await db('whatsapp_sends').insert([
    { profile_id: 1, agent_id: 7, template_id: 3, status: 'sent', sent_at: at },
    { profile_id: 1, agent_id: 8, template_id: 3, status: 'sent', sent_at: at },
    { profile_id: 1, agent_id: 8, template_id: 3, status: 'failed', sent_at: at },
    { profile_id: 1, agent_id: 8, template_id: null, status: 'sent', sent_at: at },   // her video: not a CV line
  ])
  const r = await call('GET', '/profiles/1/days')
  assert.equal(r.s, 200, JSON.stringify(r.d))
  const lines = r.d.days.flatMap(d => d.changes || []).sort()
  assert.equal(lines.length, 2, JSON.stringify(lines))
  assert.match(lines[0], /^CV sent to Al-Riyadh Office on WhatsApp, \d\d:\d\d$/)
  assert.match(lines[1], /^CV sent to Jeddah Office on WhatsApp, \d\d:\d\d$/)
})

test('switched off (ADAL_WA_PAGE=0): the caption as before, no record lines, no header changes', async () => {
  process.env.ADAL_WA_PAGE = '0'
  try {
    assert.equal(await AP.captionFor(db, { id: 7 }, 'Amina Ali · EP1'), 'Amina Ali · EP1')
    assert.deepEqual(await AP.agentSendLines(db, 1), [])
    assert.equal((await call('POST', '/whatsapp/agent-headers/7', { text: 'y' })).s, 404)
  } finally { delete process.env.ADAL_WA_PAGE }
})
