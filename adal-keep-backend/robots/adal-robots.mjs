/**
 * Adal Robots — the robots in a program of their own (the owner, 2026-11-24: "remove the robots from Adal Keep …
 * and make the robots work as fast as possible"). A stuck robot, a slow site or a busy browser never slows or
 * blanks Adal Keep: this is another Node process, started and stopped on its own.
 *
 *  - It reads the jobs Adal Keep puts in line (automation_queue, the same SQLite file), runs them one at a time and
 *    writes back their steps, log and result: Adal Keep's pages show them as before.
 *  - Its own database connections: two at most, closed after a minute unused, a short wait for them
 *    (2026-11-24: Adal Keep stopped answering with its connection pool full).
 *  - Its own browser (the PC's Brave / Chrome / Edge, its own profile): headless on Linux, out of sight on Windows.
 *    No window, unless switched on for this PC (ADAL_ROBOTS_WINDOW=1).
 *  - A weak PC: while a run works and the processor is over 80 % busy no other starts (robots/gate.mjs).
 *  - 127.0.0.1:4010 (this PC only, a token): the live view of a run's tab and the person's clicks (the "I'm not a
 *    robot" tick), the "needs you" list, Stop and Continue — Adal Keep passes those on (src/services/robotsLink.js).
 *
 * Start: node robots/adal-robots.mjs   (Linux: adal-robots.service; Windows: AdalRobots, hidden, with the PC)
 * Env:   ADAL_ROBOTS_WINDOW=1: its browser on the screen, brought to the front when a person must tick (off: no window)
 *        ADAL_ROBOTS_PORT (4010), ADAL_CDP_PORT (9222), ADAL_ROBOTS_CPU (0.8), SQLITE_PATH (Adal Keep's file)
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'

// (2026-11-27, Main: "[db] slow: select … where q.id in …" 5.9 s, a read by its primary key.) SQLite's statements run on
// Node's thread pool, four threads, shared with file writes, DNS lookups (slow on Main's Wi-Fi), zip, and writes waiting
// up to 8 s on Adal Keep's lock: when four are busy every read waits (a test: 1442 ms with 4, 2 ms with 16). Sixteen,
// set before anything uses the pool (only Node's own modules are loaded above). Off: ADAL_ROBOTS_THREADS=0.
if (process.env.ADAL_ROBOTS_THREADS !== '0' && !process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = '16'

import { probeLine, startDbProbe, watchStalls } from './dbProbe.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BACK = path.resolve(HERE, '..')
const PORT = Number(process.env.ADAL_ROBOTS_PORT) || 4010
const CPU_LIMIT = Number(process.env.ADAL_ROBOTS_CPU) || 0.8

let CAP = null
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), '[robots]', ...a)

/** The token Adal Keep sends with each call (data/robots-token, made once, this PC only). */
export function robotsToken(dir = path.join(BACK, 'data')) {
  const f = path.join(dir, 'robots-token')
  try { const t = fs.readFileSync(f, 'utf8').trim(); if (t.length >= 32) return t } catch {}
  const t = crypto.randomBytes(24).toString('hex')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(f, t, { mode: 0o600 })
  return t
}

/** The processor's time so far, all cores: { all, idle } (Windows has no load average). */
export const cpuTimes = () => os.cpus().reduce((a, c) => { const v = Object.values(c.times); a.all += v.reduce((x, y) => x + y, 0); a.idle += c.times.idle; return a }, { all: 0, idle: 0 })

// (2026-11-27, Main's robots.log: "Acquire connection error: operation timed out" — opening the connection itself
// took over 30 s, again and again: closed after 2 s unused, it was opened anew for nearly every 3-15 s timer, each time
// the file and six PRAGMAs. An idle connection in WAL holds no lock: it stays a minute. Off: ADAL_ROBOTS_DB_KEEP=0.)
export const dbIdleMs = (env = process.env) => env.ADAL_ROBOTS_DB_KEEP === '0' ? 2000 : 60000

// (2026-11-27, Main, after the minute above: "Timeout acquiring a connection" still, in the saved look and the history's
// prune. Adal Keep writes the same file; a statement here then waits up to 8 s on its lock (busy_timeout), holding the
// one connection, and the 3-5 s timers line up behind it past 30 s.) Two connections: in WAL a read never waits for
// a write, so one held at the lock no longer stops the others. Off: ADAL_ROBOTS_DB_TWO=0 (one, as before).
export const dbMax = (env = process.env) => env.ADAL_ROBOTS_DB_TWO === '0' ? 1 : 2
// A statement that takes over 1 s is said (ADAL_DB_SLOW_MS), with the latest probe (dbProbe.mjs). Off: ADAL_ROBOTS_DB_SLOW=0.
export function watchSlow(db, { ms = Number(process.env.ADAL_DB_SLOW_MS) || 1000, log = (m) => console.warn(m) } = {}) {
  if (process.env.ADAL_ROBOTS_DB_SLOW === '0') return
  const started = new Map()
  db.on('query', (q) => { if (q.__knexQueryUid) started.set(q.__knexQueryUid, Date.now()) })
  const end = (q) => {
    const t0 = started.get(q?.__knexQueryUid); if (!t0) return
    started.delete(q.__knexQueryUid)
    const took = Date.now() - t0
    if (took >= ms) log(`[db] slow: ${String(q.sql || '').replace(/\s+/g, ' ').slice(0, 120)} — ${(took / 1000).toFixed(1)} s (${probeLine()})`)
  }
  db.on('query-response', (r, q) => end(q))
  db.on('query-error', (e, q) => end(q))
}

let _stalls = null
/** Adal Keep's database settings with two connections at most, closed after a minute unused. */
export async function openDb() {
  const knexConfig = (await import('../knexfile.js')).default.development
  const knex = (await import('knex')).default
  const db = knex({
    ...knexConfig,
    pool: { ...knexConfig.pool, min: 0, max: dbMax(), idleTimeoutMillis: dbIdleMs(), reapIntervalMillis: 1000, acquireTimeoutMillis: 30000 },
  })
  watchSlow(db)
  startDbProbe(knexConfig.connection?.filename).catch(() => {})
  if (!_stalls) _stalls = watchStalls()
  return db
}

async function main() {
  // Names always resolve here too, as in Adal Keep (utils/netFix.js: the PC's DNS 5 s, then public DNS, then the last
  // good answer) — 2026-12-01, DESKTOP-1ACAO6S: "this PC's DNS could not find tawtheeq.musaned.com.sa (ETIMEOUT)" and
  // its runs were refused as "can't be reached". Off: ADAL_ROBOTS_NETFIX=0.
  if (process.env.ADAL_ROBOTS_NETFIX !== '0') await import('../src/utils/netFix.js').catch(() => {})
  process.chdir(BACK)                              // uploads/, data/ and the profile are found as in Adal Keep
  // One Adal Robots a PC (oneCopy.mjs): another one has the lock (working, starting or stopping) → this one stops now.
  const one = await import('./oneCopy.mjs'), lockDir = process.env.ADAL_ROBOTS_DATA || path.join(BACK, 'data')
  if (!one.takeLock(lockDir)) { say(`another Adal Robots (pid ${one.holder(lockDir)}) has this PC — this one stops`); process.exit(0) }
  process.on('exit', () => one.dropLock(lockDir))
  one.keepLock(lockDir)
  process.env.ADAL_ROBOT_PROCESS = '1'
  // The robot window on the screen, on the taskbar (Windows; the owner, 2026-12-01: "every running robot should be in
  // another available to see browser"). Linux stays headless (noWindows.js). Off: ADAL_ROBOT_WINDOW_VISIBLE=0.
  if (process.platform === 'win32' && process.env.ADAL_ROBOT_WINDOW_VISIBLE !== '0' && !process.env.ADAL_ROBOTS_WINDOW) process.env.ADAL_ROBOTS_WINDOW = '1'
  // Linux too (2026-12-01, the owner on the MacBook Pro: "everything to work on this" — with no browser inside Adal Keep
  // a Musaned run waited at the tick with nobody able to tick it): a normal window on the desktop's display (Wayland,
  // else X), found even when started as a service; no display → headless as before. Off: ADAL_ROBOT_WINDOW_VISIBLE=0.
  if (process.platform === 'linux' && process.env.ADAL_ROBOT_WINDOW_VISIBLE !== '0' && !process.env.ADAL_ROBOTS_WINDOW) {
    const d = (await import('../src/services/noWindows.js')).findDisplay()
    if (d) { Object.assign(process.env, d.env); process.env.ADAL_ROBOTS_WINDOW = '1'; say(`the robot window on this PC's screen (${d.what})`) }
    else say('no screen found (no Wayland or X display): the robot browser stays headless')
  }
  process.env.ADAL_ROBOTS_IN_APP = '1'            // the robot code runs here (Adal Keep itself runs none: services/robotsInApp.js)
  // The main PC's robots, and since 2026-11-27 a Companion's too (robotsEverywhere.js): a Companion takes runs from its
  // own queue only while the main PC is off (or it holds the main role); otherwise the main PC drives its browser.
  const { notMainPC } = await import('../src/services/mainPC.js')
  const E = await import('../src/services/robotsEverywhere.js')
  const mainHere = !notMainPC()
  if (!mainHere && !E.everywhereOn()) { say('this PC is not the agency\'s main PC: the robots work there — nothing to do here (ADAL_ROBOTS_EVERYWHERE=0)'); return }
  // Below the person's programs: on a 2-core PC Adal Keep's window and the PC answer first (its browser inherits it).
  try { os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch {}
  const token = robotsToken(process.env.ADAL_ROBOTS_DATA || undefined)
  const db = await openDb()
  import('../src/services/robotsEverywhere.js').then(E => E.setNoticeDb(db)).catch(() => {})   // (its 🔔 notice when the robot window cannot open)
  await db.raw('select 1')
  const express = (await import('express')).default
  const app = express()
  app.locals.db = db
  app.use(express.json({ limit: '2mb' }))
  // running: the runs working here (Adal Keep's update waits for them: routes/systemUpdate.js robotsRunning).
  let runningNow = () => 0
  const { codeStamp } = await import('../src/services/robotsLink.js')
  const code = codeStamp(BACK)   // its code when it started: Adal Keep starts it again after an install (robotsLink.restartOnNewCode)
  app.get('/health', (req, res) => res.json({ ok: true, program: 'Adal Robots', pid: process.pid, up_s: Math.round(process.uptime()), here: E.robotsMayRunHere({ main: mainHere }), running: runningNow(), code, capacity: (() => { try { const c = CAP?.capacityNow(); return c ? { n: c.n, threads: c.threads, total_mb: c.totalMB, free_mb: c.freeMB, robot_mb: c.tabMB, measured: c.measured, why: c.why } : null } catch { return null } })() }))
  // Everything else: Adal Keep only (its token), never another program or PC.
  app.use((req, res, next) => (req.get('x-adal-robots') === token ? next() : res.status(403).json({ error: 'Adal Robots answers Adal Keep only' })))
  // Adal Keep: new code is installed — stops when no run works (started again by the launcher / the service / Adal Keep).
  let stopForNewCode = null
  app.post('/api/robots/new-code', (req, res) => {
    const n = runningNow()
    res.json({ ok: n === 0, running: n })
    if (n === 0) setTimeout(() => stopForNewCode?.('new code installed'), 300)
  })
  // A run pressed here came in (Adal Keep heard it through the agency's copying, robotsNudge.js): look at the queue now,
  // not at the next 5-s poll. Off: ADAL_ROBOTS_NUDGE=0 (Adal Keep sends nothing).
  app.post('/api/robots/drain', (req, res) => { import('../src/services/worker.js').then(W => W.drainQueue(db)).catch(() => {}); res.json({ ok: true }) })
  app.use('/api', (await import('../src/routes/contracts.js')).default)   // "Check now" on Musaned, here where the robot browser is (robotsLink PASSED)
  app.use('/api', (await import('../src/routes/statusSweep.js')).default)   // LMIS's list for "Update all statuses"
  app.use('/api', (await import('../src/routes/automations.js')).default)
  const server = await new Promise((resolve, reject) => {
    const s = app.listen(PORT, '127.0.0.1', () => resolve(s))
    s.on('error', reject)
  }).catch(e => {
    if (e.code === 'EADDRINUSE') { say(`another Adal Robots already works on this PC (port ${PORT}) — this one stops`); process.exit(0) }
    throw e
  })
  say(`working (pid ${process.pid}), this PC only on 127.0.0.1:${PORT}`)

  const worker = await import('../src/services/worker.js')
  // How many robots at once on this PC (capacity.js; off: ADAL_PARALLEL_RUNS=0): measured now and every 2 minutes.
  CAP = await import('../src/services/capacity.js')
  CAP.startCapacity({ runs: () => { try { return worker.queueSnapshot().running.length } catch { return 0 } }, log: (m) => say(m) })
  runningNow = () => { try { return worker.queueSnapshot().running.length } catch { return 0 } }
  const ended = (await import('./lastEnd.mjs')).watchLastEnd(process.env.ADAL_ROBOTS_DATA || path.join(BACK, 'data'), { say, running: () => worker.queueSnapshot().running.length })
  // A weak PC: no new run while one of ours works and the processor is over 80 % busy (robots/gate.mjs).
  const [{ makeGate, averageLoad }, { isWaiting }, { nobodyAsked }] = await Promise.all([import('./gate.mjs'), import('../src/services/attention.js'), import('../src/services/personPress.js')])
  const load = averageLoad({ times: cpuTimes })
  const line = async () => { const q = worker.readyJobsQuery(db).orderBy('id', 'asc').limit(5); const light = await worker.lightJobColumns(db); return light ? q.select(light) : q }
  const pressed = async () => (await line()).some(x => !nobodyAsked(x))
  const waiting = async () => (await line()).length > 0
  const cpuGate = makeGate({ busy: async () => load.over(CPU_LIMIT), pressed, waiting, working: () => worker.queueSnapshot().running.filter(r => !isWaiting(r.runId)).length, say, limit: CPU_LIMIT })
  // A Companion: a run only while robotsEverywhere says so (said when it changes).
  let hereWas = null
  // (The main PC on: still the runs a person pressed on this PC — worker.PRESSED; off: ADAL_RUN_WHERE_PRESSED=0.)
  const hereGate = async () => {
    if (mainHere) return true
    const h = E.robotsMayRunHere()
    if (h.may !== hereWas) { hereWas = h.may; say(h.may ? `this PC's robots take runs from its own queue — ${h.why}` : `the queue is the main PC's now (${h.why}) — runs pressed on this PC are done here`) }
    worker.setPressedOnly(!h.may)
    if (h.may) return true
    if (!worker.runWherePressed()) return false
    // (Its pressed runs are its own whatever the main PC answers: any case of its name.)
    const tags = worker.pressedHereTags().map(t => t.toLowerCase())
    return !!(await db('automation_queue').where('status', 'pending').whereRaw(`lower(pause_reason) in (${tags.map(() => '?').join(', ')})`, tags).first('id').catch(() => null))
  }
  worker.setClaimGate(async () => (await hereGate()) && await cpuGate())
  worker.startWorker(db, { queueOnly: !mainHere, slot: mainHere ? null : (await import('../src/services/sync/ids.js')).currentSlot() })
  // What Adal Keep no longer runs itself (main.js, ROBOTS_HERE): it runs here.
  // (ADAL_ROBOTS_EXTRAS=0: the queue only — a scratch copy's test.)
  // (A Companion: the queue only — its scanner would make the main PC's work twice, its keeper drive the browser the
  // main PC drives.)
  const later = (name, f) => process.env.ADAL_ROBOTS_EXTRAS === '0' || !mainHere ? null : Promise.resolve().then(f).catch(e => console.warn(`[robots] ${name}:`, e.message))
  later('sessions', async () => (await import('../src/services/sessionKeeper.js')).startSessionKeeper(db))   // a day's sign-ins kept, Wafid on standby
  // Musaned, Wafid, Enjaz, Tasheer, LMIS: a standing tab each — on a Companion too, in its own browser (the owner,
  // 2026-11-30: "make the companions the same as Main"; off there: ADAL_COMPANION_SITE_TABS=0).
  if (process.env.ADAL_ROBOTS_EXTRAS !== '0' && (mainHere || process.env.ADAL_COMPANION_SITE_TABS !== '0')) Promise.resolve().then(async () => (await import('../src/services/siteTabs.js')).startSiteTabs()).catch(e => console.warn('[robots] site-tabs:', e.message))
  later('lmis-status', async () => (await import('../src/services/lmisStatus.js')).startLmisStatus(db))          // each girl's LMIS status from LMIS's own list
  later('tabs', async () => (await import('../src/services/spareTabs.js')).startSpareTabs(db))                    // one Musaned tab (an earlier start's spare ones close)
  later('lines', async () => (await import('../src/services/warmLines.js')).startWarmLines(db))                   // signed-in sites' connections stay open
  later('scanner', async () => (await import('../src/services/autoScanner.js')).startScanner(db))              // new work found every 2 min
  later('wafid', async () => (await import('../src/services/wafidStatus.js')).startWafidChecker(db))
  later('contracts', async () => (await import('../src/services/musanedContracts.js')).startContractChecker(db))
  later('selection', async () => (await import('../src/services/selectionCheck.js')).startSelectionCheck(db))
  later('memory', async () => {
    const [g, b] = await Promise.all([import('../src/services/memoryGuard.js'), import('../src/services/browser.js')])
    g.startMemoryGuard({
      working: () => worker.queueSnapshot().running.length,
      // The standing site tabs hold the people's sign-ins: their browser is made smaller instead, never quit (siteTabs.js
      // shrinkBrowser; off: ADAL_MEMORY_SHRINK=0 — quit as before).
      shrink: async () => { const T = await import('../src/services/siteTabs.js'); if (!T.shrinkOn()) return null; const br = await b.openBrowserIfAny().catch(() => null); return br ? T.shrinkBrowser(br) : { closed: 0, pages: 0 } },
      quit: async () => { const br = await b.openBrowserIfAny().catch(() => null); if (!br) return; const pages = await br.pages().catch(() => []); if (pages.some(p => p.__adalBorrowed || p.__adalPerson)) return; await b.quitBrowser() },
    })
  })
  // Stopped in Adal Keep (its Stop wrote 'cancelled'): the run here stops at its next step.
  const { markCancelled } = await import('../src/services/cancellation.js')
  const watch = setInterval(async () => {
    const ids = worker.queueSnapshot().running.map(r => Number(r.runId))
    if (!ids.length) return
    const rows = await db('automation_queue').whereIn('id', ids).select('id', 'status').catch(() => [])
    for (const r of rows) if (r.status === 'cancelled') markCancelled(r.id)
  }, 3000)
  watch.unref?.()

  const stop = async (sig) => {
    say(`${sig}: stopping (the runs working now go on after the next start)`)
    clearInterval(watch)
    ended.stopped(sig)
    try { worker.stopWorker() } catch {}
    // Never hangs (2026-11-30, Main: "Acquire connection error: aborted" in the database's close, the process stayed
    // with its port given up): the database 3 s at most, then out; out by 8 s whatever happens.
    setTimeout(() => process.exit(0), 8000).unref?.()
    server.close()
    await Promise.race([db.destroy().catch(() => {}), new Promise(r => setTimeout(r, 3000))])
    process.exit(0)
  }
  stopForNewCode = stop
  process.on('SIGTERM', () => stop('SIGTERM'))
  process.on('SIGINT', () => stop('SIGINT'))
  process.on('unhandledRejection', (e) => console.warn('[robots] unhandled:', e?.message || e))
  // A busy database is no reason to end (2026-11-30, RPFQ8LN: "SQLITE_BUSY: database is locked" emitted on a
  // statement nobody listened to ended Adal Robots at 10:01, and nothing started it again): said, and it goes on.
  // Anything else ends it as before. Off: ADAL_ROBOTS_KEEP_ON_BUSY=0.
  process.on('uncaughtException', (e) => {
    if (process.env.ADAL_ROBOTS_KEEP_ON_BUSY !== '0' && /SQLITE_(BUSY|LOCKED)/.test(String(e?.code || e?.message || ''))) { console.warn('[robots] the database was busy a moment — going on:', e.message); return }
    console.error('[robots] stopped:', e)
    process.exit(1)
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(e => { console.error('[robots] could not start:', e); process.exit(1) })
}
