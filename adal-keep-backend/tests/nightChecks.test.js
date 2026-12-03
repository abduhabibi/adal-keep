// The read-only checks at night (nightChecks.js): once a night in the window set, the whole "Update all statuses";
// "night only" holds the 5-minute reads by day; settings saved and checked.
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
const N = await import('../src/services/nightChecks.js')

const mkdb = async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.schema.createTable('settings', t => { t.string('key').primary(); t.text('value'); t.string('created_at'); t.string('updated_at') })
  return db
}
const at = (day, hhmm) => new Date(`2026-12-${day}T${hhmm}:00`)   // local time

test('the window, also across midnight; the night a time belongs to', () => {
  assert.equal(N.inWindow(at('03', '01:30'), '01:00', '05:00'), true)
  assert.equal(N.inWindow(at('03', '12:00'), '01:00', '05:00'), false)
  assert.equal(N.inWindow(at('03', '23:30'), '22:00', '04:00'), true)
  assert.equal(N.inWindow(at('04', '03:59'), '22:00', '04:00'), true)
  assert.equal(N.inWindow(at('04', '04:00'), '22:00', '04:00'), false)
  assert.equal(N.nightOf(at('04', '02:00'), '22:00'), '2026-12-03', 'after midnight: the evening before')
  assert.equal(N.nightOf(at('03', '23:00'), '22:00'), '2026-12-03')
})

test('once a night in the window; by day nothing; off: nothing', async (t) => {
  const db = await mkdb(); t.after(() => db.destroy())
  let runs = 0
  const sweep = async () => { runs++; return { done: true } }
  assert.equal(await N.nightTick(db, { now: at('03', '12:00'), sweep }), 'not now')
  assert.equal(await N.nightTick(db, { now: at('03', '01:05'), sweep }), 'ran')
  assert.equal(await N.nightTick(db, { now: at('03', '02:30'), sweep }), 'done tonight')
  assert.equal(await N.nightTick(db, { now: at('04', '01:01'), sweep }), 'ran', 'the next night again')
  assert.equal(runs, 2)
  await N.saveNight(db, { on: false })
  assert.equal(await N.nightTick(db, { now: at('05', '01:30'), sweep }), 'not now')
  process.env.ADAL_NIGHT_CHECKS = '0'
  assert.equal(await N.nightTick(db, { now: at('06', '01:30'), sweep }), 'off')
  delete process.env.ADAL_NIGHT_CHECKS
})

test('"night only": the 5-minute reads held by day, free at night; settings checked', async (t) => {
  const db = await mkdb(); t.after(() => db.destroy())
  assert.equal(await N.nightBlocks(db, at('03', '12:00')), false, 'off by default: as before')
  const s = await N.saveNight(db, { only: true, from: '22:00', to: '06:00', at: 'x' })
  assert.deepEqual(s, { on: true, from: '22:00', to: '06:00', only: true })
  assert.equal(await N.nightBlocks(db, at('03', '12:00')), true)
  assert.equal(await N.nightBlocks(db, at('03', '23:00')), false)
  assert.equal((await N.saveNight(db, { from: '25:99' })).from, '22:00', 'a wrong time is not kept')
})
