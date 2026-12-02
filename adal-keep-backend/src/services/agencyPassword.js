/**
 * One password for the whole agency (the owner, 2026-12-02: "in the portals page in settings, make me able to set only one
 * password for the agency"). Settings → Portals keeps it; every portal account (Musaned, LMIS, Tasheer, Enjaz, insurance)
 * whose own password is empty signs in with it, and an account with a password of its own keeps using that one.
 *
 * Stored only sealed by the vault (table agency_password, one row; accountVault.js locks and opens it like the account
 * tables). Never printed, never logged, never sent to the window: the window only learns whether one is set.
 *
 * Off: ADAL_AGENCY_PASSWORD=0 — every account uses only its own password, as before (the stored one is kept, unused).
 */
import { seal } from './accountVault.js'

const TABLE = 'agency_password'
export const agencyPasswordOn = () => process.env.ADAL_AGENCY_PASSWORD !== '0'

/** The agency password, opened ('' when none, or switched off). */
export async function agencyPassword(db) {
  if (!agencyPasswordOn() || !db) return ''
  const row = await db(TABLE).where('id', 1).first('password').catch(() => null)
  return String(row?.password || '')
}

/** Sets it ('' or null clears it). */
export async function setAgencyPassword(db, password) {
  const value = String(password ?? '')
  const now = new Date().toISOString()
  if (!value.trim()) { await db(TABLE).where('id', 1).del(); return { set: false } }
  const sealed = seal(value)
  if (await db(TABLE).where('id', 1).first('id')) await db(TABLE).where('id', 1).update({ password: sealed, updated_at: now })
  else await db(TABLE).insert({ id: 1, password: sealed, updated_at: now })
  return { set: true }
}

/** What the window may know: switched on, and whether one is set. */
export async function agencyPasswordStatus(db) {
  return { on: agencyPasswordOn(), set: !!(await agencyPassword(db)) }
}

/**
 * The rule every robot uses: an account without its own password gets the agency's (`password_from_agency: true`).
 * The account row is changed in place and returned; null stays null.
 */
export async function withAgencyPassword(db, acct) {
  if (!acct || typeof acct !== 'object' || String(acct.password || '').trim()) return acct
  const pw = await agencyPassword(db)
  if (pw) { acct.password = pw; acct.password_from_agency = true }
  return acct
}

/** For the account lists: does each row have a password of its own (the passwords are not changed). */
export const markOwnPassword = (rows) => (rows || []).map(r => ({ ...r, own_password: !!String(r.password || '').trim() }))
