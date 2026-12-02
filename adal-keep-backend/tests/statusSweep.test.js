// "Update all statuses" (statusSweep.js): Musaned, then LMIS, then Wafid — one site at a time, never two; each girl's
// "last checked" kept; a site not read says why and marks nobody. The readers stand in (the real ones: their own tests).
import test from 'node:test'
import assert from 'node:assert/strict'
import knex from 'knex'

const W = await import('../src/services/statusSweep.js')

const mkdb = async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.schema.createTable('settings', t => { t.string('key').primary(); t.text('value'); t.string('created_at'); t.string('updated_at') })
  return db
}

test('one site after the other; each girl\'s last check kept; a site not signed in marks nobody', async (t) => {
  const db = await mkdb(); t.after(() => db.destroy())
  const saved = { ...W.readers }
  t.after(() => Object.assign(W.readers, saved))
  let going = 0, most = 0
  const order = []
  const reader = (site, r) => async () => { going++; most = Math.max(most, going); order.push(site); await new Promise(x => setTimeout(x, 30)); going--; return r }
  Object.assign(W.readers, {
    musaned: reader('musaned', { ok: true, ids: [1, 2, 3] }),
    lmis: reader('lmis', { ok: false, why: 'LMIS is not signed in (a person signs in)' }),
    wafid: reader('wafid', { ok: true, ids: [3], why: '1 checked' }),
  })
  const run = W.runSweep(db, { log: () => {} })
  assert.deepEqual(await W.runSweep(db), { busy: true, site: 'musaned' }, 'a second press: the one going')
  const r = await run
  assert.deepEqual(order, ['musaned', 'lmis', 'wafid']); assert.equal(most, 1, 'never two sites at once')
  assert.equal(r.sites.lmis.ok, false); assert.match(r.sites.lmis.why, /not signed in/)
  const kept = await W.readSweep(db)
  assert.deepEqual(Object.keys(kept.girls).sort(), ['1', '2', '3'])
  assert.ok(kept.girls[3] >= kept.girls[1], 'her latest check (Wafid, after Musaned)')
  assert.equal(W.sweep.running, false)
})

test('off: ADAL_STATUS_SWEEP=0 — nothing runs', async () => {
  process.env.ADAL_STATUS_SWEEP = '0'
  assert.deepEqual(await W.runSweep(null), { skipped: 'off' })
  delete process.env.ADAL_STATUS_SWEEP
})
