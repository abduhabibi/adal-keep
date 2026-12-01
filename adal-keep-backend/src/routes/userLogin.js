/**
 * /api/login — sign in with a username and password (services/userLogin.js).
 *   GET  /login/state           { on, accounts, here } — on: the username page (off: the 5-digit one)
 *   POST /login {username, password, name}  right: { user, token, key } (key: this PC's door, for another computer)
 *   POST /login/token {token, name}         the long-lived sign-in again (any PC of the agency): { user, key }
 *   POST /login/check {token}               is the sign-in this agency's? { ok } (lets nothing in)
 *   POST /login/first {username, password}  (a window let in already, asked once after the update) a sign-in of the agency, or a new one
 *   POST /login/logout                       Log out: this window's key off the list
 * Off: ADAL_USER_LOGIN=0.
 */
import express from 'express'
import { isLocal, admitSignedIn, setKeyCookie, keyOf, remove } from '../services/networkGate.js'
import { userLoginOn, findUser, checkPassword, checkToken, issueToken, anyAccount, makeFirst, loginRound } from '../services/userLogin.js'

const router = express.Router()
const off = (req, res, next) => userLoginOn() ? next() : res.status(404).json({ error: 'Signing in with a username is off on this PC' })
const who = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role })

// At most 10 wrong tries in 10 minutes per address (no guessing passwords).
const misses = new Map()
const tooMany = (req) => {
  const ip = String(req.socket?.remoteAddress || ''), now = Date.now()
  const recent = (misses.get(ip) || []).filter(t => now - t < 10 * 60000)
  misses.set(ip, recent)
  return recent.length >= 10
}
const missed = (req) => misses.get(String(req.socket?.remoteAddress || ''))?.push(Date.now())

/** Another computer: a key on this PC's list (no "Yes" asked: the password proves it). */
function door(req, res, user) {
  if (isLocal(req) && !req.headers['x-adal-cloud']) return null
  const r = admitSignedIn(req, req.body?.name || 'Office PC', user.username, { cid: String(req.body?.cid || '').slice(0, 128), device: String(req.body?.device || '') })
  if (r.suspended) { res.status(403).json({ error: 'This computer was suspended', suspended: true }); return false }
  setKeyCookie(res, r.key)
  return r.key
}

router.get('/login/state', async (req, res) => {
  if (!userLoginOn()) return res.json({ on: false })
  res.json({ on: true, accounts: await anyAccount(req.app.locals.db), here: isLocal(req) })
})

router.post('/login', off, async (req, res) => {
  if (tooMany(req)) return res.status(429).json({ error: 'Too many tries — wait 10 minutes' })
  const db = req.app.locals.db
  try {
    let user = await checkPassword(db, req.body?.username, req.body?.password)
    // Made in Adal Keep Admin a moment ago: its changes in once, then looked at again.
    if (!user) { await loginRound(db).catch(() => {}); user = await checkPassword(db, req.body?.username, req.body?.password) }
    if (!user) { missed(req); return res.status(401).json({ error: 'Wrong username or password' }) }
    const key = door(req, res, user)
    if (key === false) return
    console.log(`[login] ${user.username} signed in${key ? ` on ${String(req.body?.name || 'another computer').slice(0, 60)}` : ''}`)
    res.json({ ok: true, user: who(user), token: await issueToken(db, user), ...(key ? { key } : {}) })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

router.post('/login/token', off, async (req, res) => {
  if (tooMany(req)) return res.status(429).json({ error: 'Too many tries — wait 10 minutes' })
  try {
    const user = await checkToken(req.app.locals.db, req.body?.token)
    if (!user) { missed(req); return res.status(401).json({ error: 'Sign in again with your username and password', again: true }) }
    const key = door(req, res, user)
    if (key === false) return
    res.json({ ok: true, user: who(user), ...(key ? { key } : {}) })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// Is this a PC of the agency this sign-in belongs to? (AdalKeep.exe looking for its PC at a new
// address.) Lets nothing in, gives no key.
router.post('/login/check', off, async (req, res) => {
  if (tooMany(req)) return res.status(429).json({ ok: false })
  try {
    const ok = !!(await checkToken(req.app.locals.db, req.body?.token))
    if (!ok) missed(req)
    res.json({ ok })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

router.post('/login/first', off, async (req, res) => {
  // Only a window that is in already (this PC, or a computer let in): nobody else makes the agency's sign-in.
  if (!(isLocal(req) && !req.headers['x-adal-cloud']) && !req.pcAccess) return res.status(403).json({ error: 'Only on a PC of the agency' })
  const db = req.app.locals.db
  try {
    // Asked once after the update, of a window that is in already (nobody locked out): a username
    // the agency has is a sign-in (its password); a new one is made with this password.
    let user = await findUser(db, req.body?.username)
    if (user) {
      user = await checkPassword(db, req.body?.username, req.body?.password)
      if (!user) return res.status(401).json({ error: 'That username has another password — or choose a new username' })
    } else user = await makeFirst(db, req.body || {})
    loginRound(db).catch(() => {})
    res.json({ ok: true, user: who(user), token: await issueToken(db, user) })
  } catch (e) { res.status(e.status || 500).json({ error: e.message }) }
})

router.post('/login/logout', off, (req, res) => {
  // This window's own key off this PC's list (the sign-in itself is forgotten by the window).
  const k = keyOf(req)
  if (k && req.pcAccess?.id) remove(req.pcAccess.id)
  res.setHeader('Set-Cookie', 'adal_pc=; Path=/; Max-Age=0')
  res.json({ ok: true })
})

export default router
