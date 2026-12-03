// The girl tracker (the owner, 2026-12-03): step times, after Wafid + calls, dates that run out, country documents,
// the same girl by name + date of birth, family and consent — each part, and each part switched off.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knexLib from 'knex'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-girls-'))
const G = await import('../src/services/girlTracker.js')
const db = knexLib({ client: 'sqlite3', connection: { filename: path.join(dir, 'db.sqlite') }, useNullAsDefault: true })
let base, srv
before(async () => {
  await db.schema.createTable('profiles', t => { t.increments('id'); t.string('full_name'); t.string('date_of_birth'); t.string('passport_number') })
  await (await import('../src/migrations/024_create_settings_table.js')).up(db)
  await (await import('../src/migrations/075_girl_tracker.js')).up(db)
  await db('profiles').insert([{ id: 1, full_name: 'Amina Ali Hassen', date_of_birth: '1998-04-05', passport_number: 'EP1' }, { id: 2, full_name: 'Sara Bekele', date_of_birth: '2000-01-01', passport_number: 'EP2' }])
  const app = express(); app.use(express.json()); app.locals.db = db; app.use('/api', G.girlRoutes(express))
  await new Promise(ok => { srv = app.listen(0, '127.0.0.1', ok) }); base = `http://127.0.0.1:${srv.address().port}/api`
})
after(async () => { srv?.close(); await db.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })
const call = async (method, p, body, headers = {}) => { const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) }); return { s: r.status, d: await r.json() } }
const off = async (env, fn) => { process.env[env] = '0'; try { await fn() } finally { delete process.env[env] } }

test('(10) step times: a new step starts when first seen, the one before ends; the same step again changes nothing; days per step', async () => {
  assert.equal(await G.seePhases(db, { 1: 'cv', 2: 'musaned' }, '2026-11-20T08:00:00Z'), 2)
  assert.equal(await G.seePhases(db, { 1: 'cv', 2: 'musaned' }, '2026-11-21T08:00:00Z'), 0, 'nothing new')
  assert.equal((await call('POST', '/girls/stages', { phases: { 1: 'musaned' } })).d.started, 1)
  const st = (await call('GET', '/girls/stages')).d
  assert.equal(st.now[2].since, '2026-11-20T08:00:00Z'); assert.equal(st.now[1].stage, 'musaned'); assert.equal(st.days.musaned, 5)
  const hist = (await call('GET', '/girls/1/stages')).d
  assert.deepEqual(hist.map(h => [h.stage, !!h.ended_at]), [['cv', true], ['musaned', false]])
  assert.equal((await call('POST', '/girls/settings/stage-days', { musaned: 10, bad: -1, 'x y': 3 })).d.days.musaned, 10)
  assert.equal((await call('GET', '/girls/stages')).d.days.musaned, 10)
  await off('ADAL_STAGE_TIMES', async () => { assert.equal((await call('GET', '/girls/stages')).s, 404); assert.equal((await call('POST', '/girls/stages', { phases: { 1: 'x' } })).s, 404) })
})

test('(11) after Wafid: steps and dates kept, follow-up calls with who and when', async () => {
  assert.equal((await call('POST', '/girls/1/info', { visa_done: '2026-12-01', flight_date: '2026-12-20', arrival_date: '2026-12-21' })).s, 200)
  assert.equal((await call('GET', '/girls/1/info')).d.arrival_date, '2026-12-21')
  assert.equal((await call('POST', '/girls/1/calls', { note: '' })).s, 400)
  const c = await call('POST', '/girls/1/calls', { note: 'She is well, the family is kind' }, { 'x-adal-who': encodeURIComponent('Yusra') })
  assert.equal(c.d.call.by, 'Yusra')
  assert.equal((await call('GET', '/girls/1/calls')).d.length, 1)
  assert.equal((await call('POST', '/girls/99/info', { visa_done: 'x' })).s, 404)
  await off('ADAL_AFTER_WAFID', async () => {
    assert.equal((await call('GET', '/girls/1/calls')).s, 404)
    assert.equal((await call('POST', '/girls/1/info', { flight_date: '2027-01-01' })).s, 400)
    assert.equal((await call('GET', '/girls/1/info')).d.arrival_date, undefined, 'hidden while off, kept')
  })
  assert.equal((await call('GET', '/girls/1/info')).d.flight_date, '2026-12-20', 'back when on, unchanged')
})

test('(12) dates that run out: kept per girl, listed for every girl', async () => {
  await call('POST', '/girls/2/info', { visa_expiry: '2026-12-10', coc_expiry: '2027-08-01', nonsense: 'x' })
  const all = (await call('GET', '/girls/expiries')).d
  assert.deepEqual(all[2], { visa_expiry: '2026-12-10', coc_expiry: '2027-08-01' })
  assert.equal((await call('GET', '/girls/2/info')).d.nonsense, undefined, 'only known keys are kept')
  await off('ADAL_EXPIRIES', async () => { assert.equal((await call('GET', '/girls/expiries')).s, 404) })
})

test('(13) country documents: 8 countries by default, edited in Settings; ticks per girl', async () => {
  const d = (await call('GET', '/girls/settings/country-docs')).d
  assert.deepEqual(Object.keys(d), ['Saudi Arabia', 'UAE', 'Jordan', 'Kuwait', 'Qatar', 'Oman', 'Bahrain', 'Lebanon'])
  const saved = (await call('POST', '/girls/settings/country-docs', { 'Saudi Arabia': ['Passport', 'Passport', ' Visa ', ''], '': ['x'] })).d.docs
  assert.deepEqual(saved, { 'Saudi Arabia': ['Passport', 'Visa'] })
  await call('POST', '/girls/1/info', { 'doc:Visa': '1' })
  assert.equal((await call('GET', '/girls/1/info')).d['doc:Visa'], '1')
  await off('ADAL_COUNTRY_DOCS', async () => { assert.equal((await call('GET', '/girls/settings/country-docs')).s, 404) })
})

test('(18) the same girl by name (any order, any case) + date of birth (any way written), not herself', async () => {
  assert.deepEqual((await call('GET', '/girls/same?name=hassen%20AMINA%20ali&dob=05/04/1998')).d.map(p => p.id), [1])
  assert.deepEqual((await call('GET', '/girls/same?name=Amina%20Ali%20Hassen&dob=1998-04-05&self=1')).d, [])
  assert.deepEqual((await call('GET', '/girls/same?name=Amina%20Ali%20Hassen&dob=1998-04-06')).d, [], 'another birthday: another girl')
  assert.deepEqual((await call('GET', '/girls/same?name=Amina&dob=1998-04-05')).d, [], 'one name only: not enough')
  await off('ADAL_DUP_NAME_DOB', async () => { assert.equal((await call('GET', '/girls/same?name=a%20b&dob=1998-04-05')).s, 404) })
})

test('(19) family contact and consent', async () => {
  await call('POST', '/girls/2/info', { family_name: 'Bekele Tadesse', family_relation: 'Father', family_phone: '0911000000', consent: 'yes', consent_date: '2026-11-01' })
  const i = (await call('GET', '/girls/2/info')).d
  assert.deepEqual([i.family_name, i.consent], ['Bekele Tadesse', 'yes'])
  await off('ADAL_FAMILY', async () => { assert.equal((await call('GET', '/girls/2/info')).d.family_name, undefined) })
})

test('the parts answer which are on', async () => {
  assert.equal((await call('GET', '/girls/parts')).d.family, true)
  assert.equal((await call('GET', '/girls/parts')).d.panel, false, 'her page\'s panels hidden unless ADAL_GIRL_PANEL=1 (the owner 2026-12-03)')
  process.env.ADAL_GIRL_PANEL = '1'
  try { assert.equal((await call('GET', '/girls/parts')).d.panel, true) } finally { delete process.env.ADAL_GIRL_PANEL }
  await off('ADAL_FAMILY', async () => { assert.equal((await call('GET', '/girls/parts')).d.family, false) })
})

test('Arrived: marked (today or a date), listed, undone; nothing deleted; off → nobody arrived', async () => {
  assert.deepEqual((await call('GET', '/girls/arrived')).d, [1], 'girl 1: arrival date set in the tracker earlier')
  const m = await call('POST', '/girls/2/arrived', {})
  assert.equal(m.d.arrived, true); assert.match(m.d.date, /^\d{4}-\d\d-\d\d$/)
  assert.deepEqual((await call('GET', '/girls/arrived')).d.sort(), [1, 2])
  assert.equal(await G.isArrived(db, 2), true); assert.equal(await G.isArrived(db, 1), true)
  assert.equal((await call('POST', '/girls/2/arrived', { arrived: false })).d.arrived, false)
  assert.equal(await G.isArrived(db, 2), false)
  assert.equal((await db('girl_info').where({ profile_id: 2, key: 'arrival_date' })).length, 1, 'the row kept, emptied')
  assert.equal((await call('POST', '/girls/99/arrived', {})).s, 404)
  await off('ADAL_ARRIVED', async () => {
    assert.equal((await G.arrivedIds(db)).size, 0); assert.equal(await G.isArrived(db, 1), false)
    assert.equal((await call('GET', '/girls/arrived')).s, 404)
  })
})
