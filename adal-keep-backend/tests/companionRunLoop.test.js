/**
 * companionRunLoop.test.js — 2026-12-03, Yusra's PC (DESKTOP-10RD4GN): its robots took their own queue ("the main PC
 * has not answered for 45 s") and two Musaned runs logged "started — 1/8 working" over and over, alternating, with no
 * step between: each was claimed and put straight back in line. Now:
 *  - a run pressed on her PC (any case of the name) is hers, run in her own browser; the main PC never takes it;
 *  - a run marked for her own browser is never "handed to her own robots" (itself) — it is worked there;
 *  - a run put back the moment it was claimed rests 30 s: it is not claimed again at once (no loop).
 *  - one claimer: two PCs claiming the same row, only one gets it.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'loop-home-'))
const W = await import('../src/services/worker.js')
const RB = await import('../src/services/remoteBrowsers.js')

async function queue() {
  const { default: knex } = await import('knex')
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('automation_queue', t => {
    t.bigIncrements('id'); t.integer('profile_id'); t.string('workflow_id'); t.integer('account_id'); t.string('status').defaultTo('pending')
    t.string('pause_reason'); t.text('context'); t.text('log'); t.string('started_at'); t.string('updated_at'); t.string('created_at')
  })
  const at = new Date().toISOString()
  // The two runs of the log: pressed on her PC (tag written in another case), and one of her own slot (2) marked for her browser.
  await db('automation_queue').insert({ id: 1796284722576002, profile_id: 11, workflow_id: 'musaned_add_candidate', pause_reason: 'Pressed on desktop-10rd4gn', context: JSON.stringify({ on_device: 'yusra' }), log: '[]', created_at: at, updated_at: at })
  await db('automation_queue').insert({ id: 1796288013707002, profile_id: 12, workflow_id: 'musaned_add_candidate', context: JSON.stringify({ on_device: 'yusra' }), log: '[]', created_at: at, updated_at: at })
  return db
}
const as = (name, slot, pressedOnly) => { process.env.ADAL_PC_NAME = name; W._setOwnSlotForTest(slot); W.setPressedOnly(pressedOnly) }

test('Yusra\'s PC: its runs are claimed once, worked there, and never bounce in a loop', async (t) => {
  const db = await queue(); t.after(() => db.destroy()); W._bounceForTest.clear()
  // The main PC (no own slot): never the run pressed on her PC.
  as('DESKTOP-1ACAO6S', null, false)
  const row = await db('automation_queue').where('id', 1796284722576002).first()
  assert.equal(W.pressedElsewhere(row), true, 'the main PC leaves the run pressed on DESKTOP-10RD4GN')
  // Her robots, the main PC on (pressed only): the pressed run, whatever the case of the tag.
  as('DESKTOP-10RD4GN', 2, true)
  const a = await W.claimNextJob(db)
  assert.equal(a?.id, 1796284722576002)
  assert.equal(JSON.parse(a.context).on_device, undefined, 'in her own browser')
  // Her own browser is never "her own robots elsewhere".
  RB.registerDevice({ id: 'yusra', name: 'DESKTOP-10RD4GN' }, '192.168.1.15', { token: 't'.repeat(20), name: 'DESKTOP-10RD4GN', port: 47810, robots: true, cores: 8 })
  assert.equal(W.selfDevice(RB, { context: JSON.stringify({ on_device: 'yusra' }) }), true)
  await db('automation_queue').where('id', a.id).update({ status: 'done' })   // (its Musaned tab free again)
  // The main PC away: her own queue. The old loop: claimed, put straight back in line → now it rests.
  as('DESKTOP-10RD4GN', 2, false)
  const b = await W.claimNextJob(db)
  assert.equal(b?.id, 1796288013707002)
  await db('automation_queue').where('id', b.id).update({ status: 'pending', pause_reason: 'Pressed on DESKTOP-10RD4GN' })
  await W._bounceForTest.bounced(db, b, Date.now())
  assert.equal(await W.claimNextJob(db), null, 'not claimed again at once (it rests 30 s)')
  W._bounceForTest.clear()
  assert.equal((await W.claimNextJob(db))?.id, 1796288013707002, 'after its rest it is taken again')
  // One claimer: the row is running — a second claim of it gets nothing.
  assert.equal(await W.claimNextJob(db), null)
})

test('off: ADAL_BOUNCE_GUARD=0 — no rest, as before', async (t) => {
  const db = await queue(); t.after(() => { db.destroy(); delete process.env.ADAL_BOUNCE_GUARD }); W._bounceForTest.clear()
  process.env.ADAL_BOUNCE_GUARD = '0'
  as('DESKTOP-10RD4GN', 2, false)
  const b = await W.claimNextJob(db)
  await db('automation_queue').where('id', b.id).update({ status: 'pending' })
  await W._bounceForTest.bounced(db, b, Date.now())
  assert.equal((await W.claimNextJob(db))?.id, b.id)
})
