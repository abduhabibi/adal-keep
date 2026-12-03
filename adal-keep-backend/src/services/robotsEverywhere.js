/**
 * robotsEverywhere.js — the robots work on every PC of the agency, not only on the main PC (the owner, 2026-11-27:
 * "Main may be off while a Companion works; Main is only a name for connecting the PCs").
 *
 * Where may this PC's Adal Robots take runs from its own queue?
 *  - the main PC: always (as before);
 *  - a Companion with its own full copy: while it holds the main role, or while the main PC has not answered this
 *    PC's copying for 45 s (120 s when it was never reached since the start). While the main PC answers, the main PC
 *    runs the robots and drives this PC's browser over the office network, as before.
 * The server (it has the copying) writes the answer to data/robots-here.json every 5 s, good for 15 s; Adal Robots
 * (its own process) reads it. ADAL_ROBOTS_HERE=1|0 forces it (a test). Off: ADAL_ROBOTS_EVERYWHERE=0 (a Companion's
 * robots do nothing, as before). Never throws: in doubt, not here.
 */
import fs from 'fs'
import path from 'path'

export const everywhereOn = (env = process.env) => env.ADAL_ROBOTS_EVERYWHERE !== '0'
export const DOWN_MS = 45000, NEVER_MS = 120000, FRESH_MS = 15000, EVERY_MS = 5000
const FILE = () => path.resolve(process.env.ADAL_ROBOTS_DATA || path.join(process.cwd(), 'data'), 'robots-here.json')

let downSince = 0
const startedAt = Date.now()
// The main PC's /api/health (asked every 5 s by the server, startRobotsHere): it answers though its copying is slow — a
// 100 %-busy main PC is not "away" (2026-12-03: Yusra's robots flapped "the queue is the main PC's" ⇄ "has not answered
// for 45 s" every few minutes). Back from away only after 30 s of answers (no flapping). Off: ADAL_MAIN_HEALTH=0.
let mainAnsweredAt = 0, answeringSince = 0, away = false
export const BACK_MS = 30000
// How long one answer counts, and how long a probe may take: a 2-thread main PC at 100 % on a Wi-Fi stick answers
// late (2026-12-03 11:39–11:40, still flapping with 15 s / 3 s). Off: ADAL_MAIN_SLOW=0 (15 s / 3 s).
const slowOn = () => process.env.ADAL_MAIN_SLOW !== '0'
export const ANSWER_MS = () => slowOn() ? 90000 : 15000
const PROBE_MS = () => slowOn() ? 12000 : 3000
export function heardMainHealth(ok, now = Date.now()) {
  // (A gap of 15 s without an answer starts the count again.)
  if (ok) { if (!answeringSince || now - mainAnsweredAt > ANSWER_MS()) answeringSince = now; mainAnsweredAt = now } else if (!slowOn()) answeringSince = 0
}
/**
 * Pure but for `downSince`: { may, why }.
 * main: this PC is the agency's main PC (mainPC.notMainPC() false). full: a Companion with its full copy on.
 * node: the PC copying (sync/node.js) — its roles and what it heard from each PC.
 */
export function decide({ main, full, node, env = process.env, now = Date.now() }) {
  if (env.ADAL_ROBOTS_HERE === '1') return { may: true, why: 'forced on (ADAL_ROBOTS_HERE=1)' }
  if (env.ADAL_ROBOTS_HERE === '0') return { may: false, why: 'forced off (ADAL_ROBOTS_HERE=0)' }
  if (main) return { may: true, why: 'the main PC' }
  if (!everywhereOn(env)) return { may: false, why: 'robots on the main PC only (ADAL_ROBOTS_EVERYWHERE=0)' }
  if (!full) return { may: false, why: 'no full copy on this PC: the main PC runs the robots' }
  if (!node) return { may: false, why: 'not copying with the agency yet' }
  try {
    if (node?.roles?.isMain?.()) { downSince = 0; return { may: true, why: 'this PC holds the main role' } }
    const holder = node?.roles?.holder?.()
    const st = holder ? node.peerState?.get?.(holder) : null
    const healthOn = env.ADAL_MAIN_HEALTH !== '0'
    if (healthOn && st?.ok) heardMainHealth(true, now)   // (its copying answering counts as an answer too)
    const answers = healthOn && now - mainAnsweredAt < ANSWER_MS()
    // Away before: back only after 30 s of answers.
    if (healthOn && away && (st?.ok || answers)) {
      if (answeringSince && now - answeringSince >= BACK_MS) { away = false; downSince = 0 }
      else return { may: true, why: 'the main PC answers again — this PC keeps its runs for 30 s more' }
    }
    if (st?.ok) { downSince = 0; return { may: false, why: 'the main PC is on: it runs the robots and drives this PC\'s browser' } }
    if (answers) { downSince = 0; return { may: false, why: 'the main PC is on (it answers; its copying is slow)' } }
    if (!st) return now - startedAt >= NEVER_MS ? { may: true, why: `the main PC not reached since the start (${Math.round((now - startedAt) / 1000)} s)` } : { may: false, why: 'waiting to hear from the main PC' }
    downSince = downSince || now
    const s = Math.round((now - downSince) / 1000)
    if (now - downSince >= DOWN_MS) { if (healthOn) away = true; return { may: true, why: `the main PC has not answered for ${s} s` } }
    return { may: false, why: `the main PC did not answer (${s} s) — waiting ${Math.round(DOWN_MS / 1000)} s` }
  } catch { return { may: false, why: 'not known' } }
}

/** The server: the answer written every 5 s (only on a PC that is not the main PC; the main PC needs none). */
let timer = null, last = ''
export function startRobotsHere({ main, full, node, log = console.log } = {}) {
  if (timer) return
  const write = () => {
    try {
      // The main PC's health, asked (its answer used at the next write).
      if (process.env.ADAL_MAIN_HEALTH !== '0') {
        try {
          const n = node(), holder = n?.roles?.holder?.(), st = holder ? n.peerState?.get?.(holder) : null
          if (st?.url && !main()) fetch(`${String(st.url).replace(/\/+$/, '')}/api/health`, { signal: AbortSignal.timeout(PROBE_MS()) }).then(r => heardMainHealth(r.ok), () => heardMainHealth(false))
        } catch {}
      }
      const r = decide({ main: main(), full: full(), node: node() })
      fs.mkdirSync(path.dirname(FILE()), { recursive: true })
      fs.writeFileSync(FILE() + '.new', JSON.stringify({ ...r, at: Date.now() })); fs.renameSync(FILE() + '.new', FILE())
      const line = `${r.may ? 'takes runs' : 'no runs'} — ${r.why.replace(/\d+ s/g, 'n s')}`
      if (line !== last) { last = line; log(`[robots-here] this PC's robots: ${r.may ? 'take runs' : 'no runs'} — ${r.why}`) }
    } catch {}
  }
  write()
  timer = setInterval(write, EVERY_MS); timer.unref?.()
}

/** Adal Robots: may it take a run now? The file, while fresh; ADAL_ROBOTS_HERE first. */
export function robotsMayRunHere({ main = false, env = process.env, now = Date.now() } = {}) {
  if (env.ADAL_ROBOTS_HERE === '1') return { may: true, why: 'forced on (ADAL_ROBOTS_HERE=1)' }
  if (env.ADAL_ROBOTS_HERE === '0') return { may: false, why: 'forced off (ADAL_ROBOTS_HERE=0)' }
  if (main) return { may: true, why: 'the main PC' }
  if (!everywhereOn(env)) return { may: false, why: 'robots on the main PC only (ADAL_ROBOTS_EVERYWHERE=0)' }
  try {
    const f = JSON.parse(fs.readFileSync(FILE(), 'utf8'))
    if (now - Number(f.at || 0) > FRESH_MS) return { may: false, why: 'Adal Keep has not said for 15 s' }
    return { may: !!f.may, why: String(f.why || '') }
  } catch { return { may: false, why: 'Adal Keep has not said yet' } }
}

/**
 * The Companion's robot token now (2026-12-03, DESKTOP-10RD4GN: adal-companion restarted with a new token, its own-copy
 * server and robots kept the old one from their start — every call 404, "the robot browser did not start" for ever).
 * adal-companion keeps its token in data/robot-token (robot_token.go); that file is read first, the start's env after.
 * Off: ADAL_ROBOT_TOKEN_FILE_READ=0 (the env only, as before).
 */
export const TOKEN_FILE = () => process.env.ADAL_ROBOT_TOKEN_FILE || path.resolve(process.env.ADAL_ROBOTS_DATA || path.join(process.cwd(), 'data'), 'robot-token')
export function robotTokenNow() {
  if (process.env.ADAL_ROBOT_TOKEN_FILE_READ !== '0') {
    try { const t = fs.readFileSync(TOKEN_FILE(), 'utf8').trim(); if (/^[A-Za-z0-9_-]{16,128}$/.test(t)) return t } catch {}
  }
  return process.env.ADAL_ROBOT_TOKEN || ''
}

let noticeDb = null, saidAt = 0
/** Adal Robots gives its database: the 🔔 notice when the robot window cannot open (below). */
export function setNoticeDb(db) { noticeDb = db }
/** It still cannot: said plainly, once in 10 minutes — the 🔔 list (the PCs and phones) and the error line Admin's PC reports read. */
async function cannotOpen(status) {
  const pc = process.env.ADAL_PC_NAME || (await import('os')).default.hostname()
  const title = `Robot window could not open on ${pc} — restart Adal Keep`
  console.error(`[robot-window] FAILED: ${title} (the Companion answered ${status} twice, its token re-read)`)   // (pcReport sends it to Admin)
  if (process.env.ADAL_ROBOT_OPEN_NOTICE === '0' || Date.now() - saidAt < 10 * 60e3 || !noticeDb) return
  saidAt = Date.now()
  const now = new Date().toISOString()
  await noticeDb('notifications').insert({ company_id: 1, type: 'robot_window', title, body: `Adal Companion on ${pc} refused the robots (${status}). Restarting Adal Keep on that PC gives them its key again.`, created_day: now.slice(0, 10), created_at: now, updated_at: now }).catch(() => {})
}

/** The Companion program starts its robot browser (out of sight) when it is closed: ADAL_ROBOT_BROWSER_URL + token. */
export async function startCompanionBrowser({ url = process.env.ADAL_ROBOT_BROWSER_URL, token = null, fetchFn = fetch } = {}) {
  // Closed by the person: never opened again from here (personClosed.js; off: ADAL_CLOSED_REST=0).
  { const C = await import('./personClosed.js'); if (C.closedByPerson()) throw C.closedError() }
  token = token || robotTokenNow()
  if (!url || !token) throw new Error('No Companion robot browser to start (ADAL_ROBOT_BROWSER_URL / ADAL_ROBOT_TOKEN)')
  const ask = (t) => fetchFn(`${url.replace(/\/+$/, '')}/json/version?quiet=1`, { headers: { 'x-adal-robot': t }, signal: AbortSignal.timeout(60000) })
  let r = await ask(token)
  // Refused (an old key): the key read again — adal-companion may have started anew — and asked once more.
  if ((r.status === 401 || r.status === 403 || r.status === 404) && process.env.ADAL_ROBOT_TOKEN_HEAL !== '0') {
    const again = robotTokenNow()
    if (again && again !== token) { console.log('[robot-window] the Companion has a new key — asked again with it'); r = await ask(again) }
    if (!r.ok) await cannotOpen(r.status)
  }
  if (!r.ok) throw new Error(`the Companion's robot browser did not start (${r.status})`)
  return true
}

export const _resetForTest = () => { downSince = 0; mainAnsweredAt = 0; answeringSince = 0; away = false; if (timer) clearInterval(timer); timer = null; last = '' }
