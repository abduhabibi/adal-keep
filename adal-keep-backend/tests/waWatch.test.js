// WhatsApp problems a person is told about: down for 3 minutes (one task, closed when it is back), a bulk send cut by a restart. Off: ADAL_WA_DROP_NOTICE=0.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knex from 'knex'
import { noteState, saveBulk, interruptedBulk, _resetForTests } from '../src/services/waWatch.js'

const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wawatch-'))
await db.schema.createTable('tasks', t => { t.increments('id'); t.string('type'); t.string('title'); t.text('description'); t.string('status'); t.integer('profile_id'); t.integer('assigned_to'); t.boolean('is_ai_created'); t.string('created_at') })
await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name') })
after(async () => { await db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })
const open = () => db('tasks').where('status', 'pending')

test('down 3 minutes: one task, not two; connected again: it is closed', async () => {
  _resetForTests()
  const t0 = 1_000_000
  assert.equal(await noteState(db, 'owner', 'off', { now: t0 }), 'wait')
  assert.equal(await noteState(db, 'owner', 'off', { now: t0 + 120e3 }), 'wait')
  assert.equal(await noteState(db, 'owner', 'qr', { now: t0 + 200e3, error: 'the phone logged it out' }), 'noticed')
  assert.equal(await noteState(db, 'owner', 'off', { now: t0 + 260e3 }), 'told')
  assert.equal((await open()).length, 1); assert.match((await open())[0].title, /WhatsApp owner is not connected/)
  assert.equal(await noteState(db, 'owner', 'ready', { now: t0 + 300e3 }), 'up')
  assert.equal((await open()).length, 0)
})
test('a short drop (a few seconds, the page restarting) makes no task', async () => {
  _resetForTests()
  assert.equal(await noteState(db, 'a', 'starting', { now: 5e6 }), 'wait'); assert.equal(await noteState(db, 'a', 'ready', { now: 5e6 + 30e3 }), 'up')
  assert.equal((await open()).length, 0)
})
test('a bulk cut by a restart: told once with the names, nothing sent, the file removed', async () => {
  await db('profiles').insert([{ full_name: 'ALEM ONE' }, { full_name: 'BETE TWO' }, { full_name: 'CHALTU THREE' }])
  const f = path.join(dir, 'bulk-owner.json')
  saveBulk(f, { key: 'owner', remaining: [2, 3] })
  const title = await interruptedBulk(db, f)
  assert.match(title, /2 CVs not sent/)
  const t = (await open())[0]; assert.match(t.description, /BETE TWO, CHALTU THREE/)
  assert.equal(fs.existsSync(f), false)
  assert.equal(await interruptedBulk(db, f), null)   // nothing left: nothing told twice
  saveBulk(f, { key: 'owner', remaining: [] }); assert.equal(await interruptedBulk(db, f), null)   // finished: no notice
})
test('ADAL_WA_DROP_NOTICE=0: no task, no file read', async () => {
  process.env.ADAL_WA_DROP_NOTICE = '0'
  try { assert.equal(await noteState(db, 'z', 'off', { now: 9e9 }), null); const f = path.join(dir, 'b2.json'); saveBulk(f, { remaining: [1] }); assert.equal(await interruptedBulk(db, f), null); assert.ok(fs.existsSync(f)) }
  finally { delete process.env.ADAL_WA_DROP_NOTICE }
})
