// SMS to the girls, in Amharic, when her status changes: off by default, per-girl opt-out, once per stage, only Ethiopian mobiles, the phone takes and answers, a log.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
import * as G from '../src/services/girlSms.js'
const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
await db.schema.createTable('settings', t => { t.increments('id'); t.string('key'); t.text('value'); t.string('created_at'); t.string('updated_at') })
after(() => db.destroy())
const girl = { id: 5, full_name: 'ALEM BEKELE TESFAYE', first_name: 'ALEM', phone_number: '0911 22 33 44' }

test('off by default: nothing is queued', async () => {
  assert.equal((await G.settings(db)).enabled, false)
  assert.equal((await G.onStage(db, girl, 'VISA ISSUED')).skipped, 'off'); assert.equal(await G.next(db), null)
})
test('on: the Amharic text with her name, queued once per stage; the phone takes it and answers; the log says what happened', async () => {
  await G.setEnabled(db, true)
  const e = await G.onStage(db, girl, 'visa issued')
  assert.equal(e.status, 'queued'); assert.equal(e.to, '+251911223344'); assert.match(e.text, /^ሰላም ALEM፣ ቪዛዎ ወጥቷል/)
  assert.equal((await G.onStage(db, girl, 'VISA ISSUED')).skipped, 'already queued or sent for this stage')
  assert.equal((await G.onStage(db, girl, 'CANCELED')).skipped, 'no text for this stage')
  const m = await G.next(db); assert.equal(m.to, '+251911223344'); assert.match(m.text, /ቪዛዎ/)
  assert.equal(await G.next(db), null, 'taken: not handed out twice')
  assert.deepEqual(await G.result(db, m.id, { ok: true }), { id: m.id, status: 'sent' })
  const l = await G.log(db); assert.equal(l[0].status, 'sent'); assert.equal(l[0].stage, 'VISA ISSUED')
})
test('a failed one is logged with the reason and not retried by itself; a phone that never answers: back once, then failed', async () => {
  const g2 = { id: 6, full_name: 'BETE ONE', phone_number: '+251922000111' }
  await G.onStage(db, g2, 'EPRO APPROVAL', { now: 1_000_000 })
  const m = await G.next(db, { now: 1_000_000 }); await G.result(db, m.id, { ok: false, error: 'no signal' })
  assert.equal((await G.log(db))[0].error, 'no signal'); assert.equal(await G.next(db), null)
  const g3 = { id: 7, full_name: 'CHALTU TWO', phone_number: '0933000222' }
  await G.onStage(db, g3, 'EPRO APPROVED', { now: 2_000_000 })
  const a = await G.next(db, { now: 2_000_000 }); assert.ok(a)
  const again = await G.next(db, { now: 2_000_000 + 11 * 60e3 }); assert.equal(again.id, a.id, 'after 10 minutes it goes back once')
  assert.equal(await G.next(db, { now: 2_000_000 + 30 * 60e3 }), null, 'then it is failed, not retried again')
  assert.equal((await G.log(db)).find(x => x.id === a.id).status, 'failed')
})
test('per-girl opt-out and numbers that are not a mobile are skipped, with the reason in the log; opting out later stops a queued one', async () => {
  const g = { id: 8, full_name: 'DINA THREE', phone_number: '0944555666' }
  await G.setOptOut(db, 8, true)
  assert.equal((await G.onStage(db, g, 'ARRIVED KSA')).error, 'opted out')
  assert.equal((await G.onStage(db, { id: 9, full_name: 'X', phone_number: '011 1 22 33 44' }, 'ARRIVED KSA')).error, 'no Ethiopian mobile number')
  const h = { id: 10, full_name: 'ESTIFANOS FOUR', phone_number: '0955666777' }
  await G.onStage(db, h, 'SENT TO SAUDI EMBASSY'); await G.setOptOut(db, 10, true)
  assert.equal(await G.next(db), null); assert.equal((await G.log(db)).find(x => x.profile_id === 10).error, 'opted out')
  assert.equal((await G.optedOut(db, 8)), true)
})
test('hard off', async () => { process.env.ADAL_GIRL_SMS = '0'; try { assert.equal((await G.settings(db)).enabled, false); assert.equal((await G.onStage(db, girl, 'ARRIVED KSA')).skipped, 'off') } finally { delete process.env.ADAL_GIRL_SMS } })
