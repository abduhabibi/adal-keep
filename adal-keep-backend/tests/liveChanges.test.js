// A change made inside the PC (a robot, the AI) is pushed online at once like a person's: the database's own writes are watched.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
import { changeOf, watchWrites } from '../src/services/liveChanges.js'

test('which statements are a change of which profile', () => {
  assert.deepEqual(changeOf('update `profiles` set `musaned_stage` = ? where `id` = ?', ['VISA ISSUED', 7]), { profile: 7 })
  assert.deepEqual(changeOf('update `profile_fields` set `x` = ? where `profile_id` = ?', ['a', 9]), { profile: 9 })
  assert.deepEqual(changeOf('insert into `files` (`profile_field_id`) values (?)', [3]), { any: true })
  assert.equal(changeOf('update `profiles` set `last_opened` = ? where `id` = ?', ['t', 7]), null)
  assert.equal(changeOf('select * from `profiles`', []), null)
  assert.equal(changeOf('update `automation_queue` set `status` = ? where `id` = ?', ['x', 1]), null)
})

const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
after(() => db.destroy())
test('a robot-style write is pushed for that profile; a list-level write pushes the lists; off pushes nothing', async () => {
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('musaned_stage'); t.string('last_opened') })
  await db.schema.createTable('files', t => { t.increments('id'); t.integer('profile_field_id') })
  const pushed = [], lists = []
  const stop = watchWrites(db, { push: (d, p) => pushed.push(p), pushKeys: (d, k) => lists.push(k.join(',')) })
  const [id] = await db('profiles').insert({ musaned_stage: 'EPRO APPROVAL' })
  await new Promise(r => setTimeout(r, 30))
  assert.deepEqual(lists, ['/profiles,/dashboard'])
  await db('profiles').where('id', id).update({ musaned_stage: 'VISA ISSUED' })
  await db('profiles').where('id', id).update({ last_opened: 'now' })
  await db('profiles').select()
  await new Promise(r => setTimeout(r, 30))
  assert.deepEqual(pushed, [`/profiles/${id}`], 'her stage change; opening her is not a change')
  stop()
  await db('profiles').where('id', id).update({ musaned_stage: 'ARRIVED KSA' })
  await new Promise(r => setTimeout(r, 30))
  assert.equal(pushed.length, 1)
  process.env.ADAL_LIVE_CHANGES = '0'
  try { const off = watchWrites(db, { push: () => pushed.push('x'), pushKeys: () => {} }); await db('profiles').where('id', id).update({ musaned_stage: 'X' }); await new Promise(r => setTimeout(r, 30)); assert.equal(pushed.length, 1); off() } finally { delete process.env.ADAL_LIVE_CHANGES }
})
