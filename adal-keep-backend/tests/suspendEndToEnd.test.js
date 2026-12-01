/**
 * Suspend and unsuspend, Admin to the PC (2026-12-01): Adal Keep Admin → Lock on the pretend Supabase with a
 * throw-away update key; the PC reads the licence file Admin wrote, checks Adal's signature with its own code and
 * locks; Unlock opens it again. A lock cannot be undone by editing the file (the signature then fails).
 * (Not here: the PC's fetch through its chat sign-in, and the other office PCs following — tests/neverLocksItself.)
 */
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const DAY = 86400000
let demo, S, P, A
const call = async (p, body) => { const r = await fetch(demo.base + p, { method: body ? 'POST' : 'GET', headers: { cookie: demo.cookie, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) } }
const fileOnline = async (pc) => (await fetch(`http://127.0.0.1:${demo.fake.server.address().port}/storage/v1/object/adal-updates/licenses/${pc}.json`, { headers: { apikey: 'demo', Authorization: 'Bearer demo' } })).json()
before(async () => {
  demo = await (await import(pathToFileURL(path.join(REPO, 'adal-admin', 'tests', 'demo.mjs')).href)).startDemo()
  ;(await import('../src/services/updateChannel.js'))._setVerifyKeyForTests(demo.updatePub)
  S = await import('../src/services/subscription.js'); P = await import('../src/services/plans.js'); A = await import('../src/services/adalLock.js')
})
after(() => { P?.__setLicenseForTest(null); demo?.stop() })

/** What the PC does with the file Admin wrote: Adal's signature checked, then used. → its mode */
async function pcTakes(pc) {
  const l = A.verifyLicense(await fileOnline(pc), pc)
  assert.ok(l, 'the licence Admin wrote is signed with the update key and for this PC')
  P.__setLicenseForTest(l)
  return l
}

test('Admin locks an agency: its PC locks; Admin unlocks: it opens; an edited file opens nothing', async () => {
  // (The demo's agency: Admin saves plans only for an agency it knows. This PC's own number signs its paid proof.)
  const pc = '500005', now = Date.now()
  const paid = { installation_date: now - 99 * DAY, paid_until: now + 30 * DAY, paid_proof: S.paidProof(S.pcNumber(), now + 30 * DAY) }
  assert.equal((await call('/api/plans/save', { pc, add_paid_days: 100 })).status, 200)
  await pcTakes(pc)
  assert.equal(S.statusPayload(paid).mode, 'active', 'paid and not locked: open')

  const lock = await call('/api/lock', { pc, locked: true, note: 'not paid this month' })
  assert.equal(lock.status, 200, JSON.stringify(lock.json))
  const locked = await pcTakes(pc)
  const st = S.statusPayload(paid)
  assert.deepEqual([st.mode, st.suspended, st.suspendNote], ['locked', true, 'not paid this month'])

  // The agency edits the file to open itself: Adal's signature no longer holds, nothing changes.
  const f = await fileOnline(pc)
  const edited = { ...f, license: { ...f.license, suspended: undefined } }
  assert.equal(A.verifyLicense(edited, pc), null)
  assert.equal(S.statusPayload(paid).mode, 'locked')
  // Another PC's licence does not open this one.
  assert.equal(A.verifyLicense(f, String(Number(pc) + 1).padStart(6, '0')), null)

  const unlock = await call('/api/lock', { pc, locked: false })
  assert.equal(unlock.status, 200, JSON.stringify(unlock.json))
  const open = await pcTakes(pc)
  assert.ok(Date.parse(open.at) >= Date.parse(locked.at), 'the unlock is the newer licence')
  const st2 = S.statusPayload(paid)
  assert.deepEqual([st2.mode, st2.suspended], ['active', false])
  assert.ok(open.paid_until > now, 'the paid time stays through lock and unlock')
})
