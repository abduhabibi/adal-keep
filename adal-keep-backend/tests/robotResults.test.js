// The robots' results (robotResults.js): per site and day, done/failed, the rate, the average time, top reasons in
// plain words; the self-test and other runs left out; read only.
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
const R = await import('../src/services/robotResults.js')

test('per site: counts, rate, average time, days, top reasons', async (t) => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  t.after(() => db.destroy())
  await db.schema.createTable('automation_queue', x => { x.increments('id'); x.string('workflow_id'); x.string('status'); x.string('pause_reason'); x.string('started_at'); x.string('finished_at'); x.string('updated_at') })
  const now = Date.parse('2026-12-03T12:00:00Z'), iso = (h) => new Date(now - h * 3600e3).toISOString()
  const run = (wf, status, h, secs, why = null) => ({ workflow_id: wf, status, pause_reason: why, started_at: new Date(now - h * 3600e3 - secs * 1000).toISOString(), finished_at: iso(h), updated_at: iso(h) })
  await db('automation_queue').insert([
    run('musaned_add_candidate', 'done', 1, 60), run('musaned_check_chosen', 'done', 2, 120),
    run('musaned_add_candidate', 'failed', 3, 30, 'Protocol error: Target closed'), run('musaned_add_candidate', 'failed', 26, 30, 'Navigation timeout of 60000 ms exceeded'),
    run('musaned_add_candidate', 'failed', 27, 30, 'Session closed. Most likely the page has been closed.'),
    run('wafid_check', 'done', 1, 40), run('robot_selftest', 'done', 1, 60), run('lmis_contract', 'running', 1, 10),
    run('wafid_check', 'done', 24 * 20, 40),   // older than 14 days
  ])
  const r = await R.robotResults(db, { now })
  const m = r.sites.find(s => s.site === 'Musaned'), w = r.sites.find(s => s.site === 'Wafid')
  assert.deepEqual([m.done, m.failed, m.rate, m.avg_s], [2, 3, 40, 90])
  assert.deepEqual(m.reasons, [{ reason: 'its tab was closed while it worked', n: 2 }, { reason: 'the site did not answer in time', n: 1 }])
  assert.deepEqual(m.days.map(d => [d.day, d.done, d.failed]), [['2026-12-03', 2, 1], ['2026-12-02', 0, 2]])
  assert.deepEqual([w.done, w.failed, w.rate], [1, 0, 100], 'the old one and the self-test left out')
  assert.equal(r.sites.some(s => s.site === 'LMIS'), false, 'a running run is not counted yet')
})
