/**
 * Sign in with a username and password (2026-12-01, the owner: "the 5 digit code is removed for
 * ever … we will be using username and password … it will be signed in always, and this page
 * appears at the start only").
 *
 * The accounts are the agency's Adal Keep users (users: username + bcrypt password, the
 * Employees page). This PC checks a password itself, so a sign-in works with no internet, and
 * answers with a long-lived sign-in (a token signed with the user's own login_secret — the users
 * table is the same on every PC of the agency, so every one of them takes it). The device keeps
 * it; nothing but Log out takes it away.
 *
 * Online (Supabase, adal-admin/supabase/keep-users.sql): the users go up to keep_users, so a new
 * phone or PC signs in from anywhere (keep_login) and finds this PC's addresses (keep_pcs, beaten
 * here). Adal Keep Admin makes, resets and turns users off there; this PC takes that in first.
 *
 * Off: ADAL_USER_LOGIN=0 (the 5-digit page again).
 */
import crypto from 'crypto'
import os from 'os'
import bcrypt from 'bcryptjs'

export const userLoginOn = () => process.env.ADAL_USER_LOGIN !== '0'
const norm = (u) => String(u || '').trim().toLowerCase()

/** The user with this username (or work phone), or null. */
export async function findUser(db, username) {
  const u = norm(username)
  if (!u) return null
  return (await db('users').whereRaw('LOWER(username) = ?', [u]).orWhere('phone_work', String(username).trim()).first()) || null
}

/** Right username and password, and not turned off: the user; else null. */
export async function checkPassword(db, username, password) {
  const user = await findUser(db, username)
  if (!user?.password || user.login_disabled) return null
  return (await bcrypt.compare(String(password || ''), user.password)) ? user : null
}

async function secretOf(db, user) {
  if (user.login_secret) return user.login_secret
  const s = crypto.randomBytes(32).toString('base64url')
  await db('users').where({ id: user.id }).update({ login_secret: s, updated_at: new Date().toISOString() })
  user.login_secret = s
  return s
}
const sign = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('base64url')

/** The long-lived sign-in for this user (kept on the device until Log out). */
export async function issueToken(db, user) {
  const body = Buffer.from(JSON.stringify({ u: norm(user.username), i: Date.now() })).toString('base64url')
  return `${body}.${sign(await secretOf(db, user), body)}`
}

/** A sign-in made by any PC of this agency: its user (still allowed), else null. */
export async function checkToken(db, token) {
  const [body, mac] = String(token || '').split('.')
  if (!body || !mac) return null
  let u = ''
  try { u = JSON.parse(Buffer.from(body, 'base64url').toString()).u } catch { return null }
  const user = await findUser(db, u)
  if (!user?.login_secret || user.login_disabled) return null
  const want = Buffer.from(sign(user.login_secret, body)), got = Buffer.from(mac)
  return want.length === got.length && crypto.timingSafeEqual(want, got) ? user : null
}

/** Does the agency have any user who can sign in? (None yet: the first one is made once.) */
export async function anyAccount(db) {
  return !!(await db('users').whereNotNull('password').where(q => q.whereNull('login_disabled').orWhere('login_disabled', false)).first().catch(() => null))
}

/** The first sign-in of an agency that has none (asked once, after the update). */
export async function makeFirst(db, { username, password, name }) {
  const u = String(username || '').trim()
  if (!u || /\s/.test(u) || u.length < 2) throw Object.assign(new Error('Type a username (no spaces)'), { status: 400 })
  if (String(password || '').length < 6) throw Object.assign(new Error('Use a password of 6 characters or more'), { status: 400 })
  if (await findUser(db, u)) throw Object.assign(new Error('That username is taken'), { status: 400 })
  const company = await db('companies').first().catch(() => null)
  const branch = company ? await db('branches').where({ company_id: company.id }).first().catch(() => null) : null
  const now = new Date().toISOString()
  const [id] = await db('users').insert({ username: u, name: String(name || u).slice(0, 60), password: await bcrypt.hash(String(password), 10), role: 'owner',
    company_id: company?.id ?? null, branch_id: branch?.id ?? null, created_at: now, updated_at: now })
  return db('users').where({ id }).first()
}

// --------------------------------------------------------------- online
/** Adal Keep Admin's changes (made, new password, off/on) into this PC's users. */
export async function takeAdminChanges(db, call, agency) {
  const rows = await call('GET', `/rest/v1/keep_users?agency_id=eq.${agency}&made_by=eq.admin&select=username,pass_hash,name,disabled`)
  let n = 0
  for (const r of Array.isArray(rows) ? rows : []) {
    const now = new Date().toISOString()
    const user = await findUser(db, r.username)
    if (user) {
      await db('users').where({ id: user.id }).update({ password: r.pass_hash, login_disabled: !!r.disabled, ...(r.name ? { name: r.name } : {}), updated_at: now })
    } else {
      const company = await db('companies').first().catch(() => null)
      const branch = company ? await db('branches').where({ company_id: company.id }).first().catch(() => null) : null
      await db('users').insert({ username: r.username, name: r.name || r.username, password: r.pass_hash, login_disabled: !!r.disabled, role: 'owner',
        company_id: company?.id ?? null, branch_id: branch?.id ?? null, created_at: now, updated_at: now })
    }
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
