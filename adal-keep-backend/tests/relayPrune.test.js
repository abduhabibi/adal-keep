// The relay's pieces and documents leave the online copy once every PC of the agency read them (sync/relay.js prune).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { Relay, DirStore, seal } from '../src/services/sync/relay.js'
import { makePC, scratch } from './helpers/syncPCs.js'

process.env.ADAL_SYNC_ID = path.join(scratch('prune-id'), 'sync-id.json')
const SECRET = 'agency-backup-key'
const pad = (n) => String(n).padStart(12, '0')

async function world(t) {
  const main = await makePC('Main', { slot: 1 })
  t.after(() => main.close())
  const dir = scratch('online'), store = new DirStore(dir)
  const piece = (origin, from, to, docs = {}) => store.put(`sync/${origin}/${pad(from)}-${pad(to)}.bin`, seal(zlib.gzipSync(Buffer.from(JSON.stringify({ v: 1, origin, from, to, entries: [], docs }))), SECRET))
  const doc = async (hash) => { await store.put(`sync-docs/${hash}`, Buffer.from('locked bytes')); const old = new Date(Date.now() - 3 * 86400e3); fs.utimesSync(path.join(dir, 'sync-docs', hash), old, old) }
  // Yusra's PC put up 3 pieces; Main read the first two (its vector), the third not yet.
  await piece('yusra', 1, 100, { 'a.jpg': 'h1' }); await piece('yusra', 101, 200, { 'b.jpg': 'h2' }); await piece('yusra', 201, 300, { 'c.jpg': 'h3' })
  for (const h of ['h1', 'h2', 'h3', 'h-orphan']) await doc(h)
  await doc('h-new'); fs.utimesSync(path.join(dir, 'sync-docs', 'h-new'), new Date(), new Date())   // put up a moment ago
  const db = main.engine.db, now = new Date().toISOString()
  await db.raw(`INSERT OR REPLACE INTO sync_pcs (pc_id, name, seen_at, vector) VALUES ('yusra', 'Yusra', ?, '{}')`, [now])
  await db.raw(`INSERT OR REPLACE INTO sync_vector (origin, seq) VALUES ('yusra', 200)`)
  const relay = new Relay({ engine: main.engine }, store, { secret: SECRET })
  return { main, dir, store, relay, db }
}
const left = (dir, sub) => { try { return fs.readdirSync(path.join(dir, sub)).sort() } catch { return [] } }

test('what every other PC read goes; what one still needs stays, with its documents; new documents wait a day', async (t) => {
  const { dir, relay } = await world(t)
  const r = await relay.prune()
  assert.deepEqual(r, { pieces: 2, docs: 3 })
  assert.deepEqual(left(dir, 'sync/yusra'), [`${pad(201)}-${pad(300)}.bin`])
  assert.deepEqual(left(dir, 'sync-docs'), ['h-new', 'h3'])
})

test('a PC that has not read them yet holds them; one gone 30 days or removed does not; a PC alone keeps its own', async (t) => {
  const { dir, relay, db, main } = await world(t)
  // A third PC, on, still at 100 of Yusra's: only the first piece can go.
  await db.raw(`INSERT INTO sync_pcs (pc_id, name, seen_at, vector) VALUES ('third', 'Third', ?, ?)`, [new Date().toISOString(), JSON.stringify({ yusra: 100 })])
  assert.equal((await relay.prune()).pieces, 1)
  assert.equal(left(dir, 'sync/yusra').length, 2)
  // Off for 40 days, or removed: no longer waited for.
  await db.raw(`UPDATE sync_pcs SET seen_at = ? WHERE pc_id = 'third'`, [new Date(Date.now() - 40 * 86400e3).toISOString()])
  assert.equal((await relay.prune()).pieces, 1)
  // Main's own pieces: nobody else is left to read them (Yusra's row is the only other one — it reads them): kept while it has not.
  await relay.store.put(`sync/${main.engine.pcId}/${pad(1)}-${pad(50)}.bin`, seal(zlib.gzipSync(Buffer.from(JSON.stringify({ v: 1, origin: main.engine.pcId, entries: [], docs: {} }))), SECRET))
  await relay.prune()
  assert.equal(left(dir, `sync/${main.engine.pcId}`).length, 1, 'Yusra has not read it yet')
})

test('a piece that does not open: nothing removed; off switch ADAL_RELAY_PRUNE=0', async (t) => {
  const { dir, relay, store } = await world(t)
  await store.put(`sync/yusra/${pad(301)}-${pad(400)}.bin`, Buffer.from('not a piece'))
  assert.match((await relay.prune()).kept, /nothing removed/)
  assert.equal(left(dir, 'sync/yusra').length, 4)
  process.env.ADAL_RELAY_PRUNE = '0'
  try { assert.equal(await relay.prune(), null) } finally { delete process.env.ADAL_RELAY_PRUNE }
})
