/**
 * agencyPassword.test.js — one password for the agency (Settings → Portals, the owner 2026-12-02): stored only sealed,
 * never sent to the window, used by every account without its own password, the account's own one first; the account
 * lists accept an account without a password only when the agency has one; ADAL_AGENCY_PASSWORD=0 puts it all back.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'os'
import path from 'path'
import fs from 'fs'
import knex from 'knex'
import express from 'express'

process.env.ACCOUNT_VAULT_KEY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'agency-pw-')), 'k')
const { openRows, sealStored } = await import('../src/services/accountVault.js')
const ap = await import('../src/services/agencyPassword.js')
const migration = await import('../src/migrations/074_agency_password.js')
const SECRET = 'Agency#Pass-77'

async function scratch() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, postProcessResponse: openRows, pool: { min: 1, max: 1 } })
  await migration.up(db)
  await db.raw('create table automation_queue (id integer primary key, context text)')
  await db.raw('create table musaned_accounts (id integer primary key, name text, username text, password text, phone text, notes text, is_default boolean, created_at text, updated_at text)')
  return db
}
async function serve(db, routes) {
  const app = express(); app.use(express.json()); app.locals.db = db
  for (const [at, r] of routes) app.use(at, r)
  const srv = await new Promise(ok => { const s = app.listen(0, '127.0.0.1', () => ok(s)) })
  const base = `http://127.0.0.1:${srv.address().port}/api`
  const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
  return { call, close: () => new Promise(ok => srv.close(ok)) }
}

test('stored only sealed, opens for the robots, cleared by an empty one', async () => {
  const db = await scratch()
  try {
    assert.deepEqual(await ap.agencyPasswordStatus(db), { on: true, set: false })
    await ap.setAgencyPassword(db, SECRET)
    const [{ stored }] = await db.raw(`select password as stored from agency_password where password like 'enc:v1:%'`)
    assert.ok(stored && !stored.includes(SECRET))
    assert.equal(await ap.agencyPassword(db), SECRET)
    assert.deepEqual(await ap.agencyPasswordStatus(db), { on: true, set: true })
    await ap.setAgencyPassword(db, '')
    assert.equal(await ap.agencyPassword(db), '')
    // one written unlocked (another PC's copy) is locked by the vault's round like the account tables
    await db.raw(`insert into agency_password (id, password) values (1, ?)`, [SECRET])
    assert.equal(await sealStored(db), 1)
    assert.equal(await ap.agencyPassword(db), SECRET)
  } finally { await db.destroy() }
})

test('an account without its own password uses the agency one; its own one comes first', async () => {
  const db = await scratch()
  try {
    assert.equal(await ap.withAgencyPassword(db, null), null)
    assert.equal((await ap.withAgencyPassword(db, { id: 1, password: '' })).password, '')   // none set: as before
    await ap.setAgencyPassword(db, SECRET)
    const a = await ap.withAgencyPassword(db, { id: 1, username: 'u', password: '' })
    assert.equal(a.password, SECRET); assert.equal(a.password_from_agency, true)
    assert.equal((await ap.withAgencyPassword(db, { id: 2, password: null })).password, SECRET)
    const own = await ap.withAgencyPassword(db, { id: 3, password: 'own-pw' })
    assert.equal(own.password, 'own-pw'); assert.equal(own.password_from_agency, undefined)
  } finally { await db.destroy() }
})

test('the window learns only whether one is set; accounts may leave the password empty only when it is', async () => {
  const db = await scratch()
  const { accountsRouter } = await import('../src/routes/musanedAccounts.js')
  const s = await serve(db, [['/api/portals', (await import('../src/routes/agencyPassword.js')).default], ['/api/musaned', accountsRouter('musaned_accounts', 'musaned_account')]])
  try {
    assert.equal((await s.call('POST', '/musaned/accounts', { name: 'A', username: 'a' })).status, 400)
    assert.equal((await s.call('PUT', '/portals/agency-password', { password: SECRET })).body.set, true)
    const st = await s.call('GET', '/portals/agency-password')
    assert.deepEqual(st.body, { on: true, set: true })
    assert.ok(!JSON.stringify(st.body).includes(SECRET))
    assert.equal((await s.call('POST', '/musaned/accounts', { name: 'A', username: 'a' })).status, 200)
    await s.call('POST', '/musaned/accounts', { name: 'B', username: 'b', password: 'own-pw' })
    const list = (await s.call('GET', '/musaned/accounts')).body
    assert.deepEqual(list.map(r => [r.name, r.own_password]), [['A', false], ['B', true]])
    assert.ok(!JSON.stringify(list).includes(SECRET))
    const a = await ap.withAgencyPassword(db, await db('musaned_accounts').where('name', 'A').first())
    assert.equal(a.password, SECRET)
    assert.equal((await s.call('DELETE', '/portals/agency-password')).body.set, false)
  } finally { await s.close(); await db.destroy() }
})

test('ADAL_AGENCY_PASSWORD=0: only each account\'s own password, as before', async () => {
  const db = await scratch()
  const s = await serve(db, [['/api/portals', (await import('../src/routes/agencyPassword.js')).default]])
  try {
    await ap.setAgencyPassword(db, SECRET)
    process.env.ADAL_AGENCY_PASSWORD = '0'
    assert.deepEqual((await s.call('GET', '/portals/agency-password')).body, { on: false, set: false })
    assert.equal((await s.call('PUT', '/portals/agency-password', { password: 'x' })).status, 404)
    assert.equal((await ap.withAgencyPassword(db, { id: 1, password: '' })).password, '')
  } finally { delete process.env.ADAL_AGENCY_PASSWORD; await s.close(); await db.destroy() }
})

test('the password is never printed', async () => {
  const db = await scratch()
  const lines = []
  const keep = { log: console.log, warn: console.warn, error: console.error }
  for (const k of Object.keys(keep)) console[k] = (...a) => lines.push(a.join(' '))
  try {
    await ap.setAgencyPassword(db, SECRET)
    await ap.withAgencyPassword(db, { password: '' })
    await ap.agencyPasswordStatus(db)
  } finally { Object.assign(console, keep); await db.destroy() }
  assert.ok(!lines.join('\n').includes(SECRET))
})
