// The reports page and Excel in/out (the owner, 2026-12-03, #15 #16): stages per month, per broker, per agent,
// days per step, money only for a role that may; any list to .xlsx; bulk import — a preview that saves nothing,
// duplicates (here already, twice in the file) and bad lines shown, the confirm adds only the fine new ones;
// a file LibreOffice saved; off switches → 404.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

process.env.ACCOUNT_VAULT_KEY = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vault-')), 'k')
const { default: express } = await import('express')
const { default: knex } = await import('knex')
const { ensureTenancySchema } = await import('../src/services/tenancy.js')
const { staffGuard, listRoles, staffToken, ensureStaffRoles } = await import('../src/services/staffRoles.js')
const { default: router } = await import('../src/routes/reportsExcel.js')
const { writeXlsx, readXlsx } = await import('../src/services/xlsx.js')
const M = await import('../src/services/money.js')

let db, server, base
const call = async (method, p, { as = 'Abebe', body, raw } = {}) => {
  const headers = { 'user-agent': 'Mozilla/5.0 Chrome', 'content-type': raw ? 'application/octet-stream' : 'application/json' }
  if (as) headers['x-adal-staff'] = staffToken(await db('users').where({ name: as }).first())
  const r = await fetch(base + p, { method, headers, body: raw || (body ? JSON.stringify(body) : undefined) })
  const ct = r.headers.get('content-type') || ''
  return { s: r.status, d: ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), h: r.headers }
}
const NOW = new Date()
const ym = (back) => { const d = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() - back, 10)); return d.toISOString().slice(0, 10) }
const plus = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10)

before(async () => {
  db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await ensureTenancySchema(db)
  await db.schema.createTable('settings', t => { t.string('key'); t.text('value'); t.timestamps(true, true) })
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name'); t.string('passport_number'); t.string('phone_number'); t.string('date_of_birth'); t.string('gender'); t.string('status'); t.string('nationality'); t.string('created_by'); t.integer('broker_id'); t.string('musaned_pro'); t.string('chosen_at'); t.string('wafid_appt_date'); t.string('tasheer_date'); t.string('created_at'); t.string('updated_at') })
  await db.raw("CREATE UNIQUE INDEX profiles_passport ON profiles (UPPER(TRIM(passport_number))) WHERE TRIM(passport_number) <> ''")
  await db.schema.createTable('brokers', t => { t.increments('id'); t.string('name') })
  await db.schema.createTable('automation_queue', t => { t.increments('id'); t.integer('profile_id'); t.string('workflow_id'); t.string('status'); t.string('finished_at'); t.string('updated_at'); t.string('created_at') })
  await db('companies').insert({ name: 'Test agency' })
  await ensureStaffRoles(db)
  const office = (await listRoles(db)).find(r => r.preset === 'office').id
  await db('users').insert([{ name: 'Abebe', username: 'abebe', role: 'employee', company_id: 1 }, { name: 'Sara', username: 'sara', role: 'employee', company_id: 1, role_id: office }])
  await (await import('../src/migrations/075_girl_money.js')).up(db)
  await db('brokers').insert([{ id: 1, name: 'Kedir' }, { id: 2, name: 'Hawa' }])
  const r0 = ym(2), r1 = ym(1)
  await db('profiles').insert([
    { id: 1, full_name: 'Amina', passport_number: 'EP1', broker_id: 1, musaned_pro: 'Riyadh Office', created_at: r0, chosen_at: plus(r0, 20), wafid_appt_date: plus(r0, 30) },
    { id: 2, full_name: 'Beti', passport_number: 'EP2', broker_id: 1, musaned_pro: 'Riyadh Office', created_at: r0, chosen_at: plus(r0, 10) },
    { id: 3, full_name: 'Chaltu', passport_number: 'EP3', broker_id: 2, created_at: r1 },
  ])
  await db('automation_queue').insert([
    { profile_id: 1, workflow_id: 'musaned_add_candidate', status: 'done', finished_at: plus(r0, 4) },
    { profile_id: 1, workflow_id: 'musaned_add_candidate', status: 'done', finished_at: plus(r0, 9) },   // the first one counts
    { profile_id: 2, workflow_id: 'musaned_add_candidate', status: 'done', finished_at: plus(r0, 2) },
    { profile_id: 3, workflow_id: 'musaned_add_candidate', status: 'failed', finished_at: plus(r1, 1) },
  ])
  await M.addLine(db, 1, { type_id: 'from_agent', amount: 1000, currency: 'USD' })
  await M.addLine(db, 1, { type_id: 'medical_fee', amount: 100, currency: 'USD' })
  const app = express(); app.use(express.json()); app.locals.db = db
  app.use('/api', staffGuard); app.use('/api', router)
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`
})
after(async () => { server?.close(); await db.destroy() })

test('reports: stages month by month, per broker, per agent, days per step', async () => {
  const r = await call('GET', '/reports/summary?months=6')
  assert.equal(r.s, 200, JSON.stringify(r.d))
  const { months, per_month, per_broker, per_agent, step_days } = r.d
  assert.equal(months.length, 6); assert.equal(months.at(-1), NOW.toISOString().slice(0, 7))
  const row = (k) => per_month.find(s => s.key === k).counts
  assert.equal(row('registered').reduce((a, b) => a + b), 3)
  assert.equal(row('registered')[3], 2); assert.equal(row('registered')[4], 1)
  assert.equal(row('musaned').reduce((a, b) => a + b), 2, 'a failed run is not on Musaned')
  assert.deepEqual(per_broker.map(b => [b.name, b.girls, b.chosen]), [['Kedir', 2, 2], ['Hawa', 1, 0]])
  assert.deepEqual(per_agent.map(a => [a.name, a.girls]), [['Riyadh Office', 2]])
  assert.deepEqual(step_days[0], { from: 'Registered', to: 'On Musaned', girls: 2, avg_days: 3 })
  assert.deepEqual(step_days[1], { from: 'On Musaned', to: 'Chosen', girls: 2, avg_days: 12 })
})

test('reports: money totals only for a role that may see money', async () => {
  assert.deepEqual((await call('GET', '/reports/summary')).d.money, { USD: { cost: 100, income: 1000, profit: 900, girls: 1 } })
  const s = await call('GET', '/reports/summary', { as: 'Sara' })
  assert.equal(s.s, 200); assert.equal(s.d.money, null)
})

test('any list to Excel', async () => {
  const r = await call('POST', '/excel/export', { body: { name: 'Profiles — list', rows: [['Name', 'Passport'], ['አሚና', 'EP1']] } })
  assert.equal(r.s, 200)
  assert.match(r.h.get('content-disposition'), /Profiles/)
  assert.deepEqual(readXlsx(r.d), [['Name', 'Passport'], ['አሚና', 'EP1']])
  assert.equal((await call('POST', '/excel/export', { body: { rows: [] } })).s, 400)
})

test('import: the preview saves nothing and shows duplicates and bad lines', async () => {
  const file = writeXlsx([{ name: 'x', rows: [
    ['ሙሉ ስም', 'Passport No.', 'Phone', 'Date of birth', 'Gender', 'Broker', 'Shoe size'],
    ['Dinknesh', 'ep 9001', 911223344, '1998-03-04', 'F', 'Kedir', 38],
    ['Again Amina', 'EP1', '', '', '', '', ''],
    ['Dinknesh twice', 'EP9001', '', '', '', '', ''],
    ['', 'EP9002', '', '', '', '', ''],
    ['Bad date', 'EP9003', '', 'yesterday', '', '', ''],
    ['Excel day', 'EP9004', '', 36000, 'female', 'Nobody', ''],
  ] }])
  const before = await db('profiles').count('* as n').first()
  const r = await call('POST', '/excel/import/preview', { raw: file })
  assert.equal(r.s, 200, JSON.stringify(r.d))
  assert.deepEqual(r.d.unknown, ['Shoe size'])
  assert.equal(r.d.ok, 2); assert.equal(r.d.left_out, 4)
  const [d, a, t, noName, bad, xl] = r.d.rows
  assert.deepEqual(d.data, { full_name: 'Dinknesh', passport_number: 'EP9001', phone_number: '0911223344', date_of_birth: '1998-03-04', gender: 'Female', broker: 'Kedir' })
  assert.match(a.problems.join(), /Already here: Amina/); assert.equal(a.duplicate.id, 1)
  assert.match(t.problems.join(), /Same passport as line 2/)
  assert.match(noName.problems.join(), /No name/)
  assert.match(bad.problems.join(), /not a date/)
  assert.equal(xl.data.date_of_birth, '1998-07-24')
  assert.deepEqual(await db('profiles').count('* as n').first(), before, 'nothing saved by the preview')

  const c = await call('POST', '/excel/import/confirm', { body: { rows: r.d.rows } })
  assert.equal(c.s, 200, JSON.stringify(c.d))
  assert.deepEqual(c.d.added.map(x => x.name), ['Dinknesh', 'Excel day'])
  assert.equal(c.d.left.length, 4)
  const dk = await db('profiles').where('passport_number', 'EP9001').first()
  assert.equal(dk.broker_id, 1); assert.equal(dk.created_by, 'Abebe'); assert.equal(dk.status, 'active')
  const again = await call('POST', '/excel/import/confirm', { body: { rows: r.d.rows } })
  assert.equal(again.d.added.length, 0, 'confirming twice adds nobody twice')
})

test('import: a file LibreOffice saved, and a CSV', async () => {
  const lo = await call('POST', '/excel/import/preview', { raw: fs.readFileSync(new URL('./fixtures/import-lo.xlsx', import.meta.url)) })
  assert.equal(lo.s, 200, JSON.stringify(lo.d))
  assert.deepEqual(lo.d.rows.map(r => [r.data.full_name, r.data.passport_number, r.data.phone_number ?? null]), [['አሚና አሊ', 'EP100', '0911000000'], ['Sara Tesfaye', 'EP101', null]])
  const csv = await call('POST', '/excel/import/preview', { raw: Buffer.from('Name,Passport\nHana,EP777\n') })
  assert.equal(csv.d.ok, 1)
  assert.match((await call('POST', '/excel/import/preview', { raw: Buffer.from('Who,What\na,b\n') })).d.error, /Name and Passport/)
})

test('off: ADAL_REPORTS=0 / ADAL_EXCEL=0 → 404', async () => {
  for (const [k, p, o] of [['ADAL_REPORTS', '/reports/summary', {}], ['ADAL_EXCEL', '/excel/export', { body: { rows: [['a']] } }]]) {
    process.env[k] = '0'
    try { assert.equal((await call(o.body ? 'POST' : 'GET', p, o)).s, 404, k) } finally { delete process.env[k] }
  }
})
