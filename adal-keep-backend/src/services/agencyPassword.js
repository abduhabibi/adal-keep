/**
 * One password for the agency (the owner, 2026-12-02: "make me able to set only one password for the agency"):
 * Settings → Portals keeps it, locked in the vault (settings key agency_portal_password, "enc:v1:…"), and every
 * portal account with no password of its own logs in with it. An account's own password always wins.
 *
 * It is filled in where every account is read (accountVault openRow, through knex), so each robot and session
 * keeper gets it as if the account had it. It never goes to a browser: the accounts lists show such an account's
 * password empty (stripForList), and the settings route answers only whether it is set.
 * Off: ADAL_AGENCY_PASSWORD=0 — accounts as before (their own passwords only), the routes answer 404.
 */
import { seal, open, setAfterOpen } from './accountVault.js'

export const KEY = 'agency_portal_password'
export const agencyPasswordOn = () => process.env.ADAL_AGENCY_PASSWORD !== '0'
const USED = Symbol('agencyPassword')

let cached = ''
let timer = null

/** An account row (from any of the account tables) without its own password: the agency's. */
export function fillAgencyPassword(r) {
  if (!cached || !agencyPasswordOn() || !r || typeof r !== 'object' || Array.isArray(r)) return r
  if (!('password' in r) || r.password) return r
  if (!('username' in r) && !('login_value' in r) && !('phone' in r)) return r
  r.password = cached
  Object.defineProperty(r, USED, { value: true, enumerable: false })
  return r
}
setAfterOpen(fillAgencyPassword)

/** What an accounts list sends to the browser: the agency password never in it. */
export const stripForList = (rows) => (Array.isArray(rows) ? rows.map(r => (r?.[USED] ? { ...r, password: '', uses_agency_password: true } : r)) : rows)

export async function loadAgencyPassword(db) {
  try {
    const row = await db('settings').where('key', KEY).first()
    cached = (row?.value && open(row.value)) || ''
  } catch { cached = '' }
  return !!cached
}

export async function setAgencyPassword(db, password) {
  const pw = String(password ?? '').trim() ? String(password) : ''
  const now = new Date().toISOString()
  const value = pw ? seal(pw) : ''
  const had = await db('settings').where('key', KEY).first()
  if (had) await db('settings').where('key', KEY).update({ value, updated_at: now })
  else await db('settings').insert({ key: KEY, value, created_at: now, updated_at: now })
  cached = pw
  return !!pw
}

/** Read again now and then: another PC of the agency may have set it (the settings row comes over with the rest). */
export function keepAgencyPasswordFresh(db, ms = 30000) {
  if (!agencyPasswordOn()) return
  loadAgencyPassword(db)
  clearInterval(timer)
  timer = setInterval(() => loadAgencyPassword(db), ms)
  timer.unref?.()
}

export const hasAgencyPassword = () => agencyPasswordOn() && !!cached

/** GET / POST /api/portals/agency-password — the answer is only { on, set }, never the password. */
export function agencyPasswordRoutes(express) {
  const r = express.Router()
  r.get('/portals/agency-password', async (req, res) => {
    if (!agencyPasswordOn()) return res.status(404).json({ on: false })
    await loadAgencyPassword(req.app.locals.db)
    res.set('Cache-Control', 'no-store').json({ on: true, set: !!cached })
  })
  r.post('/portals/agency-password', async (req, res) => {
    if (!agencyPasswordOn()) return res.status(404).json({ on: false })
    try {
      const set = await setAgencyPassword(req.app.locals.db, req.body?.password)
      console.log(`[portals] agency password ${set ? 'set' : 'cleared'}`)
      res.json({ ok: true, on: true, set })
    } catch (e) { res.status(500).json({ error: e.message }) }
  })
  return r
}
