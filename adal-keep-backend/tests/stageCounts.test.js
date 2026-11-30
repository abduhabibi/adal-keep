// The count on each Musaned stage tab: one grouped query; a girl who moves is counted on her new stage at the next read; ADAL_STAGE_COUNTS=0 is off.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'
const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 }, migrations: { directory: new URL('../src/migrations', import.meta.url).pathname } })
await db.migrate.latest()
after(() => db.destroy())
const { stageCounts, stageCountsOn } = await import('../src/routes/automations.js')
const add = (n, stage) => db('profiles').insert({ full_name: n, musaned_stage: stage, status: 'active', created_at: new Date().toISOString() })

test('counts per stage and a total, from one grouped read', async () => {
  for (const [n, s] of [['A', 'EPRO APPROVAL'], ['B', 'EPRO APPROVAL'], ['C', 'EPRO APPROVED'], ['D', 'FMOL APPROVAL'], ['E', 'SENT TO SAUDI EMBASSY'], ['F', 'VISA ISSUED'], ['G', 'CANCELED'], ['H', 'Available']]) await add(n, s)
  await db('profiles').insert({ full_name: 'NO STAGE', status: 'active', created_at: new Date().toISOString() })
  const r = await stageCounts(db)
  assert.deepEqual([r.counts.epro, r.counts.epro_approved, r.counts.fmol, r.counts.fmol_approved, r.counts.embassy, r.counts.visa_issued, r.counts.arrived], [2, 1, 1, 0, 1, 1, 0])
  assert.equal(r.total, 6, 'cancelled and a plain HR status are not on a stage')
})
test('a girl the check moves is counted on her new stage at the next read', async () => {
  await db('profiles').where('full_name', 'A').update({ musaned_stage: 'EPRO APPROVED' })
  const r = await stageCounts(db)
  assert.deepEqual([r.counts.epro, r.counts.epro_approved], [1, 2]); assert.equal(r.total, 6)
})
test('off switch', () => { process.env.ADAL_STAGE_COUNTS = '0'; try { assert.equal(stageCountsOn(), false) } finally { delete process.env.ADAL_STAGE_COUNTS } })
