// "Open until" end to end: Adal Keep Admin (on the pretend Supabase, a throw-away key) sets the date → the signed file
// → the agency's PC keeps it (verified with its own code) → the codes Admin shows open the PC with no internet.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knex from 'knex'
import { fileURLToPath, pathToFileURL } from 'url'

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-clockadmin-'))
process.env.ADAL_LICENSE_DIR = path.join(dir, 'data'); process.env.ADAL_LICENSE_SIDE = path.join(dir, 'side'); process.env.ADAL_SUB_DIR = dir
process.env.ADAL_CLOCK_SEEN = path.join(dir, 'seen.json')
const MAIN = '500005'
let demo, C, U
const call = async (p, body) => { const r = await fetch(demo.base + p, { method: body ? 'POST' : 'GET', headers: { cookie: demo.cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) } }
const fileOnline = async () => (await fetch(`http://127.0.0.1:${demo.fake.server.address().port}/storage/v1/object/adal-updates/licenses/${MAIN}.clock.json`, { headers: { apikey: 'demo', Authorization: 'Bearer demo' } })).json()
async function pc() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('settings', t => { t.string('key'); t.text('value'); t.string('created_at'); t.string('updated_at') })
  return db
}
before(async () => {
  demo = await (await import(pathToFileURL(path.join(REPO, 'adal-admin', 'tests', 'demo.mjs')).href)).startDemo()
  U = await import('../src/services/updateChannel.js'); U._setVerifyKeyForTests(demo.updatePub)
  C = await import('../src/services/openClock.js')
})
after(() => { U?._setVerifyKeyForTests(null); demo?.stop(); fs.rmSync(dir, { recursive: true, force: true }); setTimeout(() => process.exit(process.exitCode || 0), 200) })

test('Admin +6 months → the PC opens until then; a date; never lock; the codes Admin shows work once on the PC', async () => {
  const set = await call('/api/clock/set', { pc: MAIN, months: 6 })
  assert.equal(set.status, 200, JSON.stringify(set.json))
  const db = await pc()
  assert.equal(await C.keepClockFile(db, await fileOnline()), true)
  const st = await C.clockState(db, Date.now())
  assert.equal(st.mode, 'open'); assert.ok(Math.abs(st.until - C.addMonths(Date.now(), 6)) < 120000)

  // An exact date in the past (the agency did not pay): after 3 grace days the PC is view-only.
  assert.equal((await call('/api/clock/set', { pc: MAIN, until: '2026-11-01' })).status, 200)
  await C.keepClockFile(db, await fileOnline())
  assert.equal((await C.clockState(db, Date.now())).mode, 'view-only')

  // Admin's list shows the codes now; the +3 months code, read out on the phone, opens the PC with no internet.
  const list = await call('/api/clock/list')
  const a = list.json.agencies.find(x => x.pc === MAIN)
  assert.equal(a.clock.until, Date.parse('2026-11-01T00:00:00Z'))
  assert.match(a.clock.codes.m3, /^\d{5}$/)
  const opened = await C.useCode(db, a.clock.codes.m3, Date.now())
  assert.equal(opened.ok, true, JSON.stringify(opened))
  assert.equal((await C.clockState(db, Date.now())).mode, 'open')
  assert.equal((await C.useCode(db, a.clock.codes.m3, Date.now())).ok, false)   // once only

  // Never lock: open whatever the date.
  assert.equal((await call('/api/clock/set', { pc: MAIN, never_lock: true })).status, 200)
  await C.keepClockFile(db, await fileOnline())
  assert.equal((await C.clockState(db, Date.now() + 9999 * C.DAY)).mode, 'open')
  // Never ends (Test agency).
  assert.equal((await call('/api/clock/set', { pc: MAIN, never: true })).status, 200)
  assert.equal((await fileOnline()).clock.until, null)
  assert.equal((await call('/api/clock/set', { pc: 'abc', months: 1 })).status >= 400, true)
})
