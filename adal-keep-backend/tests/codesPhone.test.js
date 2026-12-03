// One codes phone: while none is picked every phone's codes are taken (and the phones are remembered); once one is picked only its codes are taken.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
import { accepts, pick, clear, current, seenPhones } from '../src/services/codesPhone.js'
const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
await db.schema.createTable('settings', t => { t.increments('id'); t.string('key'); t.text('value'); t.string('created_at'); t.string('updated_at') })
after(() => db.destroy())

test('none picked: every phone is taken and remembered, the seen list is offered', async () => {
  assert.equal((await accepts(db, { device: 'A', name: 'Tecno' })).ok, true)
  assert.equal((await accepts(db, { device: 'B', name: 'Samsung' })).ok, true)
  assert.equal((await accepts(db, {})).ok, true)   // an older app: no id
  assert.deepEqual((await seenPhones(db)).map(p => p.device).sort(), ['A', 'B'])
})
test('one picked: its codes only; the others are ignored with the reason; an old app is ignored too', async () => {
  await pick(db, { device: 'A', name: 'Tecno' })
  assert.equal((await accepts(db, { device: 'A' })).ok, true)
  const no = await accepts(db, { device: 'B' }); assert.equal(no.ok, false); assert.match(no.why, /codes phone \(Tecno\)/)
  assert.equal((await accepts(db, {})).ok, false)
  assert.equal((await current(db)).device, 'A')
  await assert.rejects(pick(db, {}), /Which phone/)
})
test('any phone again; off: nothing is held back', async () => {
  await clear(db); assert.equal((await accepts(db, { device: 'B' })).ok, true); assert.equal(await current(db), null)
  await pick(db, { device: 'A' })
  process.env.ADAL_CODES_PHONE = '0'
  try { assert.equal((await accepts(db, { device: 'B' })).ok, true); await assert.rejects(pick(db, { device: 'C' }), /off/) } finally { delete process.env.ADAL_CODES_PHONE }
})
