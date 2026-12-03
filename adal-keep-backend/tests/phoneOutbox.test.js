// The phone's outbox: kept byte for byte with no internet, sent in order when the line is back, a refusal is tried 5 times then listed, nothing dropped silently.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createOutbox, memoryStore, isNetError } from '../../adal-keep-frontend/src/cloud/outbox.js'

const net = () => Object.assign(new Error('No internet'), { status: 503 })
test('no internet: everything waits, in order, files byte for byte; the line is back: it all goes in the order it was made', async () => {
  const store = memoryStore(), sent = []; let online = false
  const make = () => createOutbox({ store, send: async (op) => { if (!online) throw net(); sent.push(op.name) } })
  const a = make()
  const photo = new Uint8Array(2_000_000).map((_, i) => i % 251)
  await a.enqueue({ name: 'profile', blob: photo }); await a.enqueue({ name: 'photo' }); await a.enqueue({ name: 'cv' })
  assert.deepEqual(await a.drain(), { sent: 0, failed: 0, waiting: 3 })
  // the phone is closed and opened again: a new outbox on the same store still has them
  const b = make()
  const kept = (await b.list())[0].op.blob; assert.equal(kept.length, 2_000_000); assert.ok(Buffer.from(kept).equals(Buffer.from(photo)), 'not one byte changed')
  online = true
  assert.deepEqual(await b.drain(), { sent: 3, failed: 0, waiting: 0 }); assert.deepEqual(sent, ['profile', 'photo', 'cv'])
  assert.equal((await b.list()).length, 0)
})
test('the line drops in the middle: the rest keeps its place and goes later', async () => {
  const store = memoryStore(), sent = []; let n = 0
  const o = createOutbox({ store, send: async (op) => { if (++n === 2) throw net(); sent.push(op.name) } })
  for (const name of ['a', 'b', 'c']) await o.enqueue({ name })
  assert.deepEqual(await o.drain(), { sent: 1, failed: 0, waiting: 2 })
  assert.deepEqual(await o.drain(), { sent: 2, failed: 0, waiting: 0 }); assert.deepEqual(sent, ['a', 'b', 'c'])
})
test('the PC refuses one: 5 tries, then it stays listed as failed with the reason; the others still go', async () => {
  const store = memoryStore(), sent = []
  const o = createOutbox({ store, send: async (op) => { if (op.name === 'bad') throw Object.assign(new Error('Full name and phone are required'), { status: 400 }); sent.push(op.name) } })
  await o.enqueue({ name: 'bad' }); await o.enqueue({ name: 'good' })
  for (let i = 0; i < 5; i++) await o.drain()
  assert.deepEqual(sent, ['good']); const left = await o.list()
  assert.equal(left.length, 1); assert.equal(left[0].failed, true); assert.match(left[0].error, /Full name and phone/)
  assert.deepEqual(await o.drain(), { sent: 0, failed: 0, waiting: 0 }, 'a failed one is not tried again by itself')
})
test('two drains at once send each op once', async () => {
  const store = memoryStore(); let sends = 0
  const o = createOutbox({ store, send: async () => { sends++; await new Promise(r => setTimeout(r, 20)) } })
  await o.enqueue({ name: 'x' }); await Promise.all([o.drain(), o.drain()]); assert.equal(sends, 1)
})
test('what counts as "no line"', () => { assert.equal(isNetError(net()), true); assert.equal(isNetError(new Error('The internet is too slow right now — try again.')), true); assert.equal(isNetError(Object.assign(new Error('refused'), { status: 400 })), false) })
