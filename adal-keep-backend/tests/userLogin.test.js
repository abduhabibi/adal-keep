// The agency's own sign-in (2026-12-01, the owner: "a username and password for a specific agency", not an employee's):
// right and wrong; another agency's account never opens this one; the employee sign-in inside still works; still
// signed in after a restart with no internet; only Log out signs out; Adal Keep Admin's reset and off (a pretend Supabase).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import express from 'express'
import knex from 'knex'
import bcrypt from 'bcryptjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-login-'))
process.env.ADAL_PC_ACCESS_FILE = path.join(dir, 'pc-access.json')
process.env.SUPABASE_URL = ''
process.env.SUPABASE_ANON_KEY = ''
// The window's own storage (lib/userLogin.js keeps the sign-in there).
const mem = new Map()
globalThis.localStorage = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) }

const { networkGate } = await import('../src/services/networkGate.js')
const { default: router } = await import('../src/routes/userLogin.js')
const { takeAgencyAccount, takeAdminChanges, agencyAccount } = await import('../src/services/userLogin.js')
const { default: employees } = await import('../src/routes/employees.js')
const migration = await import('../src/migrations/071_user_login.js')
const win = await import('../../adal-keep-frontend/src/lib/userLogin.js')

async function agencyDb() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('companies', t => { t.increments('id'); t.string('name') })
  await db.schema.createTable('branches', t => { t.increments('id'); t.integer('company_id') })
  await db.schema.createTable('settings', t => { t.increments('id'); t.string('key'); t.text('value'); t.string('created_at'); t.string('updated_at') })
  await db.schema.createTable('users', t => {
    t.increments('id'); t.string('username'); t.string('password'); t.string('name'); t.string('role'); t.integer('company_id'); t.integer('branch_id')
    t.string('phone_work'); t.string('created_at'); t.string('updated_at'); t.boolean('pin_set'); t.integer('role_id')
  })
  await migration.up(db)
  return db
}
async function pcServer(db) {
  const app = express()
  app.use(express.json())
  // (The test says where a call comes from: another computer on the office network.)
  app.use((req, res, next) => { const ip = req.headers['x-test-ip']; if (ip) Object.defineProperty(req.socket, 'remoteAddress', { value: ip, configurable: true }); next() })
  app.use(networkGate)
  app.locals.db = db
  app.use('/api', router)
  app.use('/api/employees', employees)
  app.get('/api/profiles', (req, res) => res.json([]))
  const srv = http.createServer(app)
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${srv.address().port}`
  const call = async (method, p, body, { key = '', ip = '192.168.1.30' } = {}) => {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'x-test-ip': ip, host: '192.168.1.5:4000', ...(key ? { 'x-adal-pc': key } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, data: await r.json().catch(() => ({})) }
  }
  return { call, close: () => new Promise(r => { srv.close(r); srv.closeAllConnections() }) }
}
// api.post as the window has it (axios-like: a refusal is an error with .response).
const postOf = (pc, opts) => async (p, body) => {
  const r = await pc.call('POST', '/api' + p, body, opts)
  if (r.status >= 400) throw Object.assign(new Error(r.data?.error || String(r.status)), { response: { status: r.status, data: r.data } })
  return { data: r.data }
}
const down = async () => { throw new Error('Network Error') }   // no answer at all


// Adal Keep Admin's side, pretend: keep_agency_accounts as keep-agency-accounts.sql keeps it (hashed in Postgres: $2a$).
const NUZLA = '11111111-1111-1111-1111-111111111111', OTHER = '22222222-2222-2222-2222-222222222222'
const accounts = []
async function adminSet(agency, { username, password, disabled }) {
  let r = accounts.find(a => a.agency_id === agency)
  if (username && accounts.some(a => a.username === username && a.agency_id !== agency)) throw new Error('That username is taken by another agency.')
  if (!r) accounts.push(r = { agency_id: agency, username, disabled: false })
  if (username) r.username = username
  if (password) r.pass_hash = await bcrypt.hash(password, 6)
  if (typeof disabled === 'boolean') r.disabled = disabled
}
const callAs = (agency) => async (method, p) => {
  if (method === 'GET' && p.startsWith('/rest/v1/keep_agency_accounts?')) return accounts.filter(a => a.agency_id === agency).map(({ username, pass_hash, disabled, signout_epoch = 0 }) => ({ username, pass_hash, disabled, signout_epoch }))
  if (method === 'GET' && p.startsWith('/rest/v1/keep_users?')) return []
  throw new Error('not here: ' + p)
}

let db, pc, otherDb, otherPc
test.before(async () => {
  db = await agencyDb()
  await db('companies').insert({ name: 'Adal Nuzla' })
  await db('users').insert({ id: 7, username: 'Hana', password: await bcrypt.hash('hana-pass-1', 10), name: 'Hana', role: 'employee', pin_set: true })
  pc = await pcServer(db)
  otherDb = await agencyDb()
  otherPc = await pcServer(otherDb)
})
test.after(async () => { await pc.close(); await db.destroy(); await otherPc.close(); await otherDb.destroy() })

test('before Admin set the agency sign-in: no page, nothing changes', async () => {
  const st = await pc.call('GET', '/api/login/state')
  assert.deepEqual([st.data.on, st.data.accounts], [true, false])
  assert.equal((await pc.call('POST', '/api/login', { username: 'nuzla', password: 'x' })).status, 401)
  assert.equal((await pc.call('POST', '/api/login/first', { username: 'boss', password: 'boss-pass' }, { ip: '127.0.0.1' })).status, 410)
})

test("the agency's account: right signs in (no number, no Yes); wrong does not; an employee's password is not it", async () => {
  await adminSet(NUZLA, { username: 'nuzla', password: 'nuzla-pass-1' })
  assert.equal(await takeAgencyAccount(db, callAs(NUZLA), NUZLA), true)
  assert.equal((await pc.call('GET', '/api/login/state')).data.accounts, true)
  assert.equal((await pc.call('GET', '/api/profiles')).status, 401)   // not in yet
  mem.clear()
  await assert.rejects(win.signIn(postOf(pc, { ip: '192.168.1.31' }), { username: 'nuzla', password: 'nope' }), e => e.response.status === 401)
  await assert.rejects(win.signIn(postOf(pc, { ip: '192.168.1.31' }), { username: 'hana', password: 'hana-pass-1' }), e => e.response.status === 401)
  assert.equal(win.savedLogin(), null)
  const r = await win.signIn(postOf(pc), { username: 'NUZLA', password: 'nuzla-pass-1', name: 'Desk 2' })
  assert.deepEqual([r.user.username, r.user.name], ['nuzla', 'Adal Nuzla'])
  assert.ok(r.key)
  assert.equal((await pc.call('GET', '/api/profiles', null, { key: r.key })).status, 200)
  assert.equal(win.savedLogin().username, 'nuzla')
  assert.equal(JSON.stringify(win.savedLogin()).includes('nuzla-pass-1'), false)   // the password is never kept
})

test("another agency's account never opens this one — not its password, not its kept sign-in", async () => {
  await adminSet(OTHER, { username: 'other', password: 'other-pass-1' })
  await takeAgencyAccount(otherDb, callAs(OTHER), OTHER)
  assert.equal((await pc.call('POST', '/api/login', { username: 'other', password: 'other-pass-1' }, { ip: '192.168.1.32' })).status, 401)
  const theirs = (await otherPc.call('POST', '/api/login', { username: 'other', password: 'other-pass-1' }, { ip: '192.168.1.32' })).data
  assert.ok(theirs.token)
  assert.equal((await pc.call('POST', '/api/login/token', { token: theirs.token }, { ip: '192.168.1.32' })).status, 401)
  assert.equal((await pc.call('POST', '/api/login/check', { token: theirs.token }, { ip: '192.168.1.32' })).data.ok, false)
  await assert.rejects(adminSet(OTHER, { username: 'nuzla' }), /taken by another agency/)
})

test('inside, the employee sign-in still works with her own password', async () => {
  const { key } = await win.signIn(postOf(pc, { ip: '192.168.1.33' }), { username: 'nuzla', password: 'nuzla-pass-1' })
  const wrong = await pc.call('POST', '/api/employees/device-login', { employeeId: 7, deviceSerial: 'desk-2', password: 'nuzla-pass-1' }, { key, ip: '192.168.1.33' })
  assert.equal(wrong.status, 401)
  const right = await pc.call('POST', '/api/employees/device-login', { employeeId: 7, deviceSerial: 'desk-2', password: 'hana-pass-1' }, { key, ip: '192.168.1.33' })
  assert.equal(right.status, 200, JSON.stringify(right.data))
})

test('still signed in after a restart with no internet: the kept sign-in opens any PC of the agency', async () => {
  mem.clear()
  await win.signIn(postOf(pc), { username: 'nuzla', password: 'nuzla-pass-1' })
  const kept = mem.get('adal_login')
  mem.clear(); mem.set('adal_login', kept)   // the window restarts; its storage stays
  assert.deepEqual(await win.resume(down), { away: true, status: 0, suspended: false })
  assert.equal(win.savedLogin().username, 'nuzla')
  // Another PC of the same agency (the settings copied by the sync) — no Supabase at all — takes the same sign-in.
  const db2 = await agencyDb()
  await db2('settings').insert(await db('settings').select('*'))
  const pc2 = await pcServer(db2)
  const chk = await pc2.call('POST', '/api/login/check', { token: JSON.parse(kept).token }, { ip: '192.168.1.40' })
  assert.deepEqual(chk.data, { ok: true })
  const r = await win.resume(postOf(pc2, { ip: '192.168.1.40' }), 'Desk 3')
  assert.ok(r.key)
  assert.equal((await pc2.call('GET', '/api/profiles', null, { key: r.key, ip: '192.168.1.40' })).status, 200)
  await pc2.close(); await db2.destroy()
})

test('only Log out signs out: a PC that is off, says no or fails never takes the sign-in away', async () => {
  mem.clear()
  const { key } = await win.signIn(postOf(pc), { username: 'nuzla', password: 'nuzla-pass-1' })
  const refuse = (status) => async () => { throw Object.assign(new Error('no'), { response: { status, data: {} } }) }
  for (const post of [down, refuse(401), refuse(403), refuse(409), refuse(500), refuse(503)]) {
    assert.equal((await win.resume(post)).away, true)
    assert.equal(win.savedLogin()?.username, 'nuzla')
  }
  await win.logOut(postOf(pc, { key }))
  assert.equal(win.savedLogin(), null)
  assert.equal((await pc.call('GET', '/api/profiles', null, { key })).status, 401)   // its door key is off the list too
})

test('Admin resets the password: the new one signs in, the old one not, the kept sign-in goes on; off stops it all', async () => {
  mem.clear()
  await win.signIn(postOf(pc), { username: 'nuzla', password: 'nuzla-pass-1' })
  const token = win.savedLogin().token
  await adminSet(NUZLA, { password: 'nuzla-new-22' })
  await takeAgencyAccount(db, callAs(NUZLA), NUZLA)
  assert.equal((await pc.call('POST', '/api/login', { username: 'nuzla', password: 'nuzla-pass-1' }, { ip: '192.168.1.51' })).status, 401)
  assert.equal((await pc.call('POST', '/api/login', { username: 'nuzla', password: 'nuzla-new-22' }, { ip: '192.168.1.51' })).status, 200)
  assert.equal((await pc.call('POST', '/api/login/token', { token }, { ip: '192.168.1.51' })).status, 200)
  assert.equal(JSON.stringify(await agencyAccount(db)).includes('nuzla-new-22'), false)   // only its hash is kept
  await adminSet(NUZLA, { disabled: true })
  await takeAgencyAccount(db, callAs(NUZLA), NUZLA)
  assert.equal((await pc.call('POST', '/api/login', { username: 'nuzla', password: 'nuzla-new-22' }, { ip: '192.168.1.52' })).status, 401)
  assert.equal((await pc.call('POST', '/api/login/token', { token }, { ip: '192.168.1.52' })).status, 401)
  assert.equal((await pc.call('GET', '/api/login/state')).data.accounts, false)
  await adminSet(NUZLA, { disabled: false })
  await takeAgencyAccount(db, callAs(NUZLA), NUZLA)
  assert.equal((await pc.call('POST', '/api/login/token', { token }, { ip: '192.168.1.53' })).status, 200)
})

// Admin's "Sign out every device", as keep-sign-out.sql does it: refused without an agency sign-in, else the epoch goes up.
function adminSignOutAll(agency) {
  const r = accounts.find(a => a.agency_id === agency && !a.disabled)
  if (!r) throw new Error('Create the agency sign-in first')
  r.signout_epoch = (r.signout_epoch || 0) + 1
  return r.signout_epoch
}

test('Sign out every device: refused without an agency sign-in; then every window asks again, the right account signs back in, the employee sign-in still works, nothing is locked', async () => {
  assert.throws(() => adminSignOutAll('33333333-3333-3333-3333-333333333333'), /Create the agency sign-in first/)
  mem.clear()
  const before = await win.signIn(postOf(pc, { ip: '192.168.1.60' }), { username: 'nuzla', password: 'nuzla-new-22', name: 'Desk 4' })
  const oldToken = win.savedLogin().token
  assert.equal((await pc.call('GET', '/api/profiles', null, { key: before.key, ip: '192.168.1.60' })).status, 200)
  const girlsBefore = await db('users').count({ n: '*' }).first()

  assert.equal(adminSignOutAll(NUZLA), 1)
  await takeAgencyAccount(db, callAs(NUZLA), NUZLA)
  assert.equal((await pc.call('GET', '/api/login/state')).data.epoch, 1)
  // The window's door key is off the list (not suspended), and its kept sign-in is refused as signed out.
  assert.equal((await pc.call('GET', '/api/profiles', null, { key: before.key, ip: '192.168.1.60' })).status, 401)
  const tok = await pc.call('POST', '/api/login/token', { token: oldToken }, { ip: '192.168.1.60' })
  assert.deepEqual([tok.status, tok.data.signed_out, tok.data.suspended], [401, true, undefined])
  assert.deepEqual((await pc.call('POST', '/api/login/check', { token: oldToken }, { ip: '192.168.1.60' })).data, { ok: false, signed_out: true })
  // The window forgets it (the one time besides Log out) and shows the sign-in page; one that never signed in too.
  assert.deepEqual(await win.resume(postOf(pc, { ip: '192.168.1.60' })), { signedOut: true })
  assert.equal(win.savedLogin(), null)
  assert.equal(win.signedOutBy(1), true)

  // The right account signs back in; the kept sign-in works again; another window's check stays quiet.
  const again = await win.signIn(postOf(pc, { ip: '192.168.1.60' }), { username: 'nuzla', password: 'nuzla-new-22', name: 'Desk 4' })
  assert.equal(win.savedLogin().epoch, 1)
  assert.equal(win.signedOutBy(1), false)
  assert.equal((await pc.call('POST', '/api/login/token', { token: win.savedLogin().token }, { ip: '192.168.1.60' })).status, 200)
  // Inside, the employee sign-in still works.
  const emp = await pc.call('POST', '/api/employees/device-login', { employeeId: 7, deviceSerial: 'desk-4', password: 'hana-pass-1' }, { key: again.key, ip: '192.168.1.60' })
  assert.equal(emp.status, 200, JSON.stringify(emp.data))
  // Nothing was locked or deleted on the PC.
  assert.deepEqual(await db('users').count({ n: '*' }).first(), girlsBefore)
  assert.equal((await pc.call('GET', '/api/login/state')).data.accounts, true)
})

test('off: ADAL_USER_LOGIN=0 — the old 5-digit page', async () => {
  process.env.ADAL_USER_LOGIN = '0'
  try {
    assert.deepEqual((await pc.call('GET', '/api/login/state')).data, { on: false })
    assert.equal((await pc.call('POST', '/api/login', { username: 'nuzla', password: 'nuzla-new-22' }, { ip: '192.168.1.70' })).status, 404)
  } finally { delete process.env.ADAL_USER_LOGIN }
  mem.set('adal_user_login', '0')
  assert.equal(win.userLoginOn(), false)
  mem.delete('adal_user_login')
})
