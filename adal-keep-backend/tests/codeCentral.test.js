// One Adal number for every agency (codeRouter.js central part + adal-admin/supabase/code-router.sql): two agencies'
// PCs publish their waits, one phone hands in codes, each agency gets its own code only — on a real Postgres
// standing in for Supabase (its row rules as written). Needs a Postgres: ADAL_TEST_PG="-h <socket dir> -p <port>
// -U postgres" (skipped without it).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'child_process'
import path from 'path'
import { fileURLToPath } from 'url'
import knex from 'knex'

const PG = process.env.ADAL_TEST_PG
const R = await import('../src/services/codeRouter.js')
const SQL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../adal-admin/supabase/tests')
const A = 'aaaaaaaa-0000-0000-0000-000000000000', B = 'bbbbbbbb-0000-0000-0000-000000000000', PHONE = '99999999-0000-0000-0000-000000000000'

const psql = (sql, db = 'tc') => execFileSync('psql', [...PG.split(' '), '-d', db, '-qtA', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim()
const lit = (v) => v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`
const as = (uid, sql) => psql(`set role authenticated; select set_config('request.uid', '${uid}', false); ${sql}`).split('\n').pop()

// Supabase's REST, as the PCs call it, on the stand-in (each PC signed in as its agency).
const cloud = async (db, method, p, body) => {
  const u = db.__agency
  if (method === 'POST' && p.startsWith('/rest/v1/adal_code_waits')) {
    for (const r of body) as(u, `insert into adal_code_waits (wait_key, site, account, masked, run_id, pc, since) values (${lit(r.wait_key)}, ${lit(r.site)}, ${lit(r.account)}, ${lit(r.masked)}, ${r.run_id ?? 'null'}, ${lit(r.pc)}, ${lit(r.since)}) on conflict (agency_id, wait_key) do nothing`)
    return null
  }
  if (method === 'DELETE' && p.startsWith('/rest/v1/adal_code_waits?wait_key=eq.')) { as(u, `delete from adal_code_waits where wait_key = ${lit(decodeURIComponent(p.split('eq.')[1]))}`); return null }
  if (method === 'GET' && p.startsWith('/rest/v1/adal_code_deliveries?pc=eq.')) {
    const pc = decodeURIComponent(p.split('eq.')[1].split('&')[0])
    return JSON.parse(as(u, `select coalesce(jsonb_agg(d), '[]'::jsonb) from (select id, wait_key, site, account, run_id, code from adal_code_deliveries where pc = ${lit(pc)} order by id) d`))
  }
  if (method === 'DELETE' && p.startsWith('/rest/v1/adal_code_deliveries?id=eq.')) { as(u, `delete from adal_code_deliveries where id = ${Number(p.split('eq.')[1])}`); return null }
  if (method === 'POST' && p === '/rest/v1/rpc/adal_code_site_busy') return as(u, `select adal_code_site_busy(${lit(body.p_site)}, ${lit(body.p_key)})`) === 't'
  throw new Error(`not in the stand-in: ${method} ${p}`)
}
// The Adal codes phone (SmsCodeReceiver.route): the code, the site's name, sender, SIM, its number, the time.
const phone = ({ code, site, sender = '', sim = 1, number = '' }) => as(PHONE, `select adal_route_code(${lit(code)}, ${lit(sender)}, ${lit(site)}, ${sim}, now(), ${lit(number)})`)

const pcDb = async (agency) => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 } })
  await db.schema.createTable('settings', t => { t.string('key').primary(); t.text('value') })
  await db.schema.createTable('tasks', t => { t.increments('id'); t.string('type'); t.string('title'); t.text('description'); t.string('status'); t.integer('profile_id'); t.integer('assigned_to'); t.boolean('is_ai_created'); t.string('created_at'); t.text('payload') })
  db.__agency = agency
  return db
}

test('one Adal number, two agencies at once: each gets its own code only, nothing typed, nothing guessed', { skip: !PG && 'no Postgres (ADAL_TEST_PG)' }, async (t) => {
  psql('drop database if exists tc', 'postgres'); psql('create database tc', 'postgres')
  execFileSync('psql', [...PG.split(' '), '-d', 'tc', '-q', '-v', 'ON_ERROR_STOP=1', '-f', path.join(SQL_DIR, 'code-router.setup.sql')], { encoding: 'utf8' })
  R._reset(); R._resetCentral(); R._setCloudForTest(cloud)
  const dbA = await pcDb(A), dbB = await pcDb(B)
  t.after(() => Promise.all([dbA.destroy(), dbB.destroy()]))

  // Agency A's robot (DESKTOP-1ACAO6S) at LMIS's code page; agency B's (PC-B) at LMIS and Tasheer.
  await R.requestCode(dbA, { account: 'nuzla', site: 'lmis', masked: '+2519****0111', run: 1, pc: 'DESKTOP-1ACAO6S' })
  // B's LMIS sign-in: one queue a site across agencies — it waits while A's waits.
  await R.centralRound(dbA, { pc: 'DESKTOP-1ACAO6S' })
  assert.equal(await R.siteBusy(dbB, 'lmis'), true, 'B\'s LMIS sign-in is held while A\'s waits')
  assert.equal(await R.siteBusy(dbB, 'tasheer'), false)
  await R.requestCode(dbB, { account: 'ZAD', site: 'lmis', masked: '+2519****0222', run: 2, pc: 'PC-B' })
  await R.requestCode(dbB, { account: 'Zad T', site: 'tasheer', run: 3, pc: 'PC-B' })
  await R.centralRound(dbB, { pc: 'PC-B' })
  // B sees only its own waits.
  assert.equal(as(B, 'select count(*) from adal_code_waits'), '2')

  // The phone: B's LMIS by the SIM's number, then A's, then B's Tasheer (two sites at once).
  assert.equal(phone({ code: '482913', site: 'lmis', sender: 'LMIS', sim: 2, number: '0911000222' }), 'delivered')
  assert.equal(phone({ code: '111111', site: 'lmis', sender: 'LMIS' }), 'delivered')
  assert.equal(phone({ code: '5555', site: 'tasheer', sender: 'Tasheer' }), 'delivered')
  // A late text: nobody waits.
  assert.match(phone({ code: '777777', site: 'lmis', sender: 'LMIS' }), /^loose/)

  const shown = []
  const deliver = (agency) => (a, line) => { shown.push([agency, line]); return true }
  assert.equal((await R.centralRound(dbA, { pc: 'DESKTOP-1ACAO6S', deliver: deliver('A') })).shown, 1)
  assert.equal((await R.centralRound(dbB, { pc: 'PC-B', deliver: deliver('B') })).shown, 2)
  assert.deepEqual(shown.sort(), [['A', 'LMIS · nuzla · code 111111'], ['B', 'LMIS · ZAD · code 482913'], ['B', 'Tasheer · Zad T · code 5555']])
  // Given back: no waits left here or at Adal; each delivery taken; the late text only Adal sees.
  assert.equal((await R.waiting(dbA)).length + (await R.waiting(dbB)).length, 0)
  assert.equal(psql('select count(*) from adal_code_waits') + psql('select count(*) from adal_code_deliveries'), '00')
  assert.equal(as(A, 'select count(*) from adal_code_loose'), '0')
  assert.equal(psql('select count(*) from adal_code_loose'), '1')
})

test('off: ADAL_CODE_CENTRAL=0 — nothing goes to Adal', async () => {
  process.env.ADAL_CODE_CENTRAL = '0'
  let called = 0
  R._setCloudForTest(async () => { called++ })
  assert.deepEqual(await R.centralRound(null), { skipped: true })
  assert.equal(await R.centralBusy({}, 'lmis'), false)
  assert.equal(called, 0)
  delete process.env.ADAL_CODE_CENTRAL
})

test('a text for agency A: shown on A\'s two PCs and its phone, never on B', { skip: !PG && 'no Postgres (ADAL_TEST_PG)' }, async (t) => {
  psql('drop database if exists tc', 'postgres'); psql('create database tc', 'postgres')
  execFileSync('psql', [...PG.split(' '), '-d', 'tc', '-q', '-v', 'ON_ERROR_STOP=1', '-f', path.join(SQL_DIR, 'code-router.setup.sql')], { encoding: 'utf8' })
  R._reset(); R._resetCentral(); R._setCloudForTest(cloud)
  const { LOCAL } = await import('../src/services/sync/tables.js')
  // A has two PCs (A1, A2: one agency copy each, the same agency) and a phone; B one PC.
  const a1 = await pcDb(A), a2 = await pcDb(A), b1 = await pcDb(B)
  t.after(() => Promise.all([a1.destroy(), a2.destroy(), b1.destroy()]))
  await R.requestCode(a1, { account: 'nuzla', site: 'lmis', masked: '+2519****0111', run: 7, pc: 'A1' })
  await R.centralRound(a1, { pc: 'A1' })
  assert.equal(phone({ code: '424242', site: 'lmis', sender: 'LMIS' }), 'delivered')
  // A's phone (keep_agency → A) reads it while it waits; B's PC and B reads nothing.
  assert.equal(as('a0a0a0a0-0000-0000-0000-000000000000', 'select count(*) from adal_code_deliveries'), '1', 'A\'s phone sees A\'s code')
  assert.equal(as(B, 'select count(*) from adal_code_deliveries'), '0', 'B never')
  assert.equal((await R.centralRound(b1, { pc: 'PC-B' })).shown, 0)
  // A1 shows it (the notice feed: the toast on every PC's window of A, the 🔔 list, the phone push) …
  assert.equal((await R.centralRound(a1, { pc: 'A1' })).shown, 1)
  const notice = await a1('tasks').first()
  assert.equal(notice.title, '🔑 LMIS · nuzla · code 424242'); assert.match(notice.description, /^chosen\|0\|CODE lmis /)
  // … and A2 gets the same row by the agency's copying (tasks is copied between an agency's PCs, never across agencies).
  assert.equal(LOCAL.has('tasks'), false, 'the notice row is copied to the agency\'s PCs')
  await a2('tasks').insert(notice)   // (what the sync engine does with A1's new row)
  assert.equal((await a2('tasks').where('description', 'like', 'chosen|%').first()).title, '🔑 LMIS · nuzla · code 424242')
  assert.equal(await b1('tasks').count({ c: '*' }).first().then(r => Number(r.c)), 0, 'B\'s PC: nothing')
})
