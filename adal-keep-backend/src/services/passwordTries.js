/**
 * passwordTries.js — an employee's password cannot be guessed (2026-12-02, the final review): POST
 * /api/employees/device-login had no limit on wrong passwords. Now 8 wrong in 10 minutes for one employee from one
 * computer → "Too many tries — wait 10 minutes" (429) for that employee there; a right password clears it.
 * (The agency sign-in, routes/userLogin.js, has its own limit already.) Off: ADAL_PASSWORD_TRIES=0.
 */
export const triesOn = (env = process.env) => env.ADAL_PASSWORD_TRIES !== '0'
const MAX = 8, WINDOW = 10 * 60000
const wrong = new Map()   // `${ip}|${employeeId}` → [times]
// one employee (by id) or one username (the older /api/auth/login), from one computer
const keyOf = (req) => `${String(req.socket?.remoteAddress || '')}|${Number(req.body?.employeeId) || String(req.body?.username || '').trim().toLowerCase()}`
const recent = (k, now = Date.now()) => { const l = (wrong.get(k) || []).filter(t => now - t < WINDOW); if (l.length) wrong.set(k, l); else wrong.delete(k); return l }

export function passwordTries(req, res, next) {
  if (!triesOn() || req.method !== 'POST') return next()
  const k = keyOf(req)
  if (recent(k).length >= MAX) return res.status(429).json({ error: 'Too many wrong passwords — wait 10 minutes', needs_password: true })
  const tried = !!String(req.body?.password || '')
  res.on('finish', () => {
    if (!tried) return
    if (res.statusCode === 401) { const l = recent(k); l.push(Date.now()); wrong.set(k, l); if (wrong.size > 2000) wrong.delete(wrong.keys().next().value) }
    else if (res.statusCode < 400) wrong.delete(k)
  })
  next()
}
export const _resetTries = () => wrong.clear()
