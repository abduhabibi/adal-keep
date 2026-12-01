// Sign in with a username and password (2026-12-01, the owner: "the 5 digit code is removed for ever"):
// sign in, a wrong password, still signed in after a restart with no internet, only Log out signs out,
// and Adal Keep Admin turning a user off (a pretend Supabase).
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
const { takeAdminChanges, publishUsers } = await import('../src/services/userLogin.js')
const migration = await import('../src/migrations/071_user_login.js')
const win = await import('../../adal-keep-frontend/src/lib/userLogin.js')

async function agencyDb() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('companies', t => { t.increments('id'); t.string('name') })
  await db.schema.createTable('branches', t => { t.increments('id'); t.integer('company_id') })
  await db.schema.createTable('users', t => {
    t.increments('id'); t.string('username'); t.string('password'); t.string('name'); t.string('role'); t.integer('company_id'); t.integer('branch_id')
    t.string('phone_work'); t.string('created_at'); t.string('updated_at')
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

let db, pc
test.before(async () => {
  db = await agencyDb()
  await db('users').insert({ username: 'Hana', password: await bcrypt.hash('hana-pass-1', 10), name: 'Hana', role: 'employee' })
  pc = await pcServer(db)
})
test.after(async () => { await pc.close(); await db.destroy() })

test('sign in: the right username and password let another computer in, no number, no "Yes"', async () => {
  assert.equal((await pc.call('GET', '/api/profiles')).status, 401)   // not in yet
  const r = await win.signIn(postOf(pc), { username: 'hana', password: 'hana-pass-1', name: 'Desk 2' })
  assert.equal(r.user.username, 'Hana')
  assert.ok(r.key)
  assert.equal((await pc.call('GET', '/api/profiles', null, { key: r.key })).status, 200)
  assert.equal(win.savedLogin().username, 'Hana')
  assert.ok(win.savedLogin().token)
  assert.equal(JSON.stringify(win.savedLogin()).includes('hana-pass-1'), false)   // the password is never kept
})

test('a wrong password: refused, nothing kept, no key', async () => {
  mem.clear()
  await assert.rejects(win.signIn(postOf(pc, { ip: '192.168.1.31' }), { username: 'hana', password: 'nope' }), e => e.response.status === 401)
  assert.equal(win.savedLogin(), null)
  const r = await pc.call('POST', '/api/login', { username: 'nobody', password: 'x' }, { ip: '192.168.1.31' })
  assert.equal(r.status, 401); assert.equal(r.data.key, undefined)
})

test('still signed in after a restart with no internet: the kept sign-in opens any PC of the agency', async () => {
  mem.clear()
  await win.signIn(postOf(pc), { username: 'hana', password: 'hana-pass-1' })
  const kept = mem.get('adal_login')
  // The window restarts (its storage stays); no internet; the PC is off for a while.
  mem.clear(); mem.set('adal_login', kept)
  assert.deepEqual(await win.resume(down), { away: true, status: 0, suspended: false })
  assert.equal(win.savedLogin().username, 'Hana')
  // Another PC of the agency (the same users, copied by the sync) — no Supabase at all — takes the same sign-in.
  const db2 = await agencyDb()
  await db2('users').insert(await db('users').select('*'))
  const pc2 = await pcServer(db2)
  // AdalKeep.exe finding its PC at a new address: the check says yes and lets nothing in.
  const chk = await pc2.call('POST', '/api/login/check', { token: JSON.parse(kept).token }, { ip: '192.168.1.40' })
  assert.deepEqual(chk.data, { ok: true }); assert.equal(chk.data.key, undefined)
  const r = await win.resume(postOf(pc2, { ip: '192.168.1.40' }), 'Desk 3')
  assert.ok(r.key)
  assert.equal((await pc2.call('GET', '/api/profiles', null, { key: r.key, ip: '192.168.1.40' })).status, 200)
  await pc2.close(); await db2.destroy()
})

test('only Log out signs out: a PC that is off, says no or fails never takes the sign-in away', async () => {
  mem.clear()
  const { key } = await win.signIn(postOf(pc), { username: 'hana', password: 'hana-pass-1' })
  const refuse = (status) => async () => { throw Object.assign(new Error('no'), { response: { status, data: {} } }) }
  for (const post of [down, refuse(401), refuse(403), refuse(409), refuse(500), refuse(503)]) {
    assert.equal((await win.resume(post)).away, true)
    assert.equal(win.savedLogin()?.username, 'Hana')
  }
  await win.logOut(postOf(pc, { key }))
  assert.equal(win.savedLogin(), null)
  assert.equal((await pc.call('GET', '/api/profiles', null, { key })).status, 401)   // its door key is off the list too
})

test('Adal Keep Admin turns a user off: no sign-in, no kept sign-in; a new password and on again works', async () => {
  // The pretend Supabase: keep_users as keep-users.sql keeps it (Admin hashes in Postgres: $2a$).
  const AG = '11111111-1111-1111-1111-111111111111'
  const keep_users = [{ username: 'zed', agency_id: '22222222-2222-2222-2222-222222222222', pass_hash: await bcrypt.hash('x', 4), made_by: 'pc' }]
  const adminSet = async ({ username, password, disabled, name }) => {
    let r = keep_users.find(u => u.username === username)
    if (!r) keep_users.push(r = { username, agency_id: AG })
    if (password) r.pass_hash = await bcrypt.hash(password, 6)
    if (typeof disabled === 'boolean') r.disabled = disabled
    if (name) r.name = name
    r.made_by = 'admin'
  }
  const call = async (method, p, body) => {
    if (method === 'GET' && p.startsWith('/rest/v1/keep_users?')) return keep_users.filter(u => u.agency_id === AG && u.made_by === 'admin')
    if (p === '/rest/v1/rpc/keep_publish_users') {
      const taken = []
      for (const u of body.p_users) {
        const r = keep_users.find(x => x.username === u.username)
        if (r && r.agency_id !== AG) { taken.push(u.username); continue }
        if (r) Object.assign(r, { pass_hash: u.pass_hash, disabled: u.disabled, made_by: 'pc' })
        else keep_users.push({ ...u, agency_id: AG, made_by: 'pc' })
      }
      return taken
    }
    throw new Error('not here: ' + p)
  }
  mem.clear()
  await win.signIn(postOf(pc), { username: 'hana', password: 'hana-pass-1' })
  await db('users').insert({ username: 'zed', password: await bcrypt.hash('z', 4), name: 'Zed', role: 'employee' })
  assert.deepEqual(await publishUsers(db, call), ['zed'])   // another agency has "zed": said, not taken over
  assert.equal(keep_users.find(u => u.username === 'hana').agency_id, AG)

  await adminSet({ username: 'hana', disabled: true })
  assert.equal(await takeAdminChanges(db, call, AG), 1)
  assert.equal((await pc.call('POST', '/api/login', { username: 'hana', password: 'hana-pass-1' }, { ip: '192.168.1.50' })).status, 401)
  assert.equal((await pc.call('POST', '/api/login/token', { token: win.savedLogin().token }, { ip: '192.168.1.50' })).status, 401)
  assert.equal(win.savedLogin().username, 'Hana')   // the window itself keeps it (it only shows "not reachable")
  assert.equal((await pc.call('POST', '/api/login/check', { token: win.savedLogin().token }, { ip: '192.168.1.50' })).data.ok, false)

  await adminSet({ username: 'hana', password: 'new-pass-22', disabled: false })
  await takeAdminChanges(db, call, AG)
  await publishUsers(db, call)
  assert.equal(keep_users.find(u => u.username === 'hana').made_by, 'pc')   // taken in: not again next round
  assert.equal((await pc.call('POST', '/api/login', { username: 'hana', password: 'hana-pass-1' }, { ip: '192.168.1.51' })).status, 401)
  assert.equal((await pc.call('POST', '/api/login', { username: 'hana', password: 'new-pass-22' }, { ip: '192.168.1.51' })).status, 200)
  // The kept sign-in survives a new password (only off, or Log out, stops it).
  assert.equal((await pc.call('POST', '/api/login/token', { token: win.savedLogin().token }, { ip: '192.168.1.51' })).status, 200)

  // A sign-in Admin made for an agency that had none: a new user on the PC.
  await adminSet({ username: 'owner1', password: 'owner-pass-1', name: 'The owner' })
  await takeAdminChanges(db, call, AG)
  assert.equal((await pc.call('POST', '/api/login', { username: 'owner1', password: 'owner-pass-1' }, { ip: '192.168.1.52' })).status, 200)
})

test('after the update, a window that is in sets its username and password once (nobody locked out); never one that is not in', async () => {
  const db3 = await agencyDb()
  const pc3 = await pcServer(db3)
  assert.equal((await pc3.call('GET', '/api/login/state', null, { ip: '127.0.0.1' })).data.accounts, false)
  assert.equal((await pc3.call('POST', '/api/login/first', { username: 'boss', password: 'boss-pass' }, { ip: '192.168.1.60' })).status, 401)   // not in: the gate
  const r = await pc3.call('POST', '/api/login/first', { username: 'boss', password: 'boss-pass' }, { ip: '127.0.0.1' })
  assert.equal(r.status, 200); assert.ok(r.data.token)
  // Asked once of a window that is in: a username the agency has needs its own password; a new one is made.
  assert.equal((await pc3.call('POST', '/api/login/first', { username: 'boss', password: 'other' }, { ip: '127.0.0.1' })).status, 401)
  assert.equal((await pc3.call('POST', '/api/login/first', { username: 'boss', password: 'boss-pass' }, { ip: '127.0.0.1' })).status, 200)
  assert.equal((await pc3.call('POST', '/api/login/first', { username: 'boss2', password: 'boss-pass2' }, { ip: '127.0.0.1' })).status, 200)
  assert.equal((await pc3.call('POST', '/api/login', { username: 'boss', password: 'boss-pass' }, { ip: '192.168.1.61' })).status, 200)
  await pc3.close(); await db3.destroy()
})

test('off: ADAL_USER_LOGIN=0 — the old 5-digit page', async () => {
  process.env.ADAL_USER_LOGIN = '0'
  try {
    assert.deepEqual((await pc.call('GET', '/api/login/state')).data, { on: false })
    assert.equal((await pc.call('POST', '/api/login', { username: 'hana', password: 'new-pass-22' }, { ip: '192.168.1.70' })).status, 404)
  } finally { delete process.env.ADAL_USER_LOGIN }
  mem.set('adal_user_login', '0')
  assert.equal(win.userLoginOn(), false)
  mem.delete('adal_user_login')
})
