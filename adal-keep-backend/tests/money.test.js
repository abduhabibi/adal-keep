// Money per girl (the owner, 2026-12-03): costs, what the agent paid, profit per currency; only a role with
// "see money" sees or changes it (Admin always, Office not until the toggle is on); the kinds can be edited;
// a line is put away, never wiped; off (ADAL_MONEY=0) → 404 and no toggle.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

process.env.ACCOUNT_VAULT_KEY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vault-')), 'k')
const { default: express } = await import('express')
const { default: knex } = await import('knex')
const { ensureTenancySchema } = await import('../src/services/tenancy.js')
const { staffGuard, listRoles, staffToken, ensureStaffRoles, PERMS } = await import('../src/services/staffRoles.js')
const { default: moneyRouter } = await import('../src/routes/money.js')
const M = await import('../src/services/money.js')

let db, server, base
const call = async (method, p, { as, body } = {}) => {
  const headers = { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Chrome' }
  if (as) headers['x-adal-staff'] = staffToken(await db('users').where({ name: as }).first())
  const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined })
  return { s: r.status, d: await r.json().catch(() => null) }
}
before(async () => {
  db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await ensureTenancySchema(db)
  await db.schema.createTable('settings', t => { t.string('key'); t.text('value'); t.timestamps(true, true) })
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name'); t.string('passport_number') })
  await db('companies').insert({ name: 'Test agency' })
  await ensureStaffRoles(db)
  const office = (await listRoles(db)).find(r => r.preset === 'office').id
  await db('users').insert([{ name: 'Abebe', username: 'abebe', role: 'employee', company_id: 1 }, { name: 'Sara', username: 'sara', role: 'employee', company_id: 1, role_id: office }])
  await (await import('../src/migrations/075_girl_money.js')).up(db)
  await db('profiles').insert([{ id: 1, full_name: 'Amina Ali', passport_number: 'EP1' }, { id: 2, full_name: 'Bethel Kebede', passport_number: 'EP2' }])
  const app = express(); app.use(express.json()); app.locals.db = db
  app.use('/api', staffGuard); app.use('/api', moneyRouter)
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`
})
after(async () => { server?.close(); await db.destroy() })

test('"see money" is a role toggle; Admin may, Office may not until it is on', async () => {
  assert.ok(PERMS.see_money)
  assert.deepEqual((await call('GET', '/money/me', { as: 'Abebe' })).d, { on: true, may: true })
  assert.deepEqual((await call('GET', '/money/me', { as: 'Sara' })).d, { on: true, may: false })
  assert.equal((await call('GET', '/profiles/1/money', { as: 'Sara' })).s, 403)
  assert.equal((await call('POST', '/profiles/1/money', { as: 'Sara', body: { type_id: 'medical_fee', amount: 5 } })).s, 403)
  assert.equal((await call('GET', '/money/per-girl', { as: 'Sara' })).s, 403)
  // This PC's own window, nobody signed in: the PC's default employee (here the first Admin), as everywhere.
  assert.equal((await call('GET', '/profiles/1/money')).s, 200)
})

test('her costs, what the agent paid and the profit, per currency', async () => {
  for (const [t, a, c] of [['broker_commission', 3000, 'ETB'], ['medical_fee', 2500.5, 'ETB'], ['musaned_fee', '1,200', 'etb'], ['from_agent', 900, 'USD'], ['other_costs', 100, 'USD']]) {
    const r = await call('POST', '/profiles/1/money', { as: 'Abebe', body: { type_id: t, amount: a, currency: c, note: 'n' } })
    assert.equal(r.s, 200, JSON.stringify(r.d))
  }
  const r = await call('GET', '/profiles/1/money', { as: 'Abebe' })
  assert.equal(r.d.lines.length, 5)
  assert.equal(r.d.lines[0].by, 'Abebe')
  assert.deepEqual(r.d.totals, { ETB: { cost: 6700.5, income: 0, profit: -6700.5 }, USD: { cost: 100, income: 900, profit: 800 } })
  assert.equal((await call('POST', '/profiles/1/money', { as: 'Abebe', body: { type_id: 'medical_fee', amount: -4 } })).s, 400)
  assert.equal((await call('POST', '/profiles/1/money', { as: 'Abebe', body: { type_id: 'nope', amount: 4 } })).s, 400)
  assert.equal((await call('POST', '/profiles/99/money', { as: 'Abebe', body: { type_id: 'medical_fee', amount: 4 } })).s, 404)
})

test('a line put away leaves the totals, stays in the database', async () => {
  const line = (await call('GET', '/profiles/1/money', { as: 'Abebe' })).d.lines.find(l => l.type_id === 'other_costs')
  assert.equal((await call('DELETE', `/money/lines/${line.id}`, { as: 'Abebe' })).s, 200)
  assert.deepEqual((await call('GET', '/profiles/1/money', { as: 'Abebe' })).d.totals.USD, { cost: 0, income: 900, profit: 900 })
  assert.ok((await db('money_lines').where('id', line.id).first()).deleted_at)
})

test('the kinds can be renamed, added and put away; Office with the toggle on may too', async () => {
  assert.equal((await call('PATCH', '/money/types/other_costs', { as: 'Abebe', body: { name: 'Transport' } })).d.name, 'Transport')
  const n = await call('POST', '/money/types', { as: 'Abebe', body: { name: 'Training', kind: 'cost' } })
  assert.equal(n.s, 200); assert.equal(n.d.kind, 'cost')
  await call('PATCH', `/money/types/${n.d.id}`, { as: 'Abebe', body: { active: false } })
  assert.ok(!(await call('GET', '/money/types', { as: 'Abebe' })).d.some(t => t.name === 'Training'))
  assert.ok((await call('GET', '/money/types?all=1', { as: 'Abebe' })).d.some(t => t.name === 'Training'))
  const office = (await listRoles(db)).find(r => r.preset === 'office')
  await db('staff_roles').where('id', office.id).update({ perms: JSON.stringify({ ...office.perms, see_money: true }) })
  assert.equal((await call('GET', '/profiles/1/money', { as: 'Sara' })).s, 200)
})

test('every girl\'s totals in one go, by day', async () => {
  await call('POST', '/profiles/2/money', { as: 'Abebe', body: { type_id: 'from_agent', amount: 1000, currency: 'USD', day: '2026-01-05' } })
  const all = (await call('GET', '/money/per-girl', { as: 'Abebe' })).d
  assert.deepEqual(all.map(g => g.full_name).sort(), ['Amina Ali', 'Bethel Kebede'])
  const jan = (await call('GET', '/money/per-girl?from=2026-01-01&to=2026-01-31', { as: 'Abebe' })).d
  assert.deepEqual(jan.map(g => [g.full_name, g.totals.USD.profit]), [['Bethel Kebede', 1000]])
})

test('off (ADAL_MONEY=0): 404, nothing shown', async () => {
  process.env.ADAL_MONEY = '0'
  try {
    assert.deepEqual((await call('GET', '/money/me', { as: 'Abebe' })).d, { on: false, may: false })
    assert.equal((await call('GET', '/profiles/1/money', { as: 'Abebe' })).s, 404)
  } finally { delete process.env.ADAL_MONEY }
})
