/**
 * passportFirst.test.js — 2026-12-03, Yusra's PC, run #1796296523829002 (SHEMETE SUNKE EZEBO): Musaned's pre-check left
 * empty for a person (no passport picture) looked stuck, and an update ended the run waiting there.
 *  - no passport picture: the run does not start (no tab), failed with "No passport picture: Add her passport picture
 *    in Adal Keep first, then press Musaned again.", a notice too;
 *  - the pre-check left to a person shows a big plain banner in the tab;
 *  - an update waits for Adal Robots' runs (working or waiting for a person) however long.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-passport-'))
Object.assign(process.env, { ADAL_ROBOTS_DATA: DATA })
const W = await import('../src/services/worker.js')

async function mkdb() {
  const { default: knex } = await import('knex')
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('automation_queue', t => { t.bigIncrements('id'); t.integer('profile_id'); t.string('workflow_id'); t.string('status'); t.string('pause_reason'); t.text('context'); t.text('log'); t.string('started_at'); t.string('finished_at'); t.string('updated_at') })
  await db.schema.createTable('profiles', t => { t.integer('id'); t.string('full_name') })
  await db.schema.createTable('profile_fields', t => { t.increments('id'); t.integer('profile_id'); t.string('name') })
  await db.schema.createTable('files', t => { t.increments('id'); t.integer('profile_field_id'); t.string('path'); t.string('mimetype') })
  await db.schema.createTable('tasks', t => { t.increments('id'); t.string('type'); t.string('title'); t.text('description'); t.string('status'); t.integer('profile_id'); t.integer('assigned_to'); t.boolean('is_ai_created'); t.string('created_at'); t.text('payload') })
  await db('profiles').insert({ id: 7, full_name: 'SHEMETE SUNKE EZEBO' })
  return db
}

test('no passport picture: Musaned Add candidate does not start — failed, said plainly, no tab', async (t) => {
  const db = await mkdb(); t.after(() => db.destroy())
  await db('automation_queue').insert({ id: 1, profile_id: 7, workflow_id: 'musaned_add_candidate', status: 'running', log: '[]' })
  const job = await db('automation_queue').first()
  assert.equal(await W.noPassportFirst(db, job), true)
  const row = await db('automation_queue').first()
  assert.equal(row.status, 'failed')
  assert.equal(row.pause_reason, 'No passport picture: Add her passport picture in Adal Keep first, then press Musaned again.')
  assert.match(JSON.parse(row.log).at(-1).msg, /No passport picture/)
  assert.match((await db('tasks').first()).title, /SHEMETE SUNKE EZEBO: Add her passport picture in Adal Keep first/)
  // On record but not on this PC yet: said so.
  await db('automation_queue').insert({ id: 2, profile_id: 7, workflow_id: 'musaned_add_candidate', status: 'running', log: '[]' })
  const [fid] = await db('profile_fields').insert({ profile_id: 7, name: 'Passport' })
  await db('files').insert({ profile_field_id: fid, path: 'uploads/not-here.jpg', mimetype: 'image/jpeg' })
  assert.equal(await W.noPassportFirst(db, await db('automation_queue').where('id', 2).first()), true)
  assert.match((await db('automation_queue').where('id', 2).first()).pause_reason, /not on .+ yet \(still copying\)/)
  // Her picture on this PC: it starts.
  const pic = path.join(DATA, 'passport.jpg'); fs.writeFileSync(pic, 'x')
  await db('files').insert({ profile_field_id: fid, path: pic, mimetype: 'image/jpeg' })
  await db('automation_queue').insert({ id: 3, profile_id: 7, workflow_id: 'musaned_add_candidate', status: 'running', log: '[]' })
  assert.equal(await W.noPassportFirst(db, await db('automation_queue').where('id', 3).first()), false)
  assert.equal((await db('automation_queue').where('id', 3).first()).status, 'running')
  // Other robots, and off: never.
  assert.equal(await W.noPassportFirst(db, { id: 9, profile_id: 8, workflow_id: 'wafid_book' }), false)
  process.env.ADAL_PASSPORT_FIRST = '0'
  try { assert.equal(await W.noPassportFirst(db, { id: 9, profile_id: 8, workflow_id: 'musaned_add_candidate' }), false) } finally { delete process.env.ADAL_PASSPORT_FIRST }
})

test('the pre-check left to a person: a big plain banner in the tab', async () => {
  const M = await import('../src/services/musanedWorkflow.js')
  let shown = null
  await M.showPrecheckBanner({ evaluate: async (fn, text) => { shown = text } })
  assert.equal(shown, 'Upload her passport picture here, then press CONTINUE — the robot goes on by itself')
})

test('an update waits for a run of Adal Robots (working or waiting for a person) however long', async () => {
  const U = await import('../src/routes/systemUpdate.js')
  const t0 = Date.now()
  assert.equal(U.holdForRuns('robots', t0 - 60 * 60e3, t0).wait, true, 'an hour on: still waits')
  assert.equal(U.holdForRuns(true, t0 - 60 * 60e3, t0).wait, false, 'other work: 10 minutes at most, as before')
  process.env.ADAL_UPDATE_WAITS_ROBOTS = '0'
  try { assert.equal(U.holdForRuns('robots', t0 - 60 * 60e3, t0).wait, false) } finally { delete process.env.ADAL_UPDATE_WAITS_ROBOTS }
})
