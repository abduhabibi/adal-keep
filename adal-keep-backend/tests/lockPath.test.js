/**
 * The whole lock path (the owner, 2026-12-01: "never lock any agency until you have received lock button from
 * adal admin, make that whole path verified and working and test"): Adal Keep Admin on the pretend Supabase with a
 * throw-away update key → Lock with a note → the signed licence file Admin wrote → the agency's PC reads it,
 * checks Adal's signature with its own code and keeps it (on disk, twice) → that PC, and every other PC of the
 * agency (they follow the main PC's signed file), locks with Admin's note and nothing about money; the lock stays
 * through a restart with no internet → Unlock → all open again. And: a 40-day-old agency with no Lock works,
 * offline too; a forged, edited or another PC's lock locks nothing; Admin's day-21 list only tells.
 * (Not here: the PC's fetch through its chat sign-in — the same file and the same checks, plans.js refreshLicense.)
 */
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-lockpath-'))
process.env.ADAL_LICENSE_DIR = path.join(dir, 'data')
process.env.ADAL_LICENSE_SIDE = path.join(dir, 'side')
process.env.ADAL_SUB_DIR = dir
const DAY = 86400000
const MONEY = /\b(trial|ETB|birr|pay|paid|payment|price|renew|licen[cs]e|seller)\b/i
let demo, S, P, A, U
const call = async (p, body) => { const r = await fetch(demo.base + p, { method: body ? 'POST' : 'GET', headers: { cookie: demo.cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) } }
const fileOnline = async (pc) => (await fetch(`http://127.0.0.1:${demo.fake.server.address().port}/storage/v1/object/adal-updates/licenses/${pc}.json`, { headers: { apikey: 'demo', Authorization: 'Bearer demo' } })).json()
const guard = (p = '/api/profiles') => { let out = 'next'; S.subscriptionGuard({ path: p, method: 'GET' }, { status: (c) => ({ json: (b) => { out = { c, ...b } } }) }, () => {}); return out }
/** A restart: everything in memory forgotten; only what is on this PC's disk counts. */
const restart = () => { A.__resetLicenseForTest(); S.followAgencyLicence(null); S.licenseChanged() }
const MAIN = '500005'   // the demo agency's main PC
before(async () => {
  demo = await (await import(pathToFileURL(path.join(REPO, 'adal-admin', 'tests', 'demo.mjs')).href)).startDemo()
  U = await import('../src/services/updateChannel.js'); U._setVerifyKeyForTests(demo.updatePub)
  S = await import('../src/services/subscription.js'); P = await import('../src/services/plans.js'); A = await import('../src/services/adalLock.js')
})
after(() => { restart(); demo?.stop(); fs.rmSync(dir, { recursive: true, force: true }) })

/** What a PC of the agency does with the file Admin wrote (plans.js refreshLicense): on this PC's number it is its own; on another, it follows it. */
async function pcReads(pc, { asMain }) {
  const file = await fileOnline(pc)
  if (asMain) {
    const l = A.verifyLicense(file, S.pcNumber())
    if (l) A.useLicense(l, file)
    S.licenseChanged()
    return l
  }
  S.followAgencyLicence(() => ({ licence: { adal: file }, cutOff: null }))
  S.licenseChanged()
  return A.verifyLicense(file, pc)
}

test('Admin Lock → signed file → every PC of the agency locked with Admin\'s note, nothing about money; kept through a restart offline; Unlock opens them all', async () => {
  restart()
  assert.equal((await call('/api/plans/save', { pc: MAIN, add_paid_days: 100 })).status, 200)
  assert.equal(S.computeMode({ installation_date: Date.now() - 40 * DAY }), 'active', 'before the lock: open')

  const lock = await call('/api/lock', { pc: MAIN, locked: true, note: 'Call Adal about the office' })
  assert.equal(lock.status, 200, JSON.stringify(lock.json))
  const file = await fileOnline(MAIN)
  assert.ok(file.signature && file.license.suspended, 'Admin wrote a signed lock')
  assert.equal(file.license.suspended.note, 'Call Adal about the office')

  // Another PC of the agency (this test's PC number is not the main's): it follows the main PC's signed file.
  const l = await pcReads(MAIN, { asMain: false })
  assert.ok(l?.suspended)
  const st = S.statusPayload({ installation_date: Date.now() })
  assert.deepEqual([st.mode, st.suspended, st.suspendNote], ['locked', true, 'Call Adal about the office'])
  assert.equal(st.priceEtb, null); assert.equal(st.sellerPhone, null)
  const g = guard()
  assert.equal(g.c, 402); assert.equal(g.error, 'locked'); assert.doesNotMatch(g.message, MONEY)
  assert.equal(guard('/api/subscription/status'), 'next', 'the lock screen itself loads')
  assert.equal(S.isAppLocked(), true, 'background work stops too')

  // Restarted with no internet: the kept signed file still locks (nothing to fetch).
  S.followAgencyLicence(null); A.__resetLicenseForTest(); S.licenseChanged()
  assert.equal(S.computeMode({ installation_date: Date.now() }), 'locked', 'the lock holds after a restart, offline')
  assert.equal(S.statusPayload({}).suspendNote, 'Call Adal about the office')

  // Unlock in Admin: the newer signed file opens every PC that reads it.
  const unlock = await call('/api/lock', { pc: MAIN, locked: false })
  assert.equal(unlock.status, 200, JSON.stringify(unlock.json))
  const open = await pcReads(MAIN, { asMain: false })
  assert.ok(open && !open.suspended)
  assert.equal(S.computeMode({ installation_date: Date.now() }), 'active')
  assert.equal(guard(), 'next'); assert.equal(S.isAppLocked(), false)
  // An older signed copy put back (to undo the unlock, or the lock) changes nothing: the newest counts.
  A.keepAgencyLicense(file)
  S.licenseChanged()
  assert.equal(S.computeMode({ installation_date: Date.now() }), 'active', 'the older lock file does not lock again')
})

test('a 40-day-old agency with no Lock keeps working, online or offline, after a restart too', async () => {
  restart()
  const now = Date.now()
  for (const s of [{ installation_date: now - 40 * DAY, last_seen: now }, { installation_date: now - 400 * DAY }, null]) {
    assert.equal(S.computeMode(s), 'active')
    assert.equal(S.statusPayload(s).suspended, false)
  }
  assert.equal(await S.askInternetTime(async () => { throw new Error('offline') }), null)
  assert.equal(S.computeMode({ installation_date: now - 40 * DAY }), 'active', 'no internet: still open')
  assert.equal(guard(), 'next'); assert.equal(S.isAppLocked(), false)
})

test('a forged, edited or another PC\'s lock locks nothing — not online, not put on the disk', async () => {
  restart()
  const real = await fileOnline(MAIN)   // Admin's signed open licence (after the Unlock above)
  assert.ok(!real.license.suspended)
  // 1. Edited: the open file with a lock added by hand.
  const edited = { ...real, license: { ...real.license, suspended: { at: new Date().toISOString(), note: 'pay now' } } }
  // 2. Forged: signed, but with another key than Adal's.
  const k = crypto.generateKeyPairSync('ed25519')
  const part = A.signedPart({ pc: MAIN, at: new Date(Date.now() + DAY).toISOString(), suspended: { at: new Date().toISOString(), note: 'forged' } })
  const forged = { license: part, signature: U.signManifest(part, k.privateKey) }
  // 3. Adal's own lock for another PC, given to this one.
  const lockOther = await call('/api/lock', { pc: '600006', locked: true, note: 'other agency' }).catch(() => null)
  for (const [why, f] of [['edited', edited], ['forged', forged]]) {
    assert.equal(A.verifyLicense(f, MAIN), null, why)
    S.followAgencyLicence(() => ({ licence: { adal: f }, cutOff: null })); S.licenseChanged()
    assert.equal(S.computeMode({ installation_date: Date.now() }), 'active', `${why}: followed, locks nothing`)
    // Put on this PC's disk as its own licence and as the agency's: a restart reads it and it locks nothing.
    for (const name of ['license.json', 'agency-license.json']) {
      fs.mkdirSync(process.env.ADAL_LICENSE_DIR, { recursive: true })
      fs.writeFileSync(path.join(process.env.ADAL_LICENSE_DIR, name), JSON.stringify(name === 'license.json' ? f : { [MAIN]: f }))
    }
    restart()
    assert.equal(S.computeMode({ installation_date: Date.now() }), 'active', `${why}: on the disk, after a restart, locks nothing`)
    assert.equal(guard(), 'next')
  }
  if (lockOther?.status === 200) {
    const other = await fileOnline('600006')
    assert.equal(A.verifyLicense(other, S.pcNumber()), null, 'another PC\'s lock is not this PC\'s')
  }
})

test('Admin\'s day-21 list: past 21 days since the first PC started, listed every day until "paid / OK", then 182 days (or as chosen); it locks nothing', async () => {
  const { dueToday } = await import(pathToFileURL(path.join(REPO, 'adal-admin', 'day21.mjs')).href)
  const now = Date.parse('2026-12-01T09:00:00Z'), ago = (d) => new Date(now - d * DAY).toISOString()
  const agencies = [
    { id: 'a', name: 'Old Agency', pc_number: '111118', first_seen: ago(40), ids: ['a', 'a2'] },
    { id: 'b', name: 'New Agency', pc_number: '222226', first_seen: ago(10), ids: ['b'] },
    { id: 'c', name: 'Just Over', pc_number: '333334', first_seen: ago(22), ids: ['c'] },
  ]
  const beats = { a2: '2026-11-30T18:00:00Z', a: '2026-11-29T10:00:00Z' }
  let due = dueToday(agencies, {}, beats, now)
  assert.deepEqual(due.map(d => [d.name, d.days]), [['Old Agency', 40], ['Just Over', 22]])
  assert.equal(due[0].last_beat, '2026-11-30T18:00:00Z', 'its newest PC beat')
  assert.equal(dueToday(agencies, {}, beats, now + DAY).length, 2, 'listed again the next day')
  // Marked paid: counted again from the mark, 182 days.
  const marks = { 111118: { at: ago(1), days: 182 } }
  due = dueToday(agencies, marks, beats, now)
  assert.deepEqual(due.map(d => d.name), ['Just Over'])
  const names = (l) => l.map(d => d.name).sort()
  assert.deepEqual(names(dueToday(agencies, marks, beats, now + 180 * DAY)), ['Just Over', 'New Agency'], 'still within its 182 days')
  assert.deepEqual(names(dueToday(agencies, marks, beats, now + 182 * DAY)), ['Just Over', 'New Agency', 'Old Agency'], 'after 182 days it is back')
  assert.deepEqual(names(dueToday(agencies, { 333334: { at: ago(1), days: 30 } }, beats, now + 28 * DAY)), ['New Agency', 'Old Agency'], 'within the 30 days the owner chose')
  assert.deepEqual(names(dueToday(agencies, { 333334: { at: ago(1), days: 30 } }, beats, now + 30 * DAY)), ['Just Over', 'New Agency', 'Old Agency'], 'after the 30 days the owner chose')
  // Through Admin's own routes on the pretend Supabase: the list answers, a mark is kept, and no licence changed.
  const before = await fileOnline(MAIN)
  const r = await call('/api/day21')
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.on, true); assert.ok(Array.isArray(r.json.due))
  const m = await call('/api/day21/mark', { pc: MAIN, days: 182 })
  assert.equal(m.status, 200, JSON.stringify(m.json)); assert.equal(m.json.mark.days, 182)
  assert.deepEqual(await fileOnline(MAIN), before, 'the day-21 list and its mark lock nothing')
})
