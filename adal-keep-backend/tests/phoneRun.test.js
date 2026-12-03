/**
 * phoneRun.test.js — the owner, 2026-12-03: "in Yusra's phone I ordered Musaned and it gets stuck". A run ordered from a
 * phone, the main PC busy (DESKTOP-1ACAO6S, 2 threads at 100 %), Yusra's PC idle with robots up (DESKTOP-10RD4GN, 8
 * threads): it is tagged for Yusra's PC, her robots take it, the main PC never does; the phone hears "Running on
 * DESKTOP-10RD4GN". A PC whose robot window is closed is never chosen; every window closed → "Open Adal Keep on a PC
 * to continue". The main PC's window closed: its untagged run goes to the open PC at once.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-phone-run-'))
Object.assign(process.env, { ADAL_ROBOTS_DATA: DATA, HOME: DATA })
const P = await import('../src/services/phoneRuns.js')
const RB = await import('../src/services/remoteBrowsers.js')
const W = await import('../src/services/worker.js')
const C = await import('../src/services/personClosed.js')
const announce = (id, name, body) => RB.registerDevice({ id, name }, '192.168.1.15', { token: 't'.repeat(20), name, port: 47810, ...body })

async function queue() {
  const { default: knex } = await import('knex')
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('automation_queue', t => { t.bigIncrements('id'); t.integer('profile_id'); t.string('workflow_id'); t.integer('account_id'); t.string('status').defaultTo('pending'); t.string('pause_reason'); t.text('context'); t.text('log'); t.string('started_at'); t.string('updated_at'); t.string('created_at') })
  return db
}

test('a phone\'s run: the strongest idle PC with its window open takes it, never the busy main PC', async (t) => {
  assert.equal(P.fromPhone({ headers: { 'x-adal-phone': '1' } }), true)
  assert.equal(P.fromPhone({ headers: { 'user-agent': 'AdalKeepPhone/1.4 (Android)' } }), true)
  assert.equal(P.fromPhone({ headers: { 'user-agent': 'Mozilla/5.0' } }), false)
  // Nobody announced, the main PC busy: nobody → the phone is told.
  assert.equal(await P.choosePC({ me: 'DESKTOP-1ACAO6S', cores: 2, load: 100, closed: false }), null)
  // Yusra's PC: idle, robots up — but its window closed: not chosen.
  announce('y', 'DESKTOP-10RD4GN', { robots: true, cores: 8, free_gb: 10, load: 3, closed: true })
  assert.equal(await P.choosePC({ me: 'DESKTOP-1ACAO6S', cores: 2, load: 100, closed: false }), null)
  // Its window open: chosen over the busy main PC — and over the main PC idle too (8 threads against 2).
  announce('y', 'DESKTOP-10RD4GN', { robots: true, cores: 8, free_gb: 10, load: 3, closed: false })
  assert.equal((await P.choosePC({ me: 'DESKTOP-1ACAO6S', cores: 2, load: 100, closed: false }))?.name, 'DESKTOP-10RD4GN')
  assert.equal((await P.choosePC({ me: 'DESKTOP-1ACAO6S', cores: 2, load: 5, closed: false }))?.name, 'DESKTOP-10RD4GN')
  // The tag at the press: the main PC leaves it, her robots (the main PC on: pressed only) take it.
  const db = await queue(); t.after(() => db.destroy())
  await db('automation_queue').insert({ id: 1796300000000001, profile_id: 9, workflow_id: 'musaned_add_candidate', pause_reason: 'Pressed on DESKTOP-10RD4GN', context: JSON.stringify({ pressed_by: 'phone' }), log: '[]' })
  process.env.ADAL_PC_NAME = 'DESKTOP-1ACAO6S'; W._setOwnSlotForTest(null); W.setPressedOnly(false)
  assert.equal(await W.claimNextJob(db), null, 'the busy main PC never takes it')
  process.env.ADAL_PC_NAME = 'DESKTOP-10RD4GN'; W._setOwnSlotForTest(2); W.setPressedOnly(true)
  assert.equal((await W.claimNextJob(db))?.id, 1796300000000001, 'Yusra\'s robots take it')
})

test('the main PC\'s window closed: its untagged run goes to the open PC; every window closed: "Open Adal Keep on a PC"', async (t) => {
  const db = await queue(); t.after(() => { db.destroy(); C.personOpens() })
  await db('automation_queue').insert({ id: 7, profile_id: 3, workflow_id: 'musaned_add_candidate', context: '{}', log: '[]' })
  process.env.ADAL_PC_NAME = 'DESKTOP-1ACAO6S'; W._setOwnSlotForTest(null); W.setPressedOnly(false)
  C.markClosed('Adal Keep\'s last window was closed')
  announce('y', 'DESKTOP-10RD4GN', { robots: true, cores: 8, load: 3, closed: false })
  assert.equal(await W.claimNextJob(db), null)
  let row = await db('automation_queue').first()
  assert.equal(row.pause_reason, 'Pressed on DESKTOP-10RD4GN')
  assert.match(JSON.parse(row.log).at(-1).msg, /Running on DESKTOP-10RD4GN/)
  // Every window closed.
  await db('automation_queue').insert({ id: 8, profile_id: 4, workflow_id: 'wafid_book', context: '{}', log: '[]' })
  announce('y', 'DESKTOP-10RD4GN', { robots: true, cores: 8, load: 3, closed: true })
  assert.equal(await W.claimNextJob(db), null)
  row = await db('automation_queue').where('id', 8).first()
  assert.equal(row.pause_reason, null)
  assert.match(JSON.parse(row.log).at(-1).msg, /Open Adal Keep on a PC to continue/)
})

test('off: ADAL_PHONE_TO_STRONGEST=0', () => {
  assert.equal(P.phoneRunsOn({ ADAL_PHONE_TO_STRONGEST: '0' }), false)
})
