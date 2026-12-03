/**
 * employeeStaysSignedIn.test.js — an employee stays signed in on a PC until Logout (the owner, 2026-12-03): signed in, the
 * server ended and started again (a new process, as after a PC restart or an update), a window with empty storage
 * (another address) asks the PC and gets her back with a key that works; Logout forgets it; another computer's window
 * is not this PC's; idle sign-out's default is "never"; ADAL_STAY_SIGNED_IN=0: nothing kept.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'
import knex from 'knex'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stay-signed-in-'))
const ENV = { ...process.env, SQLITE_PATH: path.join(tmp, 'db.sqlite'), ADAL_SIGNED_IN_FILE: path.join(tmp, 'signed-in.json'), ACCOUNT_VAULT_KEY: path.join(tmp, 'vault.key') }

function start(env = ENV) {
  return new Promise((ok, bad) => {
    const p = spawn(process.execPath, [path.join(HERE, 'helpers', 'employeesServer.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    p.stdout.on('data', d => { out += d; const m = out.match(/port (\d+)/); if (m) ok({ p, url: `http://127.0.0.1:${m[1]}/api/employees`, stop: () => new Promise(r => { p.on('exit', r); p.kill() }) }) })
    p.stderr.on('data', d => { out += d })
    p.on('exit', c => bad(new Error(`server ended (${c}): ${out}`)))
  })
}
const json = async (r) => ({ status: r.status, body: await r.json() })

test('signed in, the server restarted, a window with empty storage: still her, until Logout', async () => {
  let s = await start()
  const db = knex({ client: 'sqlite3', connection: { filename: ENV.SQLITE_PATH }, useNullAsDefault: true })
  try {
    await db('users').insert({ id: 5, name: 'Yusra', username: 'yusra', role: 'employee' })
    const login = await json(await fetch(`${s.url}/device-login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ employeeId: 5, deviceSerial: 'win-a' }) }))
    assert.equal(login.body.user.id, 5)
    await s.stop()
    s = await start()                                                   // the PC restarted: a new server process
    const back = await json(await fetch(`${s.url}/still-signed-in`))
    assert.equal(back.body.user?.id, 5); assert.equal(back.body.user.name, 'Yusra')
    const { verifyToken } = await import('../src/services/tenancy.js')
    assert.equal(verifyToken(back.body.user.staff_token)?.staff, 5)   // a key the server takes
    // Another computer's window (forwarded) is not this PC's sign-in.
    assert.equal((await json(await fetch(`${s.url}/still-signed-in`, { headers: { 'x-forwarded-for': '192.168.1.9' } }))).body.user, null)
    await fetch(`${s.url}/device-logout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceSerial: 'win-a' }) })
    await s.stop()
    s = await start()
    assert.equal((await json(await fetch(`${s.url}/still-signed-in`))).body.user, null)   // Logout lasts too
  } finally { await s.stop().catch(() => {}); await db.destroy() }
})

test('a sign-in turned off or the employee deleted: not brought back; switched off: nothing kept', async () => {
  const S = await import('../src/services/staySignedIn.js')
  process.env.ADAL_SIGNED_IN_FILE = path.join(tmp, 'b.json')
  const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } }
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  try {
    await db.raw('create table users (id integer primary key, name text, login_disabled boolean)')
    await db('users').insert({ id: 1, name: 'A', login_disabled: 1 })
    S.remember(req, { id: 1 }); assert.equal(await S.stillSignedIn(db, req), null)
    S.remember(req, { id: 2 }); assert.equal(await S.stillSignedIn(db, req), null)
    assert.equal(S.whoOf({ headers: { 'x-adal-phone': '1' }, socket: { remoteAddress: '127.0.0.1' } }), null)
    assert.equal(S.whoOf({ headers: {}, pcAccess: { id: 3 }, socket: { remoteAddress: '192.168.1.5' } }), 'pc:3')
    process.env.ADAL_STAY_SIGNED_IN = '0'
    await db('users').insert({ id: 4, name: 'B' })
    S.remember(req, { id: 4 }); assert.equal(await S.stillSignedIn(db, req), null)
  } finally { delete process.env.ADAL_STAY_SIGNED_IN; delete process.env.ADAL_SIGNED_IN_FILE; await db.destroy() }
})

test('idle sign-out: "never" unless minutes are set; the old 30 with ADAL_IDLE_NEVER_DEFAULT=0', async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  try {
    await db.raw('create table settings (key text, value text, created_at text, updated_at text)')
    const { idleMinutes } = await import('../src/routes/idleSignOut.js')
    assert.equal(await idleMinutes(db), 0)
    await db('settings').insert({ key: 'idle_signout_minutes', value: '15' })
    assert.equal(await idleMinutes(db), 15)
  } finally { await db.destroy() }
  const p = spawn(process.execPath, ['--input-type=module', '-e', "const k=(await import('knex')).default({client:'sqlite3',connection:{filename:':memory:'},useNullAsDefault:true});await k.raw('create table settings (key text, value text)');console.log(await (await import('./src/routes/idleSignOut.js')).idleMinutes(k));await k.destroy()"],
    { cwd: path.join(HERE, '..'), env: { ...process.env, ADAL_IDLE_NEVER_DEFAULT: '0' } })
  let out = ''; p.stdout.on('data', d => { out += d })
  await new Promise(r => p.on('exit', r))
  assert.equal(out.trim(), '30')
})
