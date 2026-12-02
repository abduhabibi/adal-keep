// The employee sign-in on the phone (2026-12-02): her own password, checked by the PC (or online when it is off);
// the phone then works as her, not as the PC's person; nothing on the PC changes; off: ADAL_PHONE_STAFF=0.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'http'
import express from 'express'
import knex from 'knex'
import bcrypt from 'bcryptjs'

process.env.SUPABASE_URL = ''; process.env.SUPABASE_ANON_KEY = ''
const mem = new Map()
globalThis.localStorage = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) }
const { default: router } = await import('../src/routes/phoneStaff.js')
const { whoIsAsking } = await import('../src/services/staffRoles.js')
const lib = await import('../../adal-keep-frontend/src/lib/phoneStaff.js')

let db, base, srv
test.before(async () => {
  db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('users', t => { t.increments('id'); t.string('username'); t.string('password'); t.string('name'); t.string('role'); t.boolean('pin_set'); t.boolean('login_disabled'); t.integer('role_id'); t.string('updated_at') })
  await db.schema.createTable('settings', t => { t.increments('id'); t.string('key'); t.text('value') })
  await db('users').insert([{ id: 7, username: 'hana', password: await bcrypt.hash('hana-pass-1', 6), name: 'Hana', role: 'employee', pin_set: true },
    { id: 8, username: 'sara', password: await bcrypt.hash('sara-pass-1', 6), name: 'Sara', role: 'employee', pin_set: true }])
  await db('settings').insert({ key: 'active_employee_id', value: '8' })
  const app = express(); app.use(express.json()); app.locals.db = db; app.use('/api', router)
  srv = http.createServer(app); await new Promise(r => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${srv.address().port}`
})
test.after(async () => { srv.closeAllConnections(); await new Promise(r => srv.close(r)); await db.destroy() })
const post = async (p, body) => {
  const r = await fetch(base + '/api' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(data.error || r.status), { response: { status: r.status, data } })
  return { data }
}
const hana = { id: 7, username: 'hana', name: 'Hana' }

test('PC on: her own password signs her in on the phone, with her key; a wrong one does not', async () => {
  await assert.rejects(lib.phoneSignIn(hana, 'nope', { pcLive: () => true, post }), e => e.response.data.needs_password)
  const u = await lib.phoneSignIn(hana, 'hana-pass-1', { pcLive: () => true, post })
  assert.equal(u.name, 'Hana'); assert.ok(u.staff_token); assert.equal(u.on_phone, true)
  // Nothing changed on the PC: its own signed-in person is still Sara.
  assert.equal((await db('settings').where({ key: 'active_employee_id' }).first()).value, '8')
  // The phone's calls now work as Hana, not as the PC's person.
  mem.set('adal_active_employee', JSON.stringify(u))
  const key = lib.phoneStaffKey()
  const req = { headers: { 'x-adal-phone': '1', 'x-adal-phone-staff': key }, socket: { remoteAddress: '127.0.0.1' } }
  const w = await whoIsAsking(db, req)
  assert.deepEqual([w.kind, w.user?.id], ['staff', 7])
})

test('PC off: her password is checked online (keep_employee_login); she is signed in by name', async () => {
  const asked = []
  const rpc = async (name, body) => { asked.push([name, body.p_username]); if (body.p_password !== 'hana-pass-1') throw new Error('Wrong password.'); return { username: 'hana', name: 'Hana' } }
  await assert.rejects(lib.phoneSignIn(hana, 'bad', { pcLive: () => false, rpc }), e => e.response.data.needs_password)
  await assert.rejects(lib.phoneSignIn(hana, '', { pcLive: () => false, rpc }), e => e.response.data.needs_password)
  const u = await lib.phoneSignIn(hana, 'hana-pass-1', { pcLive: () => false, rpc })
  assert.deepEqual([u.name, u.offline_checked, u.staff_token], ['Hana', true, undefined])
  assert.deepEqual(asked.at(-1), ['keep_employee_login', 'hana'])
})

test('off: ADAL_PHONE_STAFF=0 on the PC and adal-off "phonestaff" on the phone — as before', async () => {
  process.env.ADAL_PHONE_STAFF = '0'
  try {
    await assert.rejects(post('/phone-staff/login', { employeeId: 7, password: 'hana-pass-1' }), e => e.response.status === 404)
    const w = await whoIsAsking(db, { headers: { 'x-adal-phone': '1', 'x-adal-phone-staff': lib.phoneStaffKey() }, socket: { remoteAddress: '127.0.0.1' } })
    assert.notEqual(w.user?.id, 7)   // the phone works as the PC's person again
  } finally { delete process.env.ADAL_PHONE_STAFF }
  mem.set('adal-off', 'phonestaff')
  assert.equal(lib.phoneStaffOn(), false); assert.equal(lib.phoneStaffKey(), '')
  mem.delete('adal-off')
})
