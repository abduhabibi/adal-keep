// The owner, 2026-12-01: "ask me to create the CV first, instead of jumping to Musaned".
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knex from 'knex'
import { pushFirstStage } from '../src/services/firstStage.js'
import { openQuestions, answer } from '../src/services/askCvFirst.js'

async function office() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('settings', t => { t.string('key'); t.string('value') })
  await db.schema.createTable('profiles', t => { for (const c of ['full_name', 'religion', 'marital_status', 'musaned_stage', 'chosen_at', 'photo_path', 'passport_number', 'phone_number', 'date_of_birth', 'nationality', 'gender', 'contract_number', 'visa_number', 'created_at']) t.string(c); t.increments('id'); t.integer('broker_id'); t.integer('employer_id') })
  await db.schema.createTable('profile_fields', t => { t.increments('id'); t.integer('profile_id'); t.string('name') })
  await db.schema.createTable('files', t => { t.increments('id'); t.integer('profile_field_id'); t.string('path'); t.string('original_name'); t.string('mimetype'); t.integer('size') })
  await db.schema.createTable('generated_cvs', t => { t.increments('id'); t.integer('profile_id') })
  await db.schema.createTable('cv_templates', t => { t.increments('id'); t.integer('is_active') })
  await db.schema.createTable('musaned_accounts', t => { t.increments('id'); t.string('username'); t.string('password'); t.string('name'); t.integer('is_default') })
  await db.schema.createTable('automation_queue', t => { t.increments('id'); t.integer('profile_id'); t.string('workflow_id'); t.integer('account_id'); t.string('status'); t.integer('current_step'); t.text('context'); t.text('log'); t.string('pause_reason'); t.string('created_at'); t.string('updated_at') })
  await db.schema.createTable('tasks', t => { t.increments('id'); t.string('type'); t.string('title'); t.text('description'); t.string('status'); t.integer('profile_id'); t.integer('assigned_to'); t.boolean('is_ai_created'); t.text('payload'); t.string('created_at') })
  await db('cv_templates').insert({ is_active: 1 })
  await db('musaned_accounts').insert({ username: 'u', password: 'p', name: 'Office', is_default: 1 })
  const [id] = await db('profiles').insert({ full_name: 'Amina Test', broker_id: 1, religion: 'Muslim', marital_status: 'Single', passport_number: 'EP1234567', phone_number: '912345678', date_of_birth: '1998-01-01', nationality: 'Ethiopian', gender: 'F', created_at: new Date().toISOString() })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'askcv-'))
  for (const name of ['Photo', 'Full Body Photo']) {
    const f = path.join(dir, `${name.replace(/ /g, '')}.jpg`); fs.writeFileSync(f, Buffer.alloc(60000, 1))
    const [pf] = await db('profile_fields').insert({ profile_id: id, name })
    await db('files').insert({ profile_field_id: pf, path: f, original_name: path.basename(f), mimetype: 'image/jpeg' })
  }
  return { db, id }
}
const quiet = { log: () => {} }
// The phones' live channel / push (loaded by a question) keep timers: the file ends when its tests have.
test.after(() => { setTimeout(() => process.exit(process.exitCode || 0), 300) })

test('a ready girl: asked "Create her CV now?" — nothing made, nothing queued; asked once', async () => {
  const { db, id } = await office()
  const r = await pushFirstStage(db, quiet)
  assert.equal(r.cvs, 0); assert.equal(r.musaned, 0); assert.equal(r.asked, 1)
  const qs = await openQuestions(db)
  assert.equal(qs.length, 1); assert.equal(qs[0].kind, 'cv'); assert.equal(qs[0].profile_id, id)
  assert.match(qs[0].title, /Create her CV now\? — Amina Test/)
  assert.equal((await pushFirstStage(db, quiet)).asked, 0)   // not asked twice
  assert.equal(await db('automation_queue').count('* as n').first().then(x => Number(x.n)), 0)
  await db.destroy()
})

test('Yes → her CV; then "Send her to Musaned now?" (not queued by itself); Yes → queued once', async () => {
  const { db, id } = await office()
  await pushFirstStage(db, quiet)
  const [q] = await openQuestions(db)
  const r = await answer(db, q.id, true, { make: async (d, p) => { await d('generated_cvs').insert({ profile_id: p.id }); return { original_name: 'cv.pdf', file_id: 9 } } })
  assert.equal(r.done, true); assert.match(r.text, /CV is made/)
  const again = await pushFirstStage(db, quiet)
  assert.equal(again.musaned, 0); assert.equal(again.asked, 1)
  assert.equal(await db('automation_queue').count('* as n').first().then(x => Number(x.n)), 0)
  const [m] = await openQuestions(db)
  assert.equal(m.kind, 'musaned'); assert.match(m.title, /Send her to Musaned now\?/)
  const said = await answer(db, m.id, true, { queue: async (d, p) => { await d('automation_queue').insert({ profile_id: p.id, workflow_id: 'musaned_add_candidate', status: 'pending' }); return true } })
  assert.equal(said.done, true)
  assert.equal((await openQuestions(db)).length, 0)
  assert.equal((await answer(db, m.id, true)).done, false)   // a second answer (another window) does nothing
  assert.equal(await db('automation_queue').where({ profile_id: id }).count('* as n').first().then(x => Number(x.n)), 1)
  await db.destroy()
})

test('Not now: nothing is made, the question goes, it is not asked again by itself', async () => {
  const { db } = await office()
  await pushFirstStage(db, quiet)
  const [q] = await openQuestions(db)
  assert.equal((await answer(db, q.id, false)).done, false)
  assert.equal((await openQuestions(db)).length, 0)
  assert.equal((await pushFirstStage(db, quiet)).asked, 0)
  assert.equal(await db('generated_cvs').count('* as n').first().then(x => Number(x.n)), 0)
  await db.destroy()
})

test('ADAL_ASK_CV_FIRST=0: Musaned is queued by itself after the CV, as before', async () => {
  process.env.ADAL_ASK_CV_FIRST = '0'
  try {
    const { db } = await office()
    await db('generated_cvs').insert({ profile_id: 1 })   // her CV made already
    const r = await pushFirstStage(db, quiet)
    assert.equal(r.musaned, 1); assert.equal(r.asked, 0)
    assert.equal((await openQuestions(db)).length, 0)
    await db.destroy()
  } finally { delete process.env.ADAL_ASK_CV_FIRST }
})
