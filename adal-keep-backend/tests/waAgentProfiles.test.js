// The WhatsApp page, by agent (the owner, 2026-12-02: "show me which agents have which available profiles"):
// each active agent with the ready girls (CV made, in Waiting, not chosen) not sent to it yet; a failed send
// does not count; names only; switched off (ADAL_WA_AGENT_PROFILES=0 or ADAL_WA_PAGE=0) → 404. No WhatsApp is reached.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knexLib from 'knex'

process.env.ADAL_WHATSAPP = '0'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-waagents-'))
const { default: router } = await import('../src/routes/whatsapp.js')
const db = knexLib({ client: 'sqlite3', connection: { filename: path.join(dir, 'db.sqlite') }, useNullAsDefault: true })
let base, srv, queries = 0
before(async () => {
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name'); t.string('passport_number'); t.string('musaned_stage'); t.string('status'); t.string('chosen_at'); t.string('deleted_at'); t.string('updated_at') })
  await db.schema.createTable('automation_queue', t => { t.increments('id'); t.integer('profile_id'); t.string('workflow_id'); t.string('status'); t.string('pause_reason') })
  await db.schema.createTable('profile_fields', t => { t.increments('id'); t.integer('profile_id'); t.string('name') })
  await db.schema.createTable('files', t => { t.increments('id'); t.integer('profile_field_id'); t.string('path') })
  await db.schema.createTable('whatsapp_agents', t => { t.increments('id'); t.string('name'); t.string('chat_id'); t.string('musaned_office'); t.integer('active'); t.string('user_key'); t.text('template_ids') })
  await db.schema.createTable('whatsapp_sends', t => { t.increments('id'); t.integer('profile_id'); t.integer('agent_id'); t.integer('template_id'); t.string('status'); t.string('sent_at'); t.string('user_key') })
  await db('profiles').insert([
    { id: 1, full_name: 'Amina Ali', passport_number: 'EP1' },
    { id: 2, full_name: 'Bethel Kebede', passport_number: 'EP2' },
    { id: 3, full_name: 'Chaltu Abdi', passport_number: 'EP3' },
    { id: 4, full_name: 'Chosen One', passport_number: 'EP4', chosen_at: '2026-12-01' },   // chosen: on nobody's list
    { id: 5, full_name: 'No CV Yet', passport_number: 'EP5' },                              // no CV: not ready
    { id: 6, full_name: 'Not On Musaned', passport_number: 'EP6' },                         // not in Waiting
  ])
  await db('automation_queue').insert([1, 2, 3, 4, 5].map(id => ({ profile_id: id, workflow_id: 'musaned_add_candidate', status: 'done' })))
  for (const id of [1, 2, 3, 4, 6]) {
    const [f] = await db('profile_fields').insert({ profile_id: id, name: 'CV' })
    await db('files').insert({ profile_field_id: f, path: `cv${id}.pdf` })
  }
  await db('whatsapp_agents').insert([
    { id: 7, name: 'Al-Riyadh Office', chat_id: '966500000001@c.us', active: 1 },
    { id: 8, name: 'Jeddah Office', chat_id: '966500000002@c.us', musaned_office: 'Jeddah 12', active: 1 },
    { id: 9, name: 'Old Office', chat_id: '966500000003@c.us', active: 0 },
  ])
  await db('whatsapp_sends').insert([
    { profile_id: 1, agent_id: 7, template_id: 3, status: 'sent' },
    { profile_id: 2, agent_id: 7, template_id: 3, status: 'failed' },   // failed: still to send
    { profile_id: 3, agent_id: 8, template_id: 3, status: 'sent' },
  ])
  db.on('query', () => { queries++ })
  const app = express(); app.use(express.json()); app.locals.db = db; app.use('/api', router)
  await new Promise(ok => { srv = app.listen(0, '127.0.0.1', ok) }); base = `http://127.0.0.1:${srv.address().port}/api`
})
after(async () => { srv?.close(); await db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })
const get = async (p) => { const r = await fetch(base + p); return { s: r.status, d: await r.json() } }

test('each active agent with the ready girls it was not sent yet', async () => {
  const r = await get('/whatsapp/agent-profiles')
  assert.equal(r.s, 200, JSON.stringify(r.d))
  assert.deepEqual(r.d.map(a => a.name), ['Al-Riyadh Office', 'Jeddah Office'], 'active agents only, by name')
  const [riyadh, jeddah] = r.d
  assert.equal(riyadh.number, '966500000001')
  assert.equal(jeddah.office, 'Jeddah 12')
  assert.deepEqual(riyadh.profiles.map(p => p.id).sort(), [2, 3], 'Amina went to Riyadh; Bethel\'s send failed so she is still there')
  assert.deepEqual(jeddah.profiles.map(p => p.id).sort(), [1, 2])
  assert.deepEqual(Object.keys(riyadh.profiles[0]).sort(), ['full_name', 'id', 'passport_number'], 'names only, no photos')
})

test('fast: the number of queries does not grow with the agents', async () => {
  queries = 0; await get('/whatsapp/agent-profiles'); const two = queries
  await db('whatsapp_agents').insert(Array.from({ length: 20 }, (_, i) => ({ name: `Extra ${i}`, chat_id: `9665${i}@c.us`, active: 1 })))
  queries = 0; const r = await get('/whatsapp/agent-profiles')
  assert.equal(r.d.length, 22)
  assert.equal(queries, two, `${two} queries for 2 agents, ${queries} for 22`)
  await db('whatsapp_agents').where('name', 'like', 'Extra %').del()
})

test('switched off: ADAL_WA_AGENT_PROFILES=0 or the whole page off → 404', async () => {
  for (const [k, v] of [['ADAL_WA_AGENT_PROFILES', '0'], ['ADAL_WA_PAGE', '0']]) {
    process.env[k] = v
    try { assert.equal((await get('/whatsapp/agent-profiles')).s, 404, k) } finally { delete process.env[k] }
  }
})
