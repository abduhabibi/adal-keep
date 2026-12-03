// Adal Keep Admin's two-step sign-in (2026-12-03): RFC 6238 codes, adding the app with a QR code, a wrong code, a used
// code, and a signed-in panel only after the code.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { totp, stepAt, base32, checkCode } from '../twoStep.mjs'
import { startDemo } from './demo.mjs'

test('the codes are the authenticator apps\' own (RFC 6238 test vectors), ±1 step', () => {
  const s = base32(Buffer.from('12345678901234567890'))
  assert.equal(totp(s, stepAt(59000), 8), '94287082')
  assert.equal(totp(s, stepAt(1111111109000), 8), '07081804')
  assert.equal(totp(s, stepAt(1234567890000), 8), '89005924')
  const now = 1_700_000_000_000
  assert.equal(checkCode(s, totp(s, stepAt(now) - 1), now), stepAt(now) - 1)
  assert.equal(checkCode(s, totp(s, stepAt(now) - 2), now), null)
  assert.equal(checkCode(s, '12345', now), null)
})

let demo
before(async () => { demo = await startDemo() })
after(() => demo?.stop())
const post = (p, body, cookie = '') => fetch(demo.base + p, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie }, body: new URLSearchParams(body).toString() })
const pick = (html, re) => (html.match(re) || [])[1]

test('password → QR code to add the app → its code opens the panel; next time the code only; wrong and used codes refused', async () => {
  let page = await (await post('/login', { password: demo.password })).text()
  assert.match(page, /scan this QR code/); assert.match(page, /data:image\/png;base64/)
  const key = pick(page, /type this key in the app: ([A-Z2-7]+)/), t = pick(page, /name="t" value="([a-f0-9]+)"/)
  assert.ok(key && t)
  assert.match(await (await post('/login/code', { t, code: '000000' })).text(), /not right/)
  const code = totp(key, stepAt(Date.now()))
  const ok = await post('/login/code', { t, code })
  assert.equal(ok.status, 303)
  const cookie = (ok.headers.get('set-cookie') || '').split(';')[0]
  assert.equal((await fetch(demo.base + '/api/clock/list', { headers: { cookie } })).status, 200)
  // Next sign-in: no QR code; the same code again is refused; without the code: no panel.
  page = await (await post('/login', { password: demo.password })).text()
  assert.doesNotMatch(page, /QR code/); assert.match(page, /authenticator app/)
  const t2 = pick(page, /name="t" value="([a-f0-9]+)"/)
  assert.match(await (await post('/login/code', { t: t2, code })).text(), /used already/)
  assert.equal((await fetch(demo.base + '/api/clock/list')).status, 401)
  assert.match(await (await post('/login/code', { t: 'nope', code })).text(), /type the password again/i)
})
