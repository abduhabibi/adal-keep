// No pay, trial or licence screen anywhere (the owner, 2026-12-01): every PC simply works, old or
// new, online or offline; only Adal's Suspend (Admin) locks, with Admin's note, and Unsuspend opens.
// A throw-away key signs here, never Adal's.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-nopay-'))
process.env.ADAL_LICENSE_DIR = path.join(dir, 'data')
process.env.ADAL_LICENSE_SIDE = path.join(dir, 'side')
process.env.ADAL_SUB_DIR = dir
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
const U = await import('../src/services/updateChannel.js')
U._setVerifyKeyForTests(publicKey.export({ type: 'spki', format: 'pem' }))
const P = await import('../src/services/plans.js')
const S = await import('../src/services/subscription.js')

const DAY = 86400000, PC = S.pcNumber()
const sign = (l) => { const license = P.signedPart(l); return { license, signature: U.signManifest(license, privateKey) } }
const at = (min) => new Date(Date.now() + min * 60000).toISOString()
const put = (o) => { fs.mkdirSync(path.join(dir, 'data'), { recursive: true }); fs.writeFileSync(path.join(dir, 'data', 'license.json'), JSON.stringify(o)) }
const guard = (p = '/api/profiles') => { let out = 'next'; S.subscriptionGuard({ path: p, method: 'GET' }, { status: (c) => ({ json: (b) => { out = { c, ...b } } }) }, () => {}); return out }
const MONEY = /\b(trial|ETB|birr|pay|paid|payment|price|renew|licen[cs]e|seller)\b/i
test.beforeEach(() => { fs.rmSync(path.join(dir, 'data'), { recursive: true, force: true }); P.__resetLicenseForTest(); S.followAgencyLicence(null) })
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('an expired-trial PC (and a new one, a paid-out one, one with no licence) opens normally, with nothing about money', () => {
  const now = Date.now()
  for (const s of [{ installation_date: now - 400 * DAY, last_seen: now }, { installation_date: now }, null, { installation_date: now - 99 * DAY, paid_until: now - DAY }]) {
    S.writeSide(s || {})
    assert.equal(S.computeMode(s), 'active')
    const st = S.statusPayload(s)
    assert.equal(st.mode, 'active'); assert.equal(st.daysLeft, 0); assert.equal(st.suspended, false)
    assert.equal(st.priceEtb, null); assert.equal(st.sellerPhone, null); assert.equal(st.trialEndsAt, null)
    assert.equal(guard(), 'next')
  }
  assert.equal(S.isAppLocked(), false)
})

test('no trial or renewal notice is written', async () => {
  let wrote = 0
  const db = () => ({ where: () => ({ first: async () => null }), insert: async () => { wrote++ } })
  await S.maybeNotify(db, { mode: 'trial', daysLeft: 1, pcNumber: PC })
  await S.maybeNotify(db, { mode: 'active', paidUntil: Date.now() + DAY, paidDaysLeft: 1, pcNumber: PC })
  assert.equal(wrote, 0)
})

test('Suspend still locks with Admin\'s note, Unsuspend opens, and the lock words never mention money', () => {
  put(sign({ pc: PC, at: at(0), suspended: { at: at(0), note: 'Call Adal please' } }))
  P.__resetLicenseForTest(); S.licenseChanged()
  assert.equal(S.computeMode({ installation_date: Date.now() }), 'locked')
  const st = S.statusPayload({ installation_date: Date.now() })
  assert.equal(st.suspended, true); assert.equal(st.suspendNote, 'Call Adal please')
  const g = guard()
  assert.equal(g.c, 402); assert.doesNotMatch(g.message, MONEY)
  put(sign({ pc: PC, at: at(1) }))
  P.__resetLicenseForTest(); S.licenseChanged()
  assert.equal(S.computeMode({ installation_date: Date.now() }), 'active')
  assert.equal(guard(), 'next')
})

test('no page says trial, ETB, pay or licence (the words people see, not code comments)', () => {
  const FE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../adal-keep-frontend')
  const pages = ['src/App.jsx', 'src/components/LockScreen.jsx', 'src/components/SafetyAlerts.jsx', 'src/pages/SettingsPage.jsx', 'src/pages/IntroWizard.jsx', 'public-phone/connect.html', 'public-phone/connect.js']
  for (const p of pages) {
    const src = fs.readFileSync(path.join(FE, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')
    // Text between tags and quoted strings: what can reach the screen.
    const shown = [...src.matchAll(/>([^<>{}]+)</g), ...src.matchAll(/(['"`])((?:(?!\1).){3,}?)\1/g)].map(m => m[2] ?? m[1])
    const bad = shown.filter(s => MONEY.test(s) && !/^[\w./-]+$/.test(s.trim()) && !/subscription\/|api\./.test(s))
    assert.deepEqual(bad, [], p)
  }
  for (const gone of ['src/pages/BillingPage.jsx', 'src/components/PaymentInstructions.jsx', 'src/components/PlanCard.jsx', 'public/adal-payment.webp']) assert.equal(fs.existsSync(path.join(FE, gone)), false, gone)
})
