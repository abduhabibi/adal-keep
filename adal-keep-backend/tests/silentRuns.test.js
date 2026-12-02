// A run "running" whose PC lost it (died, switched off) is ended within minutes, not "working" until that PC starts
// again (worker.endSilentRuns): no word for 30 minutes and not this PC's own working run. Real queue table.
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'

const W = await import('../src/services/worker.js')

test('silent 30 minutes → ended "stopped — PC went away"; a fresh one, a logging one or this PC\'s own: left', async (t) => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  t.after(() => db.destroy())
  await db.schema.createTable('automation_queue', x => { x.bigInteger('id').primary(); x.string('status'); x.string('pause_reason'); x.text('log'); x.string('started_at'); x.string('finished_at'); x.string('updated_at') })
  const now = Date.now(), ago = (m) => new Date(now - m * 60e3).toISOString()
  await db('automation_queue').insert([
    { id: 1, status: 'running', log: '[]', started_at: ago(50), updated_at: ago(50) },                                   // lost
    { id: 2, status: 'running', log: '[]', started_at: ago(5), updated_at: ago(5) },                                     // working
    { id: 3, status: 'running', log: JSON.stringify([{ ts: now - 2 * 60e3, msg: 'step' }]), started_at: ago(50), updated_at: ago(50) },   // still logging
    { id: 4, status: 'running', log: '[]', started_at: ago(50), updated_at: ago(50) },                                   // this PC's own
    { id: 5, status: 'paused', log: '[]', started_at: ago(90), updated_at: ago(90) },                                    // waits for a person
  ])
  assert.equal(await W.endSilentRuns(db, { now, mine: new Set([4]) }), 1)
  const st = Object.fromEntries((await db('automation_queue')).map(r => [r.id, r.status]))
  assert.deepEqual(st, { 1: 'failed', 2: 'running', 3: 'running', 4: 'running', 5: 'paused' })
  const r1 = await db('automation_queue').where('id', 1).first()
  assert.equal(r1.pause_reason, W.GONE_NOTE); assert.match(JSON.parse(r1.log).at(-1).msg, /no word from it for 50 minutes\) — look whether it is saved/)
  process.env.ADAL_ORPHAN_SWEEP = '0'
  await db('automation_queue').where('id', 2).update({ updated_at: ago(60), started_at: ago(60) })
  assert.equal(await W.endSilentRuns(db, { now, mine: new Set() }), 0)
  delete process.env.ADAL_ORPHAN_SWEEP
})
