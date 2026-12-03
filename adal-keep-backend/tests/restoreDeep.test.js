// The monthly restore test (telegramBackup.js verifyBackup deep): document sets from the whole history are downloaded,
// unlocked and unpacked as a restore would, every document whole; once in 30 days.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import knex from 'knex'
import { lock, verifyBackup, deepRestoreDue, unpackCount } from '../src/services/telegramBackup.js'

const PW = 'test-key-only'
const packed = (docs) => Buffer.concat(docs.flatMap(([name, data]) => { const h = Buffer.from(JSON.stringify({ name, size: data.length })); const l = Buffer.alloc(4); l.writeUInt32BE(h.length); return [l, h, data] }))

async function backup({ cut = false } = {}) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'adal-deep-')), 'db.sqlite')
  const db = knex({ client: 'sqlite3', connection: { filename: file }, useNullAsDefault: true })
  await db.schema.createTable('profiles', t => { t.increments('id') }); await db('profiles').insert({}); await db.destroy()
  const store = new Map([['db1', lock(zlib.gzipSync(fs.readFileSync(file)), PW)]])
  const sets = []
  for (let i = 0; i < 5; i++) {
    let p = packed([[`passport-${i}.pdf`, Buffer.alloc(3000 + i, i)], [`photo-${i}.jpg`, Buffer.alloc(9000, 255 - i)]])
    if (cut) p = p.subarray(0, p.length - 100)
    store.set(`f${i}`, lock(p, PW)); sets.push({ type: 'files', parts: [`f${i}`] })
  }
  store.set('idx', lock(zlib.gzipSync(Buffer.from(JSON.stringify({ adal_backup: 1, sets: [{ type: 'db', parts: ['db1'] }, ...sets] }))), PW))
  return { fetch: async (_t, id) => store.get(id), exists: async (_t, id) => store.has(id) }
}

test('monthly: 3 document sets from the whole history come back whole', async () => {
  const v = await verifyBackup(null, { token: 't', password: PW, indexId: 'idx', deep: true, pick: () => 0.5, ...(await backup()) })
  assert.equal(v.ok, true, v.why)
  assert.deepEqual([v.deep.ok, v.deep.sets, v.deep.documents], [true, 3, 6])
  const plain = await verifyBackup(null, { token: 't', password: PW, indexId: 'idx', ...(await backup()) })
  assert.equal(plain.deep, undefined, 'not every backup: only the monthly one')
})

test('a document cut short in the sets picked is found', async () => {
  const v = await verifyBackup(null, { token: 't', password: PW, indexId: 'idx', deep: true, pick: () => 0, ...(await backup({ cut: true })) })
  assert.equal(v.ok, false)
  assert.match(v.why, /monthly restore test: a document in the set is cut short/)
  assert.throws(() => unpackCount(Buffer.from([0, 0])), /ends in the middle/)
})

test('once in 30 days; off switch ADAL_DEEP_RESTORE=0', () => {
  const now = Date.now()
  assert.equal(deepRestoreDue({}, now), true)
  assert.equal(deepRestoreDue({ verify_deep_at: new Date(now - 10 * 86400_000).toISOString() }, now), false)
  assert.equal(deepRestoreDue({ verify_deep_at: new Date(now - 31 * 86400_000).toISOString() }, now), true)
  process.env.ADAL_DEEP_RESTORE = '0'
  try { assert.equal(deepRestoreDue({}, now), false) } finally { delete process.env.ADAL_DEEP_RESTORE }
})
