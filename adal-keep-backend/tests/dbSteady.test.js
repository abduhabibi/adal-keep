// "database is locked" (services/dbSteady.js): a write that finds the database held by another writer waits and gets
// in, never inside a transaction; the copying writes in short pieces and ends the same as one long write.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import knex from 'knex'
import sqlite3 from 'sqlite3'
import Client_SQLite3 from 'knex/lib/dialects/sqlite3/index.js'
import { steadyClient } from '../src/services/dbSteady.js'
import { makePC, dump, scratch } from './helpers/syncPCs.js'

process.env.ADAL_SYNC_ID = path.join(scratch('steady-id'), 'sync-id.json')

const open = (file, client) => knex({ client, connection: { filename: file }, useNullAsDefault: true,
  pool: { min: 1, max: 1, afterCreate(c, done) { c.run('PRAGMA journal_mode = WAL;'); c.run('PRAGMA busy_timeout = 50;', () => done(null, c)) } } })
// Another program holding the database for `ms` (BEGIN IMMEDIATE: nobody else may write meanwhile).
function holdFor(file, ms) {
  return new Promise((ok) => {
    const c = new sqlite3.Database(file)
    c.exec('BEGIN IMMEDIATE; INSERT INTO t (v) VALUES (\'other\');', (e) => {
      if (e) throw e
      ok({ released: new Promise(done => setTimeout(() => c.exec('COMMIT', () => c.close(done)), ms)) })   // (in an object: a promise handed to ok() would be waited for)
    })
  })
}

test('a write held up by another writer waits and gets in; with the switch off it fails as before', async () => {
  const file = path.join(scratch('steady'), 'db.sqlite')
  const steady = open(file, steadyClient(Client_SQLite3)), plain = open(file, 'sqlite3')
  try {
    await steady.schema.createTable('t', t => { t.increments('id'); t.string('v') })
    let { released } = await holdFor(file, 1200)
    await assert.rejects(plain('t').insert({ v: 'plain' }), /SQLITE_BUSY|locked/)
    await steady('t').insert({ v: 'steady' })           // (tried again until the other one let go)
    await released
    assert.deepEqual((await steady('t').orderBy('id')).map(r => r.v), ['other', 'steady'])
    // Inside a transaction: not tried again statement by statement (the transaction fails as a whole).
    ;({ released } = await holdFor(file, 1200))
    await assert.rejects(steady.transaction(async trx => { await trx('t').insert({ v: 'in-tx' }) }), /SQLITE_BUSY|locked/)
    await released
    assert.equal((await steady('t').where({ v: 'in-tx' })).length, 0)
  } finally { await steady.destroy(); await plain.destroy() }
})

test('the copying in short pieces ends exactly like one long write (and like before with the switch off)', async () => {
  const run = async (off) => {
    if (off) process.env.ADAL_DB_STEADY = '0'; else delete process.env.ADAL_DB_STEADY
    const a = await makePC('A', { slot: 1 }), b = await makePC('B', { slot: 2 })
    try {
      for (let i = 0; i < 300; i++) await a.app('profiles').insert({ full_name: `Girl ${i}`, phone_number: String(1000 + i) })
      await a.app('profiles').where('full_name', 'Girl 7').update({ full_name: 'Girl seven' })
      const pull = await a.engine.changesSince(await b.engine.vector(), 10000)
      assert.ok(pull.entries.length > 400, `${pull.entries.length} changes: more than one piece`)
      const r = await b.engine.apply([...pull.entries].reverse(), pull.complete)   // (in any order)
      assert.equal(r.received, pull.entries.length)
      const again = await a.engine.changesSince(await b.engine.vector(), 10000)
      assert.equal(again.entries.length, 0, 'nothing left to copy')
      return { a: await dump(a, 'profiles', 'id, full_name, phone_number'), b: await dump(b, 'profiles', 'id, full_name, phone_number') }
    } finally { await a.close(); await b.close() }
  }
  const on = await run(false)
  assert.deepEqual(on.b, on.a)
  assert.equal(on.b.length, 300)
  assert.ok(on.b.some(p => p.full_name === 'Girl seven'))
  const offRun = await run(true)
  assert.deepEqual(offRun.b, offRun.a)
  delete process.env.ADAL_DB_STEADY
})
