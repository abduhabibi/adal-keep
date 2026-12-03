/**
 * openClock.js — "Open until" (the owner, 2026-12-03, approved after every question was answered).
 *
 *  - Adal Admin sets each agency's date (+1 / +3 / +6 / +12 months, an exact date, or never ends) and signs it with
 *    Adal's existing key (the licences' key; no new key). It is its own signed file, licenses/<main PC>.clock.json in
 *    Supabase (an older PC never sees a licence it cannot read), and every PC keeps the newest one in the settings row
 *    "open_clock", which the agency's PCs copy to each other on the LAN: all of them open and close together.
 *  - With no date from Admin yet: 21 days from the agency's first start (settings "clock_first_start", shared), and
 *    nothing already running closes before 2026-12-24.
 *  - The time it trusts (trustedNow): the newest time this PC has ever seen (it never goes back, kept on disk), set by
 *    Supabase's own clock whenever it is reached; between those, the time that has passed on this PC. A PC that is
 *    offline is never closed early because of that.
 *  - 7, 3 and 1 days before: a calm line "Adal Keep is open until <date> — call Adal 0995668080" (no price, no pay
 *    screen). After the date: 3 days with a red line. Then VIEW-ONLY: open, look, print, but no change (viewOnlyGuard
 *    refuses every write on the server), no new robot run (worker.readyJobsQuery finds none; a run already working
 *    finishes), no WhatsApp / Telegram sending. Nothing is deleted. Admin's Lock / Unlock are not touched.
 *  - Opening with no internet: one secret per agency (in the signed clock file; Admin shows its codes) and a 5-digit
 *    code that changes every 30 s, one per choice (+1, +3, +6, +12 months, never). The PC checks it (±2 steps of
 *    drift), each code works once, and the grant (signed with the agency's secret) is copied to the other PCs.
 * Off: ADAL_CLOCK=0 (always open, nothing shown); per agency: "never lock" in Admin.
 */
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { canonical, verifyManifest } from './updateChannel.js'

export const clockOn = (env = process.env) => env.ADAL_CLOCK !== '0'
export const DAY = 86400000
export const TRIAL_DAYS = 21
export const GRACE_DAYS = 3
export const FLOOR = Date.parse('2026-12-24T00:00:00Z')   // nothing already running closes before this
export const PHONE = '0995668080'
export const CHOICES = { m1: 1, m3: 3, m6: 6, m12: 12, never: 0 }
const STEP_MS = 30000, DRIFT = 2
const HERE = path.dirname(fileURLToPath(import.meta.url))
const SEEN = () => process.env.ADAL_CLOCK_SEEN || path.join(HERE, '..', '..', 'data', 'clock-seen.json')

// ── The time it trusts ─────────────────────────────────────────────────────────────────────────────────────────
let seen = null   // { max, server, local } — max: newest time ever seen; server/local: Supabase's time and this PC's at that moment
const readSeen = () => { if (!seen) { try { seen = JSON.parse(fs.readFileSync(SEEN(), 'utf8')) } catch { seen = {} } } return seen }
let wroteAt = 0
function keepSeen(force = false) {
  if (!force && Date.now() - wroteAt < 60000) return
  wroteAt = Date.now()
  try { fs.mkdirSync(path.dirname(SEEN()), { recursive: true }); fs.writeFileSync(SEEN() + '.tmp', JSON.stringify(seen)); fs.renameSync(SEEN() + '.tmp', SEEN()) } catch {}
}
// While Adal Keep keeps running: the time passed is measured by the steady timer (a PC clock moved ahead or back does not move it).
let steady = null   // { server, mono } — Supabase's time and the steady timer at that moment, in this run only
const monoNow = () => Number(process.hrtime.bigint() / 1000000n)
/** now: this PC's clock; mono: the steady timer in ms (tests give fake ones). */
export function trustedNow(now = Date.now(), mono = monoNow()) {
  const s = readSeen()
  let t = now
  // Since Supabase's clock was last read: its time plus what has passed (in this run: by the steady timer; after a
  // restart: by this PC's clock, up to 60 days).
  if (steady && mono >= steady.mono) t = steady.server + (mono - steady.mono)
  else if (s.server && s.local && now >= s.local && now - s.local < 60 * DAY) t = s.server + (now - s.local)
  const out = Math.max(t, Number(s.max) || 0)
  if (out > (Number(s.max) || 0)) { s.max = out; keepSeen() }
  return out
}
/** Supabase's (or a peer's) clock read now: the trusted time follows it (and never goes back). */
export function sawServerTime(serverMs, now = Date.now(), mono = monoNow()) {
  if (!Number.isFinite(serverMs) || serverMs <= 0) return
  steady = { server: serverMs, mono }
  const s = readSeen()
  s.server = serverMs; s.local = now; s.max = Math.max(Number(s.max) || 0, serverMs)
  keepSeen(true)
}
export const _resetSeenForTests = () => { seen = {}; wroteAt = 0; steady = null; try { fs.rmSync(SEEN(), { force: true }) } catch {} }

// ── The signed clock file ──────────────────────────────────────────────────────────────────────────────────────
/** What Adal signs: { pc, until (ms, or null = never ends), never_lock, secret, set_at }. */
export const clockPart = (c = {}) => ({
  pc: String(c.pc || ''), until: c.until == null ? null : Number(c.until), never_lock: !!c.never_lock,
  secret: String(c.secret || ''), set_at: String(c.set_at || ''),
})
export function verifyClock(file) {
  if (!file?.clock || !file?.signature) return null
  const c = clockPart(file.clock)
  if (!/^\d{6}$/.test(c.pc) || !c.set_at) return null
  return verifyManifest(c, file.signature) ? c : null
}
const KEY = 'open_clock', GRANT = 'clock_grant', USED = 'clock_codes_used', FIRST = 'clock_first_start'
const getSetting = async (db, k) => { const r = await db('settings').where({ key: k }).first().catch(() => null); try { return r?.value ? JSON.parse(r.value) : null } catch { return null } }
async function putSetting(db, k, v) {
  const now = new Date().toISOString(), value = JSON.stringify(v)
  if (await db('settings').where({ key: k }).first()) await db('settings').where({ key: k }).update({ value, updated_at: now })
  else await db('settings').insert({ key: k, value, created_at: now, updated_at: now })
}
/** A signed clock file from Supabase or another PC: kept when it is Adal's and newer. → true when it changed. */
export async function keepClockFile(db, file) {
  const c = verifyClock(file)
  if (!c) return false
  const had = await getSetting(db, KEY)
  if (had && verifyClock(had) && String(had.clock.set_at) >= c.set_at) return false
  await putSetting(db, KEY, { clock: c, signature: file.signature })
  state.at = 0
  return true
}

// ── The 5-digit codes ──────────────────────────────────────────────────────────────────────────────────────────
export function codeFor(secret, choice, step) {
  const h = crypto.createHmac('sha256', String(secret)).update(`${choice}:${step}`).digest()
  return String(h.readUInt32BE(h[h.length - 1] & 0x0f) % 100000).padStart(5, '0')
}
export const stepOf = (ms) => Math.floor(ms / STEP_MS)
/** Admin's view: the code of each choice now, and how many seconds it has left. */
export function codesNow(secret, now = Date.now()) {
  const step = stepOf(now)
  return { step, left: Math.ceil(((step + 1) * STEP_MS - now) / 1000), codes: Object.fromEntries(Object.keys(CHOICES).map(k => [k, codeFor(secret, k, step)])) }
}
/** Which choice a code is (±2 steps), or null. */
export function matchCode(secret, code, now = Date.now()) {
  const c = String(code || '').replace(/\D/g, '')
  if (c.length !== 5 || !secret) return null
  const step = stepOf(now)
  for (let d = -DRIFT; d <= DRIFT; d++) for (const k of Object.keys(CHOICES)) if (codeFor(secret, k, step + d) === c) return { choice: k, step: step + d }
  return null
}
const macOf = (secret, g) => crypto.createHmac('sha256', String(secret)).update(canonical({ until: g.until, choice: g.choice, step: g.step, at: g.at })).digest('base64')
export function addMonths(ms, n) { const d = new Date(ms); d.setUTCMonth(d.getUTCMonth() + n); return d.getTime() }

// ── Where the agency stands ────────────────────────────────────────────────────────────────────────────────────
/**
 * { on, mode: 'open' | 'warn' | 'grace' | 'view-only', until (ms or null), daysLeft, never, source, line }.
 * now: the trusted time (tests give one).
 */
export async function clockState(db, now = trustedNow()) {
  if (!clockOn()) return { on: false, mode: 'open', until: null, never: true }
  const file = await getSetting(db, KEY)
  const c = file ? verifyClock(file) : null
  let until, source, never = false, setAt = c?.set_at || ''
  if (c) {
    if (c.never_lock || c.until == null) { never = true; until = null; source = c.never_lock ? 'never lock' : 'never ends' } else { until = c.until; source = 'Adal' }
  } else {
    let first = Number(await getSetting(db, FIRST))
    if (!first) { first = now; await putSetting(db, FIRST, first).catch(() => {}) }
    until = Math.max(first + TRIAL_DAYS * DAY, FLOOR); source = 'trial'
  }
  // A code typed on a PC (no internet), newer than Admin's word: it counts (checked with the agency's secret).
  const g = await getSetting(db, GRANT)
  if (g && c?.secret && g.mac === macOf(c.secret, g) && String(g.at) > setAt && !c.never_lock) {
    if (g.until == null) { never = true; until = null; source = 'code: never ends' } else if (!never) { until = Math.max(until || 0, g.until); source = 'code' }
  }
  if (never) return { on: true, mode: 'open', until: null, never: true, source, phone: PHONE }
  const left = until - now
  const daysLeft = Math.ceil(left / DAY)
  const mode = left > 7 * DAY ? 'open' : left > 0 ? 'warn' : left > -GRACE_DAYS * DAY ? 'grace' : 'view-only'
  return { on: true, mode, until, daysLeft, never: false, source, phone: PHONE, graceEnds: until + GRACE_DAYS * DAY, hasCodes: !!c?.secret }
}

/** A code typed on this PC: { ok, until, choice } or { ok: false, error }. */
export async function useCode(db, code, now = trustedNow()) {
  const file = await getSetting(db, KEY)
  const c = file ? verifyClock(file) : null
  if (!c?.secret) return { ok: false, error: 'This agency has no unlock codes yet: Adal sets them in Adal Admin.' }
  const m = matchCode(c.secret, code, now)
  if (!m) return { ok: false, error: 'That code is not right (or too old): ask Adal for the code shown now.' }
  const used = (await getSetting(db, USED)) || []
  if (used.includes(`${m.choice}:${m.step}`)) return { ok: false, error: 'That code was used already: ask Adal for the next one.' }
  const st = await clockState(db, now)
  const months = CHOICES[m.choice]
  const g = { until: months ? addMonths(Math.max(st.until || 0, now), months) : null, choice: m.choice, step: m.step, at: new Date(now).toISOString() }
  g.mac = macOf(c.secret, g)
  await putSetting(db, GRANT, g)
  await putSetting(db, USED, [...used, `${m.choice}:${m.step}`].slice(-200))
  state.at = 0
  console.log(`[clock] opened with a code: ${m.choice}${g.until ? ` → until ${new Date(g.until).toISOString().slice(0, 10)}` : ' → never ends'}`)
  return { ok: true, until: g.until, choice: m.choice }
}

// ── Kept in memory for the guards (refreshed every 30 s) ──────────────────────────────────────────────────────
const state = { at: 0, value: { mode: 'open' }, db: null, busy: false }
export function viewOnlyNow(db = null) {
  if (!clockOn()) return false
  if (db) state.db = db
  if (state.db && Date.now() - state.at > 30000 && !state.busy) {
    state.busy = true
    clockState(state.db).then(v => { state.value = v; state.at = Date.now() }).catch(() => {}).finally(() => { state.busy = false })
  }
  return state.value.mode === 'view-only'
}
export const _setStateForTests = (v) => { state.value = v; state.at = Date.now() }

// What still works when view-only: signing in and out, the code, the PCs' copying, the status, looking and printing.
const ALLOWED = /^\/api\/(clock|login|auth|pc-access|sync|subscription|setup|health|employees\/device-login|employees\/logout|staff\/(login|logout)|mobile\/(ping|pair)|companion\/info|backup|export)\b|\/(preview|print|download|prepare)\b/
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
export const VIEW_ONLY_ERROR = `Adal Keep is view-only now: its open-until date has passed. You can look and print. Call Adal ${PHONE}.`
/** Express guard for /api: no change while view-only (looking and printing go on). */
export function viewOnlyGuard(req, res, next) {
  if (!WRITE.has(req.method) || ALLOWED.test(req.originalUrl.split('?')[0])) return next()
  if (!viewOnlyNow(req.app?.locals?.db)) return next()
  res.status(403).json({ error: VIEW_ONLY_ERROR, view_only: true })
}

// ── Reading Admin's file ───────────────────────────────────────────────────────────────────────────────────────
/** Supabase: this PC's clock file (and the one of the PC it follows), with Supabase's time. */
export async function fetchClock(db, { cloud = null, pcs = [] } = {}) {
  if (!clockOn()) return false
  let changed = false
  try {
    const c = cloud || await import('./chatCloud.js')
    if (!c.chatConfigured()) return false
    const { BUCKET } = await import('./updateChannel.js')
    const kept = await getSetting(db, KEY)
    const list = [...new Set([...pcs, kept?.clock?.pc].filter(p => /^\d{6}$/.test(String(p || ''))))]
    for (const pc of list) {
      const res = await c.cloudCall(db, 'GET', `/storage/v1/object/authenticated/${BUCKET}/licenses/${pc}.clock.json?t=${Date.now()}`, undefined, { raw: true, headers: { 'Cache-Control': 'no-cache' } }).catch(() => null)
      const date = Date.parse(res?.headers?.get?.('date') || '')
      if (date) sawServerTime(date)
      if (res?.ok && await keepClockFile(db, await res.json().catch(() => null))) changed = true
    }
  } catch (e) { console.warn('[clock]', e.message) }
  return changed
}
/** Started once by main.js: reads Admin's file now and every minute. */
export function startClock(db, pcs = () => []) {
  if (!clockOn()) return
  state.db = db
  const go = () => fetchClock(db, { pcs: pcs() }).catch(() => {})
  setTimeout(go, 15000).unref?.()
  setInterval(go, 60000).unref?.()   // Admin's new date reaches a PC that is online within about a minute (the others: over the LAN)
}
