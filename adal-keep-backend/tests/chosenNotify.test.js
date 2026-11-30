// A girl chosen or moved on is told at once: ONE notice per change (a task row = the 🔔 list), the windows' feed gives it once to each window,
// and the paired phones get a live message and a push with her name and the stage. Mocks for the phone channels; a real in-memory database.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
import { announceChosen, chosenFeed, chosenNotifyOn } from '../src/services/chosenNotify.js'

const opened = []
after(() => Promise.all(opened.map(d => d.destroy())))
async function mkdb() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  opened.push(db)
  await db.schema.createTable('tasks', t => { t.increments('id'); t.string('type'); t.string('title'); t.text('description'); t.string('status'); t.integer('profile_id'); t.integer('assigned_to'); t.boolean('is_ai_created'); t.string('created_at') })
  return db
}
const phones = () => { const live = [], push = []; return { live, push, opts: { live: async (m) => { live.push(m) }, phone: async (d) => { push.push(d) } } } }
const tick = () => new Promise(r => setTimeout(r, 20))
const girl = { id: 7, full_name: 'TIGIST NIBRET ALIMAW' }

test('newly chosen: one notice with her name and stage, to the list, the live channel and the push', async () => {
  const db = await mkdb(), m = phones()
  const n = await announceChosen(db, girl, 'EPRO APPROVAL', { first: true, ...m.opts }); await tick()
  assert.equal(n.title, '🎉 TIGIST NIBRET ALIMAW: newly chosen · EPRO APPROVAL')
  assert.equal(m.live.length, 1); assert.equal(m.live[0].t, 'chosen'); assert.equal(m.live[0].profile_id, 7); assert.equal(m.live[0].stage, 'EPRO APPROVAL')
  assert.equal(m.push.length, 1); assert.deepEqual([m.push[0].type, m.push[0].name, m.push[0].stage], ['chosen', 'TIGIST NIBRET ALIMAW', 'EPRO APPROVAL'])
  const f = await chosenFeed(db, 0)
  assert.equal(f.items.length, 1); assert.equal(f.items[0].profile_id, 7); assert.equal(f.max, f.items[0].id)
})

test('the same change is never told twice; a new stage is a new notice; cancelled makes none', async () => {
  const db = await mkdb(), m = phones()
  assert.ok(await announceChosen(db, girl, 'EPRO APPROVAL', { first: true, ...m.opts }))
  assert.equal(await announceChosen(db, girl, 'EPRO APPROVAL', m.opts), null)       // the next hourly check reads the same stage
  assert.ok(await announceChosen(db, girl, 'VISA ISSUED', m.opts))                    // she moved on
  assert.equal(await announceChosen(db, girl, 'CANCELED', m.opts), null)
  await tick()
  assert.equal(m.push.length, 2); assert.equal((await chosenFeed(db, 0)).items.length, 2)
})

test('each window gets a notice once: asking after the last seen id gives only newer ones', async () => {
  const db = await mkdb(), m = phones()
  await announceChosen(db, girl, 'EPRO APPROVAL', { first: true, ...m.opts })
  const a = await chosenFeed(db, 0)
  assert.equal((await chosenFeed(db, a.max)).items.length, 0)
  await announceChosen(db, { id: 8, full_name: 'SAMRAWIT' }, 'VISA ISSUED', m.opts)
  const b = await chosenFeed(db, a.max)
  assert.equal(b.items.length, 1); assert.match(b.items[0].title, /SAMRAWIT/)
})

test('ADAL_CHOSEN_NOTIFY=0: nothing is made or sent', async () => {
  process.env.ADAL_CHOSEN_NOTIFY = '0'
  try {
    const db = await mkdb(), m = phones()
    assert.equal(chosenNotifyOn(), false)
    assert.equal(await announceChosen(db, girl, 'VISA ISSUED', { first: true, ...m.opts }), null); await tick()
    assert.equal(m.push.length + m.live.length, 0); assert.equal((await chosenFeed(db, 0)).items.length, 0)
  } finally { delete process.env.ADAL_CHOSEN_NOTIFY }
})
