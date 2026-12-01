/**
 * /api/login — sign in to the agency with its own username and password (services/userLogin.js), not an employee's.
 *   GET  /login/state           { on, accounts, here } — accounts: the agency's sign-in is set (Admin), so the page shows
 *   POST /login {username, password, name}  right: { user, token, key } (key: this PC's door, for another computer)
 *   POST /login/token {token, name}         the long-lived sign-in again (any PC of the agency): { user, key }
 *   POST /login/check {token}               is the sign-in this agency's? { ok } (lets nothing in)
 *   POST /login/logout                       Log out: this window's key off the list
 * Off: ADAL_USER_LOGIN=0.
 */
import express from 'express'
import { isLocal, admitSignedIn, setKeyCookie, keyOf, remove } from '../services/networkGate.js'
import { userLoginOn, checkAgency, readToken, issueToken, hasAgencyAccount, agencyAccount, loginRound } from '../services/userLogin.js'

const router = express.Router()
const off = (req, res, next) => userLoginOn() ? next() : res.status(404).json({ error: 'Signing in with a username is off on this PC' })
// The device belongs to the agency now: its name for the page (no employee is signed in by this).
const who = async (db, a) => ({ username: a.username, name: (await db('companies').first().catch(() => null))?.name || a.username, agency: true })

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
  const r = admitSignedIn(req, req.body?.name || 'Office PC', 'agency sign-in', { cid: String(req.body?.cid || '').slice(0, 128), device: String(req.body?.device || '') })
  if (r.suspended) { res.status(403).json({ error: 'This computer was suspended', suspended: true }); return false }
  setKeyCookie(res, r.key)
  return r.key
}

router.get('/login/state', async (req, res) => {
  if (!userLoginOn()) return res.json({ on: false })
  res.json({ on: true, accounts: await hasAgencyAccount(req.app.locals.db), epoch: Number((await agencyAccount(req.app.locals.db))?.epoch) || 0, here: isLocal(req) })
})

router.post('/login', off, async (req, res) => {
  if (tooMany(req)) return res.status(429).json({ error: 'Too many tries — wait 10 minutes' })
  const db = req.app.locals.db
  try {
    let a = await checkAgency(db, req.body?.username, req.body?.password)
    // Set or reset in Adal Keep Admin a moment ago: its account in once, then looked at again.
    if (!a) { await loginRound(db).catch(() => {}); a = await checkAgency(db, req.body?.username, req.body?.password) }
    if (!a) { missed(req); return res.status(401).json({ error: 'Wrong username or password' }) }
    const key = door(req, res, a)
    if (key === false) return
    console.log(`[login] the agency signed in${key ? ` on ${String(req.body?.name || 'another computer').slice(0, 60)}` : ''}`)
    res.json({ ok: true, user: await who(db, a), token: issueToken(a), epoch: Number(a.epoch) || 0, ...(key ? { key } : {}) })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

router.post('/login/token', off, async (req, res) => {
  if (tooMany(req)) return res.status(429).json({ error: 'Too many tries — wait 10 minutes' })
  try {
    const { account: a, signedOut } = await readToken(req.app.locals.db, req.body?.token)
    if (signedOut) return res.status(401).json({ error: 'Adal signed every device of the agency out: sign in again with the agency account', again: true, signed_out: true })
    if (!a) { missed(req); return res.status(401).json({ error: "Sign in again with the agency's username and password", again: true }) }
    const key = door(req, res, a)
    if (key === false) return
    res.json({ ok: true, user: await who(req.app.locals.db, a), ...(key ? { key } : {}) })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// Is this a PC of the agency this sign-in belongs to? (AdalKeep.exe looking for its PC at a new
// address.) Lets nothing in, gives no key.
router.post('/login/check', off, async (req, res) => {
  if (tooMany(req)) return res.status(429).json({ ok: false })
  try {
    const { account, signedOut } = await readToken(req.app.locals.db, req.body?.token)
    if (!account && !signedOut) missed(req)
    res.json({ ok: !!account, ...(signedOut ? { signed_out: true } : {}) })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// (No agency sign-in made on a PC: Adal Keep Admin sets it. Until then a window that is in stays in.)
router.post('/login/first', (req, res) => res.status(410).json({ error: 'The agency sign-in is set in Adal Keep Admin' }))

router.post('/login/logout', off, (req, res) => {
  // This window's own key off this PC's list (the sign-in itself is forgotten by the window).
  const k = keyOf(req)
  if (k && req.pcAccess?.id) remove(req.pcAccess.id)
  res.setHeader('Set-Cookie', 'adal_pc=; Path=/; Max-Age=0')
  res.json({ ok: true })
})

export default router
