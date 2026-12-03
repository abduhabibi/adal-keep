// "Open until" (the owner, 2026-12-03): dates with a fake clock, the signed file, the 5-digit codes, the trusted time,
// view-only on the server for every write, no new robot run, no WhatsApp send.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knex from 'knex'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-clock-'))
process.env.ADAL_CLOCK_SEEN = path.join(dir, 'seen.json')
const U = await import('../src/services/updateChannel.js')
const C = await import('../src/services/openClock.js')
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
U._setVerifyKeyForTests(publicKey.export({ type: 'spki', format: 'pem' }))
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' })
const sign = (c) => { const clock = C.clockPart(c); return { clock, signature: U.signManifest(clock, PRIV) } }
const DAY = C.DAY, T0 = Date.parse('2026-12-03T09:00:00Z')
test.after(() => { U._setVerifyKeyForTests(null); fs.rmSync(dir, { recursive: true, force: true }) })
async function office() {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('settings', t => { t.string('key'); t.text('value'); t.string('created_at'); t.string('updated_at') })
  return db
}

test('no date from Adal: 21 days from the first start, never before 2026-12-24; then 7-day line, 3 grace days, view-only', async () => {
  const db = await office()
  assert.equal((await C.clockState(db, T0)).until, T0 + 21 * DAY)   // first start Dec 3 + 21 days
  const early = await office(); await early('settings').insert({ key: 'clock_first_start', value: JSON.stringify(Date.parse('2026-11-01T00:00:00Z')) })
  assert.equal((await C.clockState(early, T0)).until, C.FLOOR)   // started before: not before 2026-12-24
  const late = await office()
  await late('settings').insert({ key: 'clock_first_start', value: JSON.stringify(Date.parse('2026-12-20T00:00:00Z')) })
  const u = Date.parse('2027-01-10T00:00:00Z')
  assert.equal((await C.clockState(late, T0)).until, u)
  assert.equal((await C.clockState(late, u - 8 * DAY)).mode, 'open')
  assert.equal((await C.clockState(late, u - 7 * DAY + 1)).mode, 'warn')
  assert.equal((await C.clockState(late, u - 1)).daysLeft, 1)
  assert.equal((await C.clockState(late, u + 1)).mode, 'grace')
  assert.equal((await C.clockState(late, u + 3 * DAY - 1)).mode, 'grace')
  assert.equal((await C.clockState(late, u + 3 * DAY + 1)).mode, 'view-only')
  process.env.ADAL_CLOCK = '0'
  try { assert.equal((await C.clockState(late, u + 30 * DAY)).mode, 'open') } finally { delete process.env.ADAL_CLOCK }
})

test('Adal\'s signed date counts (newest wins); never ends and "never lock" never close; a forged file is ignored', async () => {
  const db = await office()
  const nuzla = Date.parse('2027-06-03T00:00:00Z')
  assert.equal(await C.keepClockFile(db, sign({ pc: '028043', until: nuzla, set_at: '2026-12-03T10:00:00Z', secret: 's1' })), true)
  assert.equal((await C.clockState(db, T0)).until, nuzla)
  assert.equal(await C.keepClockFile(db, sign({ pc: '028043', until: T0, set_at: '2026-12-01T10:00:00Z', secret: 's1' })), false)   // older
  const forged = sign({ pc: '028043', until: T0 + 900 * DAY, set_at: '2026-12-04T10:00:00Z', secret: 's1' }); forged.clock.until = T0 + 9999 * DAY
  assert.equal(await C.keepClockFile(db, forged), false)
  await C.keepClockFile(db, sign({ pc: '028043', until: null, set_at: '2026-12-05T10:00:00Z', secret: 's1' }))
  assert.deepEqual([(await C.clockState(db, T0 + 5000 * DAY)).mode, (await C.clockState(db, T0)).never], ['open', true])
  await C.keepClockFile(db, sign({ pc: '028043', until: T0 - 30 * DAY, never_lock: true, set_at: '2026-12-06T10:00:00Z', secret: 's1' }))
  assert.equal((await C.clockState(db, T0)).mode, 'open')
})

test('the 5-digit code: right opens (and every PC sees it), wrong / reused / too old refused, ±2 steps of drift', async () => {
  const db = await office()
  const secret = 'agency-secret-1'
  await C.keepClockFile(db, sign({ pc: '028043', until: T0 - 10 * DAY, set_at: '2026-11-01T10:00:00Z', secret }))
  assert.equal((await C.clockState(db, T0)).mode, 'view-only')
  const step = C.stepOf(T0)
  assert.equal((await C.useCode(db, '00000', T0)).ok, false)
  const m6 = C.codeFor(secret, 'm6', step - 2)          // read out a minute ago: still good
  const r = await C.useCode(db, m6, T0)
  assert.equal(r.ok, true); assert.equal(r.choice, 'm6')
  assert.equal(new Date(r.until).toISOString().slice(0, 10), '2027-06-03')
  assert.equal((await C.clockState(db, T0)).mode, 'open')
  assert.match((await C.useCode(db, m6, T0)).error, /used already/)
  assert.equal((await C.useCode(db, C.codeFor(secret, 'm1', step - 3), T0)).ok, false)   // too old
  assert.equal((await C.useCode(db, C.codeFor(secret, 'm1', step + 2), T0)).ok, true)    // a PC clock a minute behind
  // The grant is checked with the agency's secret: an edited one does not count.
  const g = JSON.parse((await db('settings').where({ key: 'clock_grant' }).first()).value)
  await db('settings').where({ key: 'clock_grant' }).update({ value: JSON.stringify({ ...g, until: g.until + 999 * DAY }) })
  assert.equal((await C.clockState(db, T0)).mode, 'view-only')
  // "Never" by code; Admin's newer date replaces a code.
  assert.equal((await C.useCode(db, C.codeFor(secret, 'never', step), T0)).until, null)
  assert.equal((await C.clockState(db, T0 + 9999 * DAY)).never, true)
  await C.keepClockFile(db, sign({ pc: '028043', until: T0 + 30 * DAY, set_at: new Date(T0 + 60000).toISOString(), secret }))
  assert.equal((await C.clockState(db, T0)).until, T0 + 30 * DAY)
})

test('the trusted time never goes back, follows Supabase\'s clock; a PC clock moved ahead or back does not count while running', () => {
  C._resetSeenForTests()
  assert.equal(C.trustedNow(T0, 0), T0)
  assert.equal(C.trustedNow(T0 - 100 * DAY, 10), T0)              // the PC clock set back: no
  C.sawServerTime(T0 + 60000, T0 + 60000, 1000)
  assert.equal(C.trustedNow(T0 + 400 * DAY, 1000 + 3600000), T0 + 60000 + 3600000)   // set 400 days ahead, an hour passed: an hour counts
  assert.equal(C.trustedNow(T0 + 10 * DAY, 1000 + 10 * DAY), T0 + 60000 + 10 * DAY)  // 10 days offline in one run: they count
  // After a restart (no steady timer): Supabase's last time + this PC's clock since, up to 60 days.
  C._resetSeenForTests(); C.sawServerTime(T0, T0, 0)
  const S = JSON.parse(fs.readFileSync(process.env.ADAL_CLOCK_SEEN, 'utf8')); assert.equal(S.server, T0)
})

test('view-only on the server: every write refused, looking / signing in / the code / printing go on', async () => {
  C._setStateForTests({ mode: 'view-only' })
  const guard = (method, url) => { let out = 'next'; C.viewOnlyGuard({ method, originalUrl: url, app: { locals: {} } }, { status: (c) => ({ json: (b) => { out = { c, ...b } } }) }, () => {}); return out }
  for (const [m, u] of [['POST', '/api/profiles'], ['PUT', '/api/profiles/5'], ['DELETE', '/api/profiles/5'], ['PATCH', '/api/settings'], ['POST', '/api/automations/start'],
    ['POST', '/api/whatsapp/send'], ['POST', '/api/new-profile/read'], ['POST', '/api/files/upload'], ['POST', '/api/cv/generate'], ['POST', '/api/tasks/ask/3']]) {
    const r = guard(m, u); assert.equal(r.c, 403, `${m} ${u}`); assert.equal(r.view_only, true)
  }
  for (const [m, u] of [['GET', '/api/profiles'], ['POST', '/api/clock/code'], ['POST', '/api/login'], ['POST', '/api/employees/device-login'], ['POST', '/api/sync/push'], ['POST', '/api/cv/preview'], ['GET', '/api/files/3/download']]) {
    assert.equal(guard(m, u), 'next', `${m} ${u}`)
  }
  C._setStateForTests({ mode: 'grace' })
  assert.equal(guard('POST', '/api/profiles'), 'next')
})

test('view-only: no new robot run is picked (a working one is not touched), no WhatsApp message goes', async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  await db.schema.createTable('automation_queue', t => { t.increments('id'); t.string('status'); t.string('pause_reason'); t.string('updated_at'); t.integer('priority') })
  await db('automation_queue').insert([{ status: 'pending' }, { status: 'running' }])
  const { readyJobsQuery } = await import('../src/services/worker.js')
  C._setStateForTests({ mode: 'open' })
  assert.equal((await readyJobsQuery(db)).length, 1)
  C._setStateForTests({ mode: 'view-only' })
  assert.equal((await readyJobsQuery(db)).length, 0)
  assert.equal((await db('automation_queue').where('status', 'running')).length, 1)
  const W = await import('../src/services/whatsapp.js')
  await assert.rejects(W.sendText('main', '123@c.us', 'hello'), /view-only/)
  C._setStateForTests({ mode: 'open' })
  await db.destroy()
  setTimeout(() => process.exit(process.exitCode || 0), 300)   // (worker / whatsapp keep timers)
})
