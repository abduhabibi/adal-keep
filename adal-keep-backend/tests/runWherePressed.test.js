/**
 * runWherePressed.test.js — a run pressed at DESKTOP-RPFQ8LN while DESKTOP-1ACAO6S (the main PC) is on is done by
 * RPFQ8LN's own Adal Robots, in its own browser (the owner, 2026-12-01: "a run started on that PC works there"). The real
 * claim of the next run (worker.claimNextJob) on one queue, as each PC's robots see it:
 *  - DESKTOP-1ACAO6S leaves it (90 s) and still takes its other runs;
 *  - RPFQ8LN, the main PC on (pressed-only), takes exactly that one, never driven from afar (no on_device), never moved;
 *  - nobody took it in 90 s: DESKTOP-1ACAO6S takes it as before; off (ADAL_RUN_WHERE_PRESSED=0): as before at once.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'rwp-home-'))

async function queue(createdAgoMs = 0) {
  const { default: knex } = await import('knex')
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('automation_queue', t => {
    t.bigIncrements('id'); t.integer('profile_id'); t.string('workflow_id'); t.integer('account_id'); t.string('status').defaultTo('pending')
    t.string('pause_reason'); t.text('context'); t.text('log'); t.string('started_at'); t.string('updated_at'); t.string('created_at')
  })
  const at = new Date(Date.now() - createdAgoMs).toISOString()
  // (Rows made on the main PC: slot 001. RPFQ8LN is slot 3.)
  await db('automation_queue').insert({ id: 1796000000000001, profile_id: 746, workflow_id: 'musaned_add_candidate', pause_reason: 'Pressed on DESKTOP-RPFQ8LN', context: JSON.stringify({ on_device: 'rpfq', asked_at: 1 }), log: '[]', created_at: at, updated_at: at })
  await db('automation_queue').insert({ id: 1796000000001001, profile_id: 12, workflow_id: 'wafid_book', context: '{}', log: '[]', created_at: at, updated_at: at })
  return db
}
const W = () => import('../src/services/worker.js')
const as = (name, slot, pressedOnly) => async () => { process.env.ADAL_PC_NAME = name; const w = await W(); w._setOwnSlotForTest(slot); w.setPressedOnly(pressedOnly); return w }

test('pressed at RPFQ8LN, the main PC on: RPFQ8LN\'s own robots do it, DESKTOP-1ACAO6S leaves it', async () => {
  const db = await queue()
  let w = await as('DESKTOP-1ACAO6S', null, false)()
  const main = await w.claimNextJob(db)
  assert.equal(main.id, 1796000000001001, 'the main PC takes its other run, not the one pressed at RPFQ8LN')
  assert.equal(await w.claimNextJob(db), null, 'and leaves the pressed one for RPFQ8LN')
  w = await as('DESKTOP-RPFQ8LN', 3, true)()
  const mine = await w.claimNextJob(db)
  assert.equal(mine.id, 1796000000000001)
  assert.equal(mine.status, 'running')
  const ctx = JSON.parse(mine.context)
  assert.equal(ctx.on_device, undefined, 'in its own browser, not driven from afar')
  assert.equal(ctx.placed, 1, 'not moved to another PC')
  assert.equal((await db('automation_queue').where('id', mine.id).first()).pause_reason, null)
  await db.destroy()
})

test('(the old choosing, ADAL_RUN_CHOOSER=1) pressed elsewhere and not taken in 90 s: the main PC takes it; RPFQ8LN never takes the main PC\'s queue', async (t) => {
  process.env.ADAL_RUN_CHOOSER = '1'; t.after(() => { delete process.env.ADAL_RUN_CHOOSER })
  let db = await queue(0)
  let w = await as('DESKTOP-RPFQ8LN', 3, true)()
  await db('automation_queue').where('id', 1796000000000001).update({ pause_reason: 'Pressed on DESKTOP-U5UO9NM' })
  assert.equal(await w.claimNextJob(db), null, 'pressed-only: neither the other PC\'s nor the main PC\'s runs')
  await db.destroy()
  db = await queue(120000)
  w = await as('DESKTOP-1ACAO6S', null, false)()
  assert.equal((await w.claimNextJob(db)).id, 1796000000000001, 'after 90 s: the main PC, as before')
  await db.destroy()
  db = await queue(0)
  process.env.ADAL_RUN_WHERE_PRESSED = '0'
  assert.equal((await w.claimNextJob(db)).id, 1796000000000001, 'off: as before at once')
  delete process.env.ADAL_RUN_WHERE_PRESSED
  w._setOwnSlotForTest(null); w.setPressedOnly(false)
  await db.destroy()
})

test('Continue on an old run in another PC\'s window: it is that PC\'s for 90 s from the press, not from its start', async () => {
  const W = await import('../src/services/worker.js')
  const now = Date.now()
  const row = { pause_reason: 'Pressed on DESKTOP-RPFQ8LN', created_at: new Date(now - 5 * 3600e3).toISOString(), updated_at: new Date(now - 10e3).toISOString() }
  assert.equal(W.pressedElsewhere(row, now, ['desktop-1acao6s']), true, 'the other PCs leave it')
  assert.equal(W.pressedElsewhere(row, now, ['desktop-rpfq8ln']), false, 'RPFQ8LN takes it')
  assert.equal(W.pressedElsewhere(row, now + 95e3, ['desktop-1acao6s']), true, 'no hand-over: still RPFQ8LN\'s after 90 s (no choosing)')
  process.env.ADAL_RUN_CHOOSER = '1'
  assert.equal(W.pressedElsewhere(row, now + 95e3, ['desktop-1acao6s']), false, 'the old choosing (ADAL_RUN_CHOOSER=1): handed on after 90 s')
  delete process.env.ADAL_RUN_CHOOSER
})
