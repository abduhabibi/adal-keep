/**
 * Sign in to the agency (2026-12-01, the owner: "the password that the login page is asking for is not the password
 * we set before for employee, it is a username and password for a specific agency, and the other passwords are also in
 * supabase but it will be asked once you are in the agency dashboard").
 *
 * One account per agency (e.g. "nuzla" for Adal Nuzla), made and reset in Adal Keep Admin and held in Supabase
 * (keep_agency_accounts, adal-admin/supabase/keep-agency-accounts.sql). Every PC of the agency keeps a copy of it
 * (settings "agency_login": the username, the bcrypt hash, on/off and its own signing key — the settings table is the
 * same on every PC), so a sign-in works with no internet. The answer is a long-lived sign-in signed with that key: the
 * device keeps it, every PC of the agency takes it, a new password does not end it, only Log out (or Admin turning the
 * account off) does. Employee passwords are not used here: they stay as they are, asked inside the dashboard.
 *
 * Until Admin made the agency's account, nothing changes: a PC or window that is in stays in (the old door).
 * Off: ADAL_USER_LOGIN=0 (the 5-digit page again).
 */
import crypto from 'crypto'
import os from 'os'
import bcrypt from 'bcryptjs'

export const userLoginOn = () => process.env.ADAL_USER_LOGIN !== '0'
const norm = (u) => String(u || '').trim().toLowerCase()
const ACCOUNT_KEY = 'agency_login'

/** The agency's sign-in kept on this PC: { username, pass_hash, disabled, secret } or null. */
export async function agencyAccount(db) {
  const row = await db('settings').where({ key: ACCOUNT_KEY }).first().catch(() => null)
  try { const a = JSON.parse(row?.value || 'null'); return a?.username && a?.pass_hash ? a : null } catch { return null }
}
/** Admin's account in (username, hash, on/off): the signing key stays (a new password never signs anyone out). */
export async function saveAgencyAccount(db, { username, pass_hash, disabled = false, signout_epoch = 0 }) {
  const old = await agencyAccount(db)
  const epoch = Math.max(Number(signout_epoch) || 0, Number(old?.epoch) || 0)
  const a = { username: norm(username), pass_hash, disabled: !!disabled, epoch, secret: old?.secret || crypto.randomBytes(32).toString('base64url'), updated_at: new Date().toISOString() }
  if (old && old.username === a.username && old.pass_hash === a.pass_hash && !!old.disabled === a.disabled && (Number(old.epoch) || 0) === epoch) return old
  const now = new Date().toISOString()
  if (await db('settings').where({ key: ACCOUNT_KEY }).first()) await db('settings').where({ key: ACCOUNT_KEY }).update({ value: JSON.stringify(a), updated_at: now })
  else await db('settings').insert({ key: ACCOUNT_KEY, value: JSON.stringify(a), created_at: now, updated_at: now })
  return a
}
export async function hasAgencyAccount(db) { const a = await agencyAccount(db); return !!a && !a.disabled }

/** The agency's username and password, right and on: the account; else null (never another agency's: only its own is here). */
export async function checkAgency(db, username, password) {
  const a = await agencyAccount(db)
  if (!a || a.disabled || norm(username) !== a.username) return null
  return (await bcrypt.compare(String(password || ''), a.pass_hash)) ? a : null
}

/** An employee (Admin resets their password; they sign in inside the dashboard, not here). */
export async function findUser(db, username) {
  const u = norm(username)
  if (!u) return null
  return (await db('users').whereRaw('LOWER(username) = ?', [u]).first()) || null
}

const sign = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('base64url')
/** The long-lived sign-in (kept on the device until Log out). */
export function issueToken(a) {
  const body = Buffer.from(JSON.stringify({ a: a.username, e: Number(a.epoch) || 0, i: Date.now() })).toString('base64url')
  return `${body}.${sign(a.secret, body)}`
}
/** A sign-in made by any PC of this agency, the account still on: the account; else null. */
export async function checkToken(db, token) { return (await readToken(db, token)).account }
/**
 * { account } for a good sign-in; { signedOut: true } for one of this agency made before Adal Keep Admin's "Sign out
 * every device" (the window then asks for the agency's sign-in again — the only time it is forgotten besides Log out).
 */
export async function readToken(db, token) {
  const [body, mac] = String(token || '').split('.')
  if (!body || !mac) return {}
  let t = {}
  try { t = JSON.parse(Buffer.from(body, 'base64url').toString()) } catch { return {} }
  const a = await agencyAccount(db)
  if (!a?.secret || a.disabled || t.a !== a.username) return {}
  const want = Buffer.from(sign(a.secret, body)), got = Buffer.from(mac)
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return {}
  if ((Number(t.e) || 0) < (Number(a.epoch) || 0)) return { signedOut: true }
  return { account: a }
}

// --------------------------------------------------------------- online
/** The agency's account as Adal Keep Admin set it (keep_agency_accounts) into this PC. True when there is one. */
export async function takeAgencyAccount(db, call, agency) {
  let rows
  try { rows = await call('GET', `/rest/v1/keep_agency_accounts?agency_id=eq.${agency}&select=username,pass_hash,disabled,signout_epoch`) }
  catch (e) { if (!/signout_epoch/.test(e.message)) throw e; rows = await call('GET', `/rest/v1/keep_agency_accounts?agency_id=eq.${agency}&select=username,pass_hash,disabled`) }   // (keep-sign-out.sql not run yet)
  const [r] = rows || []
  if (!r?.username || !r?.pass_hash) return false
  const before = Number((await agencyAccount(db))?.epoch) || 0
  const a = await saveAgencyAccount(db, r)
  if ((Number(a.epoch) || 0) > before) await signOutWindows()
  return true
}

/**
 * Admin's "Sign out every device": the windows' door keys that came with the agency sign-in off this PC's list (not
 * suspended: they come back with the sign-in). Every window, these and the ones from before, sees the newer epoch
 * (GET /login/state) and asks for the agency's sign-in. The Companion programs' own keys stay (their sync, own copy and
 * robots go on), and so do this PC's data, robots, sync and backups. Off: ADAL_SIGN_OUT_ALL=0.
 */
export async function signOutWindows() {
  if (process.env.ADAL_SIGN_OUT_ALL === '0') return 0
  const G = await import('./networkGate.js')
  let n = 0
  for (const p of G.list()) if (!p.suspended && p.by_account === 'agency sign-in') { G.remove(p.id); n++ }
  console.log(`[login] Adal Keep Admin signed every device of the agency out: ${n} computer(s) off this PC's list; windows and phones ask for the agency sign-in`)
  return n
}

/** Adal Keep Admin's changes to employees (a new password, off/on) into this PC's users. */
export async function takeAdminChanges(db, call, agency) {
  const rows = await call('GET', `/rest/v1/keep_users?agency_id=eq.${agency}&made_by=eq.admin&select=username,pass_hash,name,disabled`)
  let n = 0
  for (const r of Array.isArray(rows) ? rows : []) {
    const user = await findUser(db, r.username)
    if (!user) continue   // (employees are made in the dashboard, Employees page)
    await db('users').where({ id: user.id }).update({ password: r.pass_hash, login_disabled: !!r.disabled, ...(r.name ? { name: r.name } : {}), updated_at: new Date().toISOString() })
    n++
  }
  return n
}

/** This PC's users up to keep_users (Admin's changes taken in first). The usernames another agency has: back. */
export async function publishUsers(db, call) {
  const users = await db('users').whereNotNull('password').select('username', 'password', 'name', 'login_disabled')
  const taken = await call('POST', '/rest/v1/rpc/keep_publish_users', { p_users: users.map(u => ({ username: norm(u.username), pass_hash: u.password, name: u.name, disabled: !!u.login_disabled })) })
  return Array.isArray(taken) ? taken : []
}

/** This PC's addresses on the office network (a signed-in device finds it by them). */
export function lanAddresses() {
  const out = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address)
  }
  return out.slice(0, 8)
}
export async function beat(call, { pc, name, port }) {
  await call('POST', '/rest/v1/rpc/keep_pc_beat', { p_pc: pc, p_name: name, p_ips: lanAddresses(), p_port: port })
}

let timer = null, busy = null
export const loginStatus = { at: 0, error: null, taken: [] }
/** One round: Admin's changes in, the users up, this PC's addresses. */
export async function loginRound(db) {
  if (busy) return busy
  busy = (async () => {
    const { cloudCall, cloudAgencyId, chatConfigured } = await import('./chatCloud.js')
    if (!chatConfigured()) return   // (no online address on this PC: nothing to do)
    const { cloudOn } = await import('./cloudSync.js')
    if (!(await cloudOn(db).catch(() => false))) return
    const call = (method, p, body) => cloudCall(db, method, p, body)
    const agency = await cloudAgencyId(db)
    if (!agency) return
    await takeAgencyAccount(db, call, agency).catch(e => { if (!/keep_agency_accounts|does not exist|404/.test(e.message)) throw e })
    await takeAdminChanges(db, call, agency).catch(e => { if (!/keep_users|does not exist|404/.test(e.message)) throw e })
    loginStatus.taken = await publishUsers(db, call).catch(e => { console.warn('[login] users online:', e.message); return loginStatus.taken })
    if (loginStatus.taken.length) console.warn(`[login] taken by another agency (rename them): ${loginStatus.taken.join(', ')}`)
    await beat(call, { pc: os.hostname(), name: os.hostname(), port: Number(process.env.PORT) || 4000 }).catch(e => console.warn('[login] PC address online:', e.message))
    loginStatus.at = Date.now(); loginStatus.error = null
  })().catch(e => { loginStatus.error = e.message }).finally(() => { busy = null })
  return busy
}
export function startUserLogin(db) {
  if (!userLoginOn() || timer) return
  setTimeout(() => loginRound(db), 90_000)
  timer = setInterval(() => loginRound(db), 5 * 60_000)
  import('./changes.js').then(c => c.onChanged(({ tables }) => { if (tables.includes('users')) setTimeout(() => loginRound(db), 3000) })).catch(() => {})
}
