// "Recent" on the reports page (the owner, 2026-12-03: "who have done what"): the audit log, the robots' runs and
// the CVs sent on WhatsApp in one list, newest first, in plain words, her name with her id; by employee, by day,
// a page at a time; never a value (only field names, a secret one "hidden"); only a role with "see reports"
// (Admin always, Office not until switched on); off (ADAL_REPORTS_RECENT=0) → 404 and no toggle.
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
const { default: router } = await import('../src/routes/reportsExcel.js')
const { auditWords } = await import('../src/services/recentActivity.js')

let db, server, base
const get = async (p, as = 'Abebe') => {
  const r = await fetch(base + p, { headers: { 'user-agent': 'Mozilla/5.0 Chrome', ...(as ? { 'x-adal-staff': staffToken(await db('users').where({ name: as }).first()) } : {}) } })
  return { s: r.status, d: await r.json() }
}
before(async () => {
  db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await ensureTenancySchema(db)
  await db.schema.createTable('settings', t => { t.string('key'); t.text('value'); t.timestamps(true, true) })
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name') })
  await (await import('../src/migrations/066_data_protection.js')).up(db).catch(() => {})
  if (!(await db.schema.hasTable('audit_log'))) await db.schema.createTable('audit_log', t => { t.increments('id'); t.string('at'); t.string('who'); t.string('from_pc'); t.string('action'); t.string('target_kind'); t.integer('target_id'); t.string('target_name'); t.text('detail') })
  await (await import('../src/migrations/065_run_history.js')).up(db)
  await db.schema.createTable('whatsapp_agents', t => { t.increments('id'); t.string('name') })
  await db.schema.createTable('whatsapp_sends', t => { t.increments('id'); t.integer('profile_id'); t.integer('agent_id'); t.integer('template_id'); t.string('status'); t.string('sent_at'); t.string('sent_by'); t.string('sent_from') })
  await db('companies').insert({ name: 'Test agency' })
  await ensureStaffRoles(db)
  const office = (await listRoles(db)).find(r => r.preset === 'office').id
  await db('users').insert([{ name: 'Abebe', username: 'abebe', role: 'employee', company_id: 1 }, { name: 'Sara', username: 'sara', role: 'employee', company_id: 1, role_id: office }])
  await db('profiles').insert([{ id: 1, full_name: 'Amina Ali' }, { id: 2, full_name: 'Beti Kebede' }])
  await db('whatsapp_agents').insert({ id: 7, name: 'Riyadh Office' })
  await db('audit_log').insert([
    { at: '2026-12-01T08:00:00.000Z', who: 'Sara', action: 'added', target_kind: 'profiles', detail: 'added / did profiles · fields: full_name, passport_number' },
    { at: '2026-12-02T09:00:00.000Z', who: 'Sara', action: 'changed', target_kind: 'profile', target_id: 1, target_name: 'Amina Ali', detail: 'changed profile 1 · fields: passport_number, password (hidden)' },
    { at: '2026-12-02T09:30:00.000Z', who: 'Abebe', action: 'viewed', target_kind: 'profile', target_id: 1, target_name: 'Amina Ali' },
    { at: '2026-12-02T10:00:00.000Z', who: 'Abebe', action: 'added', target_kind: 'profile', target_id: 2, target_name: 'Beti Kebede', detail: 'added / did cv of profile 2' },
    { at: '2026-12-03T07:00:00.000Z', who: 'Abebe', action: 'deleted', target_kind: 'profile', target_id: 2, target_name: 'Beti Kebede', detail: 'deleted profile 2' },
  ])
  await db('run_history').insert([
    { workflow_id: 'musaned_add_candidate', workflow: 'Musaned: add her', site: 'Musaned', profile_id: 1, profile_name: 'Amina Ali', employee: 'Sara', pc: 'Yusra\'s PC', started_at: '2026-12-02T11:00:00.000Z', outcome: 'done' },
    { workflow_id: 'wafid_check', workflow: 'Wafid: check', site: 'Wafid', profile_id: 1, profile_name: 'Amina Ali', employee: null, pc: 'Office PC', started_at: '2026-12-02T12:00:00.000Z', outcome: 'failed', reason: 'site did not answer' },
  ])
  await db('whatsapp_sends').insert([
    { profile_id: 1, agent_id: 7, template_id: 3, status: 'sent', sent_at: '2026-12-02T13:00:00.000Z', sent_by: 'Sara' },
    { profile_id: 1, agent_id: 7, template_id: 3, status: 'failed', sent_at: '2026-12-02T13:05:00.000Z', sent_by: 'Sara' },
  ])
  const app = express(); app.use(express.json()); app.locals.db = db
  app.use('/api', staffGuard); app.use('/api', router)
  server = app.listen(0); base = `http://127.0.0.1:${server.address().port}/api`
})
after(async () => { server?.close(); await db.destroy() })

test('one list, newest first, plain words, who, her name and id', async () => {
  const r = await get('/reports/recent')
  assert.equal(r.s, 200, JSON.stringify(r.d))
  assert.deepEqual(r.d.rows.map(x => [x.who, x.what, x.profile_name]), [
    ['Abebe', 'deleted her', 'Beti Kebede'],
    ['Sara', 'sent her CV to Riyadh Office on WhatsApp', 'Amina Ali'],
    ['robot on Office PC', 'ran by itself: Wafid: check — failed: site did not answer', 'Amina Ali'],
    ['Sara', "ran Musaned: add her (robot on Yusra's PC) — done", 'Amina Ali'],
    ['Abebe', 'made a CV', 'Beti Kebede'],
    ['Sara', 'changed passport, a hidden field', 'Amina Ali'],
    ['Sara', 'added a girl', null],
  ])
  assert.equal(r.d.rows[1].profile_id, 1)
  assert.ok(!JSON.stringify(r.d).includes('password'), 'a secret field is never named')
})

test('by employee, robots alone, by day, a page at a time', async () => {
  assert.deepEqual((await get('/reports/recent?who=Abebe')).d.rows.map(x => x.what), ['deleted her', 'made a CV'])
  assert.deepEqual((await get('/reports/recent?who=__robots__')).d.rows.map(x => x.who), ['robot on Office PC'])
  assert.equal((await get('/reports/recent?day=2026-12-01')).d.rows.length, 1)
  const p1 = (await get('/reports/recent?limit=3')).d
  assert.equal(p1.rows.length, 3); assert.equal(p1.next, p1.rows[2].at)
  const p2 = (await get(`/reports/recent?limit=3&before=${encodeURIComponent(p1.next)}`)).d
  assert.deepEqual(p2.rows.map(x => x.what), ["ran Musaned: add her (robot on Yusra's PC) — done", 'made a CV', 'changed passport, a hidden field'])
  const people = (await get('/reports/recent?people=1')).d.people
  assert.ok(people.includes('Abebe') && people.includes('Sara'))
})

test('only a role with "see reports"; Admin always', async () => {
  assert.ok(PERMS.see_reports)
  assert.equal((await get('/reports/recent', 'Sara')).s, 403)
  const office = (await listRoles(db)).find(r => r.preset === 'office')
  await db('staff_roles').where('id', office.id).update({ perms: JSON.stringify({ ...office.perms, see_reports: true }) })
  assert.equal((await get('/reports/recent', 'Sara')).s, 200)
})

test('plain words for the other kinds', () => {
  assert.equal(auditWords({ action: 'downloaded', target_kind: 'profile', target_id: 1 }), 'downloaded a document')
  assert.equal(auditWords({ action: 'added', target_kind: 'profile', target_id: 1, detail: 'added / did automations of profile 1' }), 'started a robot')
  assert.equal(auditWords({ action: 'changed', target_kind: 'settings', detail: 'changed settings · fields: agency_name' }), 'changed settings (agency name)')
  assert.equal(auditWords({ action: 'erased', target_kind: 'profile', target_id: 1 }), 'erased her data')
})

test('off (ADAL_REPORTS_RECENT=0): 404', async () => {
  process.env.ADAL_REPORTS_RECENT = '0'
  try { assert.equal((await get('/reports/recent')).s, 404) } finally { delete process.env.ADAL_REPORTS_RECENT }
})
