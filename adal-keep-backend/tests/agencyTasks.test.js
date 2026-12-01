// The owner, 2026-12-01: no task when there is nothing to do (the agency manager's "1 task(s)").
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
import { nothingToDo, agencyTaskNeeded, cvCounts } from '../src/services/agencyTasks.js'

test('a CV task only for a girl with a photo and no CV; a message task only with a message', () => {
  const girl = { id: 1, full_name: 'A', files_present: ['Passport', 'Photo'], cv_count: 0 }
  assert.equal(nothingToDo({ next_action: 'make_cv' }, girl), '')
  assert.match(nothingToDo({ next_action: 'make_cv' }, { ...girl, cv_count: 2 }), /has a CV/)
  assert.match(nothingToDo({ next_action: 'make_cv' }, { ...girl, files_present: ['Passport'] }), /no photo/)
  assert.match(nothingToDo({ next_action: 'send_message' }, girl), /no message/)
  assert.equal(nothingToDo({ next_action: 'send_message', message: 'Bring your slip' }, girl), '')
  assert.match(nothingToDo({ next_action: 'make_cv' }, null), /not there/)
  const said = []
  assert.equal(agencyTaskNeeded({ next_action: 'make_cv', profileId: 1 }, { ...girl, cv_count: 1 }, m => said.push(m)), false)
  assert.match(said[0], /no make_cv task for A: she has a CV already/)
  process.env.ADAL_AGENCY_REAL_TASKS = '0'
  assert.equal(agencyTaskNeeded({ next_action: 'make_cv', profileId: 1 }, { ...girl, cv_count: 1 }), true)
  delete process.env.ADAL_AGENCY_REAL_TASKS
})

test('her CVs are counted: generated ones and a CV file', async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('generated_cvs', t => { t.increments('id'); t.integer('profile_id') })
  await db.schema.createTable('profile_fields', t => { t.increments('id'); t.integer('profile_id'); t.string('name') })
  await db.schema.createTable('files', t => { t.increments('id'); t.integer('profile_field_id') })
  await db('generated_cvs').insert([{ profile_id: 1 }, { profile_id: 1 }])
  const [pf] = await db('profile_fields').insert({ profile_id: 2, name: 'CV' })
  await db('files').insert({ profile_field_id: pf })
  assert.deepEqual(await cvCounts(db, [1, 2, 3]), { 1: 2, 2: 1 })
  await db.destroy()
})
