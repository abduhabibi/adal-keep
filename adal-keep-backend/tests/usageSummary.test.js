/**
 * usageSummary.test.js — the control room's numbers an agency PC sends with its usage (counts only): robot runs that
 * ended done / failed per day, and the employees who did something per day (distinct, from the audit log); an old
 * database without an audit log still sends its runs; ADAL_USAGE_SUMMARY=0 sends the report as before.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
const { usageReport } = await import('../src/services/featureUse.js')

const today = new Date().toLocaleDateString('en-CA')
async function db(withAudit = true) {
  const d = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await d.raw('create table automation_queue (id integer primary key, profile_id int, workflow_id text, status text, finished_at text, created_at text, updated_at text)')
  const now = new Date().toISOString()
  await d('automation_queue').insert([
    { profile_id: 1, workflow_id: 'lmis', status: 'done', finished_at: now, created_at: now },
    { profile_id: 2, workflow_id: 'lmis', status: 'completed', finished_at: now, created_at: now },
    { profile_id: 3, workflow_id: 'musaned_add_candidate', status: 'failed', finished_at: now, created_at: now },
    { profile_id: 4, workflow_id: 'lmis', status: 'pending', created_at: now },
  ])
  if (withAudit) {
    await d.raw('create table audit_log (id integer primary key, at text, who text, user_id int)')
    await d('audit_log').insert([{ at: now, who: 'A', user_id: 1 }, { at: now, who: 'A', user_id: 1 }, { at: now, who: 'B', user_id: 2 }, { at: now, who: 'this PC', user_id: null }])
  }
  return d
}

test('runs done / failed and active employees per day; no names', async () => {
  const d = await db()
  try {
    const r = await usageReport(d)
    assert.deepEqual(r.summary.runs[today], { done: 2, failed: 1 })
    assert.equal(r.summary.active[today], 2)
    assert.ok(!JSON.stringify(r.summary).includes('"A"'))
    assert.ok(Array.isArray(r.features))
  } finally { await d.destroy() }
})

test('no audit log: runs still counted', async () => {
  const d = await db(false)
  try { const r = await usageReport(d); assert.deepEqual(r.summary.runs[today], { done: 2, failed: 1 }); assert.deepEqual(r.summary.active, {}) } finally { await d.destroy() }
})

test('ADAL_USAGE_SUMMARY=0: the report as before', async () => {
  const d = await db()
  process.env.ADAL_USAGE_SUMMARY = '0'
  try { assert.equal((await usageReport(d)).summary, undefined) } finally { delete process.env.ADAL_USAGE_SUMMARY; await d.destroy() }
})
