// An old lock kept from another PC's licence does not lock while the agency's licence, from another PC, says it is open
// now (the owner, 2026-12-02: "never lock any agency unless Adal Admin's Lock button was pressed"). Off: ADAL_LOCK_LIVE_WORD=0.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-liveword-'))
process.env.ADAL_LICENSE_DIR = path.join(dir, 'data')
process.env.ADAL_LICENSE_SIDE = path.join(dir, 'side')
const U = await import('../src/services/updateChannel.js')
const A = await import('../src/services/adalLock.js')
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
U._setVerifyKeyForTests(publicKey.export({ type: 'spki', format: 'pem' }))
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' })
const signed = (l) => { const part = A.signedPart(l); return { license: part, signature: U.signManifest(part, PRIV) } }
test.after(() => { U._setVerifyKeyForTests(null); fs.rmSync(dir, { recursive: true, force: true }) })

const OLD = signed({ pc: '028043', at: '2026-11-20T10:00:00.000Z', suspended: { at: '2026-11-20T10:00:00.000Z', note: 'test lock' } })
const reset = () => { A.__resetLicenseForTest(); fs.rmSync(dir, { recursive: true, force: true }) }
const ME = 'pc-companion', MAINPC = 'pc-main'

test('an old kept lock + the agency\'s word from another PC "open now" → not locked; that word "locked" → locked', () => {
  reset()
  A.keepAgencyLicense(OLD)   // kept from long ago; its Unlock never reached this PC
  const open = { suspended: false, from: MAINPC, adal: signed({ pc: '500001', at: '2026-12-02T10:00:00.000Z' }) }
  assert.equal(A.lockNow({ pc: () => '111111', follow: () => ({ licence: open, cutOff: null, me: ME }) }), null)
  const shut = { suspended: true, from: MAINPC, adal: signed({ pc: '500001', at: '2026-12-02T10:00:00.000Z', suspended: { at: '2026-12-02T10:00:00.000Z', note: 'x' } }) }
  assert.ok(A.lockNow({ pc: () => '111111', follow: () => ({ licence: shut, cutOff: null, me: ME }) }))
})

test('its own word does not count; no word (the other PCs off) → the kept lock holds; off switch → holds', () => {
  reset()
  A.keepAgencyLicense(OLD)
  const own = { suspended: false, from: ME, adal: null }
  assert.ok(A.lockNow({ pc: () => '111111', follow: () => ({ licence: own, cutOff: null, me: ME }) }), 'its own last word is not another PC\'s')
  assert.ok(A.lockNow({ pc: () => '111111', follow: () => null }), 'nobody says it is open: the kept lock holds')
  process.env.ADAL_LOCK_LIVE_WORD = '0'
  try { assert.ok(A.lockNow({ pc: () => '111111', follow: () => ({ licence: { suspended: false, from: MAINPC }, cutOff: null, me: ME }) })) }
  finally { delete process.env.ADAL_LOCK_LIVE_WORD }
})

test('Adal\'s lock of THIS PC always locks, whatever the agency says', () => {
  reset()
  const mine = signed({ pc: '111111', at: '2026-12-02T11:00:00.000Z', suspended: { at: '2026-12-02T11:00:00.000Z', note: 'Admin Lock' } })
  A.useLicense(mine.license, mine)
  const lock = A.lockNow({ pc: () => '111111', follow: () => ({ licence: { suspended: false, from: MAINPC }, cutOff: null, me: ME }) })
  assert.equal(lock?.note, 'Admin Lock')
  assert.equal(lock.from, '111111'); assert.equal(lock.how, 'this-pc')   // the lock screen: this PC, Adal's lock of it
})

test('a kept agency lock says whose it is (the lock screen names that PC, not as if it were this one)', () => {
  reset()
  A.keepAgencyLicense(OLD)
  const lock = A.lockNow({ pc: () => '111111', follow: () => null })
  assert.equal(lock.from, '028043'); assert.equal(lock.how, 'agency'); assert.equal(lock.at, '2026-11-20T10:00:00.000Z')
})
