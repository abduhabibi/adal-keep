// WhatsApp: the page is told the moment the state changes, a CV send loses its idle pauses, the templates' PDFs are drawn at once,
// and each agent has its list of girls ready for it. Offs: ADAL_WA_PUSH=0, ADAL_WA_FAST=0, ADAL_WA_AGENT_BOARD=0.
import test from 'node:test'
import assert from 'node:assert/strict'
import * as W from '../src/services/whatsapp.js'
import { onShown } from '../src/services/changes.js'

test('a change of WhatsApp state is pushed to the pages at once (table whatsapp_state); off: nothing', async () => {
  const seen = []
  const off = onShown((c) => seen.push(...c.tables))
  // a QR whose tab is gone: stateOf() turns it off (the same setState every real change goes through)
  const dead = { pupPage: { isClosed: () => true } }
  W._setClientForTests('push-test', dead, { status: 'qr' })
  W.stateOf('push-test')
  await new Promise(r => setTimeout(r, 1200))
  assert.ok(seen.includes('whatsapp_state'), 'the pages are told: ' + JSON.stringify(seen))
  seen.length = 0
  process.env.ADAL_WA_PUSH = '0'
  try {
    W._setClientForTests('push-test2', dead, { status: 'qr' }); W.stateOf('push-test2')
    await new Promise(r => setTimeout(r, 1200))
    assert.ok(!seen.includes('whatsapp_state'))
  } finally { delete process.env.ADAL_WA_PUSH; off() }
})

test('the pauses of a CV send: old = 1.5-3 s after every message; fast = none after the last, short between chats', () => {
  const mid = () => 0.5
  assert.equal(W.sendPace(false, { last: true }, mid), 2250)
  assert.equal(W.sendPace(true, { last: true }, mid), 0)
  assert.equal(W.sendPace(true, { same: false }, mid), 700)
  assert.equal(W.sendPace(true, { same: true }, mid), 2250)
  // 1 girl, 3 agents, 2 templates each = 6 messages: the time spent only waiting, at the middle of each range
  const old = 6 * 2250
  const fast = 3 * 2250 /* the three between the two templates of an agent */ + 2 * 700 /* between agents */ + 0 /* after the last */
  console.log(`idle pauses for 6 messages: old ${old / 1000} s, now ${fast / 1000} s`)
  assert.ok(fast < old)
})

test('the PDFs of all templates are drawn at the same time, a failure stays with its own template', async () => {
  const t0 = Date.now()
  const m = W.prerender([1, 2, 3, 4], async (k) => { await new Promise(r => setTimeout(r, 120)); if (k === 3) throw new Error('template 3 is gone'); return { path: `/x/${k}.pdf` } })
  const rs = await Promise.allSettled([...m.values()])
  const ms = Date.now() - t0
  console.log(`4 templates, 120 ms each: ${ms} ms drawn together (one after another: 480 ms)`)
  assert.ok(ms < 300)
  assert.deepEqual(rs.map(r => r.status), ['fulfilled', 'fulfilled', 'rejected', 'fulfilled'])
})

test('switches', () => {
  process.env.ADAL_WA_FAST = '0'; process.env.ADAL_WA_AGENT_BOARD = '0'; process.env.ADAL_WA_PUSH = '0'
  try { assert.equal(W.waFast(), false); assert.equal(W.agentBoardOn(), false); assert.equal(W.waPushOn(), false) }
  finally { delete process.env.ADAL_WA_FAST; delete process.env.ADAL_WA_AGENT_BOARD; delete process.env.ADAL_WA_PUSH }
  assert.equal(W.waFast(), true)
})
