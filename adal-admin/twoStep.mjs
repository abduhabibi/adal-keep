/**
 * Adal Keep Admin — two-step sign-in (2026-12-03, from the security list): after the password, a 6-digit code from an
 * authenticator app (Google Authenticator, Microsoft Authenticator, Authy …: standard TOTP, RFC 6238, 30 s, SHA-1).
 * The first sign-in after this version shows a QR code to add "Adal Keep Admin" to the app, and a code must be typed
 * once to finish; from then on every sign-in asks for it. Each code works once; ±1 step of clock drift.
 * The secret is kept in adal-admin/.env (ADMIN_TOTP_SECRET), next to the password's hash. A lost phone: remove that line
 * on Adal's PC (only someone at Adal's PC can) and add the app again. Off: ADMIN_TWO_STEP=0.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'

export const twoStepOn = (env = process.env) => env.ADMIN_TWO_STEP !== '0'
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function base32(buf) { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out }
export function unbase32(s) { const bits = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '').split('').map(c => B32.indexOf(c).toString(2).padStart(5, '0')).join(''); const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out) }
/** The code of one 30-s step (digits 6; 8 for the RFC's test vectors). */
export function totp(secretB32, step, digits = 6) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step))
  const h = crypto.createHmac('sha1', unbase32(secretB32)).update(msg).digest()
  const o = h[h.length - 1] & 0x0f
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits)).padStart(digits, '0')
}
export const stepAt = (ms) => Math.floor(ms / 30000)
/** The step the code is (±1), or null. */
export function checkCode(secretB32, code, now = Date.now()) {
  const c = String(code || '').replace(/\s/g, '')
  if (!/^\d{6}$/.test(c) || !secretB32) return null
  const s = stepAt(now)
  for (const d of [0, -1, 1]) { const a = Buffer.from(totp(secretB32, s + d)), b = Buffer.from(c); if (a.length === b.length && crypto.timingSafeEqual(a, b)) return s + d }
  return null
}
export const newSecret = () => base32(crypto.randomBytes(20))
export const otpauth = (secret, label = 'Adal Keep Admin') => `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent('Adal Keep')}&period=30&digits=6&algorithm=SHA1`

/** The panel's two-step state, with its .env file. */
export function twoStep({ envFile }) {
  let secret = process.env.ADMIN_TOTP_SECRET || ''
  let lastStep = 0
  const pending = new Map()   // a password just typed (no code yet): token hash → { until, secret? (being added) }
  const save = (s) => {
    const lines = (() => { try { return fs.readFileSync(envFile, 'utf8').split('\n') } catch { return [] } })().filter(l => !/^ADMIN_TOTP_SECRET=/.test(l) && l.trim())
    fs.writeFileSync(envFile, [...lines, `ADMIN_TOTP_SECRET=${s}`].join('\n') + '\n', { mode: 0o600 })
    secret = s
  }
  return {
    on: () => twoStepOn(),
    enrolled: () => !!secret,
    /** After the right password: a pending sign-in (needs the code, or adding the app). → token */
    begin() {
      const t = crypto.randomBytes(24).toString('hex')
      pending.set(t, { until: Date.now() + 5 * 60000, secret: secret ? null : newSecret() })
      for (const [k, v] of pending) if (v.until < Date.now()) pending.delete(k)
      return t
    },
    pendingOf: (t) => { const p = pending.get(String(t || '')); return p && p.until > Date.now() ? p : null },
    /** The code for a pending sign-in: true → signed in (and the app is added, the first time). */
    finish(t, code, now = Date.now()) {
      const p = this.pendingOf(t)
      if (!p) return { ok: false, error: 'Too slow: type the password again.' }
      const use = p.secret || secret
      const step = checkCode(use, code, now)
      if (step == null) return { ok: false, error: 'That code is not right. Type the code the app shows now.' }
      if (step <= lastStep) return { ok: false, error: 'That code was used already: wait for the next one.' }
      lastStep = step
      if (p.secret) save(p.secret)
      pending.delete(t)
      return { ok: true }
    },
    _secret: () => secret,
  }
}

/** The page asking for the code (or adding the app: the QR code). */
export async function codePage(res, { token, adding = null, error = '' }) {
  let qr = ''
  if (adding) {
    try {
      const { createRequire } = await import('node:module')
      const QR = createRequire(new URL('../adal-keep-backend/package.json', import.meta.url))('qrcode')
      qr = await QR.toDataURL(otpauth(adding), { margin: 1, width: 220 })
    } catch {}
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(`<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Adal Keep Admin</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:15px system-ui,sans-serif;background:#0d1419;color:#e5edf2}
form{background:#141e25;border:1px solid #24323c;border-radius:16px;padding:28px;width:min(380px,90vw)}h1{margin:0 0 6px;font-size:20px}p{margin:0 0 14px;color:#8aa0ae;font-size:13px}
input{width:100%;box-sizing:border-box;padding:11px 12px;border-radius:10px;border:1px solid #24323c;background:#0d1419;color:#fff;font-size:22px;letter-spacing:6px;text-align:center}
button{margin-top:16px;width:100%;padding:11px;border:0;border-radius:10px;background:#0f766e;color:#fff;font-weight:700;font-size:15px;cursor:pointer}
.err{color:#fca5a5;font-size:13px;margin-top:10px}.qr{display:block;margin:0 auto 10px;background:#fff;border-radius:8px}.key{font:12px monospace;word-break:break-all;color:#cbd5e1}</style></head><body>
<form method="post" action="/login/code"><input type="hidden" name="t" value="${token}">
<h1>${adding ? 'Add Adal Keep Admin to your authenticator app' : 'The code from your authenticator app'}</h1>
${adding ? `<p>Open Google Authenticator (or Microsoft Authenticator, Authy) on your phone → + → scan this QR code. Then type the 6-digit code it shows.</p>${qr ? `<img class="qr" src="${qr}" width="220" height="220" alt="QR code">` : ''}<p class="key">Or type this key in the app: ${adding}</p>` : '<p>Open your authenticator app and type the 6-digit code shown for "Adal Keep Admin".</p>'}
<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\\d{6}" required autofocus>
<button>Open the panel</button>${error ? `<div class="err">${error}</div>` : ''}
</form></body></html>`)
}
