// One password for the agency (the owner, 2026-12-02): set in Settings → Portals, locked in the vault, used by every
// portal account without its own; an account's own wins; never sent to a browser; off (ADAL_AGENCY_PASSWORD=0) as before.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knexLib from 'knex'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-agencypw-'))
process.env.ACCOUNT_VAULT_KEY = path.join(dir, 'vault.key')
const V = await import('../src/services/accountVault.js')
const A = await import('../src/services/agencyPassword.js')
const { accountsRouter } = await import('../src/routes/musanedAccounts.js')
const { default: lmisRouter } = await import('../src/routes/lmisAccounts.js')
const db = knexLib({ client: 'sqlite3', connection: { filename: path.join(dir, 'db.sqlite') }, useNullAsDefault: true, postProcessResponse: V.openRows })
const PW = 'Agency#Secret-2026'
let base, srv
before(async () => {
  await (await import('../src/migrations/024_create_settings_table.js')).up(db)
  await (await import('../src/migrations/023_musaned_accounts.js')).up(db)
  await (await import('../src/migrations/020_lmis_accounts.js')).up(db)
  const app = express(); app.use(express.json()); app.locals.db = db
  app.use('/api', A.agencyPasswordRoutes(express)); app.use('/api/musaned', accountsRouter('musaned_accounts', 'musaned_account')); app.use('/api/lmis', lmisRouter)
  await new Promise(ok => { srv = app.listen(0, '127.0.0.1', ok) }); base = `http://127.0.0.1:${srv.address().port}/api`
})
after(async () => { srv?.close(); await db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })
const call = async (method, p, body) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const t = await r.text(); return { s: r.status, d: JSON.parse(t), t } }

test('not set: an account needs its own password, as before', async () => {
  assert.deepEqual((await call('GET', '/portals/agency-password')).d, { on: true, set: false })
  assert.equal((await call('POST', '/musaned/accounts', { name: 'Nuzla', username: 'nuzla1' })).s, 400)
})

test('set once: locked in the vault, never answered back; accounts without a password log in with it, their own wins', async () => {
  const r = await call('POST', '/portals/agency-password', { password: PW })
  assert.deepEqual(r.d, { ok: true, on: true, set: true })
  const stored = await db.raw("select value from settings where key = 'agency_portal_password'")
  assert.match(stored[0].value, /^enc:v1:/); assert.ok(!stored[0].value.includes(PW), 'locked in the database')
  assert.ok(!(await call('GET', '/portals/agency-password')).t.includes(PW))

  assert.equal((await call('POST', '/musaned/accounts', { name: 'Shared', username: 'shared1' })).s, 200, 'no password of its own: allowed now')
  assert.equal((await call('POST', '/musaned/accounts', { name: 'Own', username: 'own1', password: 'own-pass' })).s, 200)
  assert.equal((await call('POST', '/lmis/accounts', { name: 'LMIS one', phone: '0911000000' })).s, 200)

  // What a robot reads (automations.js, sessionKeeper…): the row as the database gives it.
  assert.equal((await db('musaned_accounts').where('username', 'shared1').first()).password, PW)
  assert.equal((await db('musaned_accounts').where('username', 'own1').first()).password, 'own-pass', 'its own password wins')
  assert.equal((await db('lmis_accounts').first()).password, PW)
  const raw = await db.raw("select password from musaned_accounts where username = 'shared1'")
  assert.equal(raw[0].password, '', 'nothing copied into the account')

  // What the browser gets: never the agency password.
  for (const p of ['/musaned/accounts', '/lmis/accounts']) {
    const l = await call('GET', p)
    assert.ok(!l.t.includes(PW), `${p} does not carry it`)
  }
  const list = (await call('GET', '/musaned/accounts')).d
  assert.equal(list.find(a => a.username === 'shared1').uses_agency_password, true)
  assert.equal(list.find(a => a.username === 'own1').password, 'own-pass')
})

test('another PC set it: read again; cleared: accounts without their own have none again', async () => {
  await A.loadAgencyPassword(db)
  assert.equal((await db('musaned_accounts').where('username', 'shared1').first()).password, PW)
  assert.deepEqual((await call('POST', '/portals/agency-password', { password: '' })).d, { ok: true, on: true, set: false })
  assert.equal((await db('musaned_accounts').where('username', 'shared1').first()).password, '')
  await call('POST', '/portals/agency-password', { password: PW })
})

test('switched off (ADAL_AGENCY_PASSWORD=0): accounts as before, the routes 404', async () => {
  process.env.ADAL_AGENCY_PASSWORD = '0'
  try {
    assert.equal((await db('musaned_accounts').where('username', 'shared1').first()).password, '')
    assert.equal((await call('GET', '/portals/agency-password')).s, 404)
    assert.equal((await call('POST', '/portals/agency-password', { password: 'x' })).s, 404)
    assert.equal((await call('POST', '/musaned/accounts', { name: 'N', username: 'n2' })).s, 400, 'a password is required again')
  } finally { delete process.env.ADAL_AGENCY_PASSWORD }
})
