/**
 * Adal Keep ↔ Adal Robots (robots/adal-robots.mjs) on this PC. The robots' tabs live in that program, so what a
 * person does with a run's tab goes there: the live view (its picture, its tab), the person's clicks and keys (the
 * "I'm not a robot" tick), the "needs you" list, Stop and Continue. Over 127.0.0.1:4010 with this PC's token
 * (data/robots-token). Adal Robots not running: the live view says so; Stop and Continue still work here (they
 * only write the queue).
 */
import crypto from 'crypto'
import fs from 'fs'
import http from 'http'
import net from 'net'
import path from 'path'
import { robotsInApp } from './robotsInApp.js'

export const ROBOTS_URL = () => `http://127.0.0.1:${Number(process.env.ADAL_ROBOTS_PORT) || 4010}`
// What goes to Adal Robots: [method, path pattern, done here when it is not running?]
export const PASSED = [
  ['GET', /^\/browsers$/, false],
  ['GET', /^\/automations\/attention$/, false],
  ['POST', /^\/automations\/\d+\/captcha$/, false],
  ['POST', /^\/automations\/\d+\/attention\/done$/, false],
  ['GET', /^\/automations\/[\w-]+\/(screen|stream|live|tab|mirror)$/, false],
  ['POST', /^\/automations\/[\w-]+\/input$/, false],
  ['POST', /^\/automations\/\d+\/(cancel|resume)$/, true],
  ['GET', /^\/automations\/watch-robots$/, false],
  ['GET', /^\/automations\/site-tabs$/, false],
  ['POST', /^\/automations\/watch-robots$/, false],
  ['POST', /^\/automations\/robot-window-here$/, false],
  // The Musaned contracts check ("Check now", its progress, Cancel) lives in Adal Robots, where the robot browser is
  // (2026-12-03, Yusra's server.log: "[contracts] check now failed: The robots work in Adal Robots now …"). Its
  // progress is answered here when Adal Robots is off. Off: ADAL_CONTRACTS_TO_ROBOTS=0 (here, as before).
  ...(process.env.ADAL_CONTRACTS_TO_ROBOTS !== '0' ? [['POST', /^\/contracts\/(scan|check|cancel)$/, false], ['GET', /^\/contracts\/check$/, true]] : []),
]
export const passedTo = (method, p) => PASSED.find(([m, re]) => m === method && re.test(p)) || null

let token = null
const tokenOf = () => {
  if (token) return token
  try { token = fs.readFileSync(path.resolve(process.env.ADAL_ROBOTS_DATA || path.join(process.cwd(), 'data'), 'robots-token'), 'utf8').trim() } catch { token = null }
  return token
}

/** Express middleware (mounted on /api) — only when the robots are not in the app. */
/** One call to this PC's Adal Robots (its token) → its JSON answer. */
export async function askRobots(method, p, body = null, ms = 8000) {
  const t = tokenOf()
  if (!t) throw Object.assign(new Error('Adal Robots is not running on this PC'), { status: 503 })
  const r = await fetch(ROBOTS_URL() + '/api' + p, { method, headers: { 'x-adal-robots': t, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ms) })
  return r.json()
}

export async function robotsLink(req, res, next) {
  if (robotsInApp()) return next()
  const rule = passedTo(req.method, req.path)
  if (!rule) return next()
  const t = tokenOf()
  const fallback = rule[2]
  if (!t) return fallback ? next() : res.status(503).json({ error: 'Adal Robots is not running on this PC', robots: 'off' })
  const off = () => {
    token = null   // made again when Adal Robots starts again
    if (fallback && !res.headersSent) return next()
    if (!res.headersSent) res.status(503).json({ error: 'Adal Robots is not running on this PC (start it: Adal Robots)', robots: 'off' })
    else res.end()
  }
  // Passed on as it comes, piece by piece (2026-11-24: the live view's pictures are one endless stream — read whole
  // it never came, and the view stayed on "Opening the robot's browser…").
  const body = req.method === 'GET' ? null : JSON.stringify(req.body || {})
  const u = new URL(ROBOTS_URL() + '/api' + req.url)
  const up = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: req.method, agent: false,
    headers: { 'x-adal-robots': t, ...(req.headers['x-adal-pc'] ? { 'x-adal-pc': '1', ...(req.headers['x-adal-flush'] ? { 'x-adal-flush': '1' } : {}) } : {}), ...(body ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } : {}) } }, (r) => {
    up.setTimeout(0)
    res.status(r.statusCode)
    for (const h of ['content-type', 'cache-control', 'x-frame-at', 'x-accel-buffering', 'x-adal-live']) if (r.headers[h]) res.set(h, r.headers[h])
    res.flushHeaders?.()
    res.socket?.setNoDelay?.(true)
    r.on('error', () => res.end())
    r.pipe(res)
  })
  // Nothing at all in 30 s (a stream's headers come at once): it is stuck or off.
  // (Stop and Continue only write the queue: not answered in 4 s — Adal Robots is starting — done here.)
  up.setTimeout(fallback ? 4000 : 30000, () => up.destroy(new Error('no answer')))
  up.on('error', off)
  res.on('close', () => up.destroy())   // the viewer closed: the robot stops sending
  up.end(body || undefined)
}

/**
 * Adal Robots kept running on the main PC (Windows: no window, ever; it starts with Adal Keep, which starts with
 * the PC). A program of its own, detached: it goes on when Adal Keep restarts, and Adal Keep goes on when it is
 * stuck. Looked at every minute; started again when it does not answer. Linux: its own systemd unit
 * (adal-robots.service) does this — Adal Keep starts nothing there.
 */
let robotsTimer = null
export async function robotsAnswer(ms = 3000) {
  try { const r = await fetch(ROBOTS_URL() + '/health', { signal: AbortSignal.timeout(ms) }); return r.ok } catch { return false }
}
/** Something listens on its port (it may be too busy to answer). */
export const robotsThere = (ms = 2000) => new Promise((resolve) => {
  const s = net.connect({ host: '127.0.0.1', port: Number(process.env.ADAL_ROBOTS_PORT) || 4010 })
  const end = (v) => { s.destroy(); resolve(v) }
  s.setTimeout(ms, () => end(false)); s.once('connect', () => end(true)); s.once('error', () => end(false))
})
export function keepRobotsRunning({ spawnFn = null, platform = process.platform } = {}) {
  if (robotsInApp() || robotsTimer) return false
  if (platform === 'linux' && process.env.ADAL_ROBOTS_SPAWN !== '1') return false   // adal-robots.service
  if (process.env.ADAL_ROBOTS_SPAWN === '0') return false
  let child = null, spawnedAt = 0
  const look = async () => {
    if (await robotsAnswer()) return
    // Started a moment ago and still starting (a slow PC), or one is there and only slow: never a second one
    // (2026-11-25, Main: "another Adal Robots already works — this one stops"). One that listens but answers
    // nothing for 3 minutes is let go on too: it alone holds the port; its own start-up ends a second one.
    if (child && child.exitCode === null && child.signalCode == null && Date.now() - spawnedAt < 120000) return
    if (await robotsThere()) { if (await robotsAnswer(20000)) return; if (Date.now() - spawnedAt < 180000) return }
    // One Adal Robots holds the PC (robots/oneCopy.mjs: starting, working or stopping): none is started beside it,
    // and none within 3 minutes of the last start (a 2-core PC took over 2 minutes to answer). Off: ADAL_ROBOTS_LOCK=0.
    if (process.env.ADAL_ROBOTS_LOCK !== '0') {
      const one = await import('../../robots/oneCopy.mjs').catch(() => null)
      const h = one?.holder(path.resolve(process.env.ADAL_ROBOTS_DATA || path.join(process.cwd(), 'data')))
      if (h) { if (!look.saidFor || look.saidFor !== h) { look.saidFor = h; console.log(`[robots] Adal Robots (pid ${h}) has this PC (starting, working or stopping) — none started beside it`) } return }
      if (spawnedAt && Date.now() - spawnedAt < 180000) return
    }
    try {
      const { spawn } = spawnFn ? { spawn: spawnFn } : await import('child_process')
      const out = fs.openSync(path.resolve(process.cwd(), 'data', 'robots.log'), 'a')
      child = spawn(process.execPath, [path.resolve(process.cwd(), 'robots', 'adal-robots.mjs')], {
        cwd: process.cwd(), detached: true, windowsHide: true, stdio: ['ignore', out, out],
        env: { ...process.env, ADAL_ROBOTS_IN_APP: '' },
      })
      spawnedAt = Date.now()
      child.unref?.()
      console.log(`[robots] Adal Robots started (pid ${child.pid}, no window)`)
    } catch (e) { console.warn('[robots] Adal Robots could not start:', e.message) }
  }
  setTimeout(look, 5000).unref?.()
  robotsTimer = setInterval(look, 60000)
  robotsTimer.unref?.()
  return true
}

// ── New code, Adal Robots started again (2026-11-27, Main: after an install Adal Robots went on with the code from
// before — pid 17904, up 1170 s — the server restarts, Adal Robots does not) ─────────────────────────────────────
// Adal Robots says the newest time of its main files when it started (/health code); this server looks every minute,
// and when the files on disk are newer and no run is working there, asks it to stop (POST /api/robots/new-code, its
// token). The launcher, the service or keepRobotsRunning above starts it again on the new code. Off: ADAL_ROBOTS_NEW_CODE=0.
export const CODE_FILES = ['robots/adal-robots.mjs', 'src/services/worker.js', 'src/services/musanedWorkflow.js', 'src/services/browser.js', 'src/services/tabManager.js', 'package.json']
// By content, not the files' times (2026-11-30, Main: a signed release writes every file with the same fixed time —
// the stamp stayed "1700000000000" and the install was not seen). Any install changes it: signed LAN release,
// Supabase release, a copy by hand. (ADAL_CODE_STAMP=mtime: by the files' times, as before.)
export function codeStamp(dir = process.cwd()) {
  if (process.env.ADAL_CODE_STAMP === 'mtime') {
    let t = 0
    for (const f of CODE_FILES) { try { t = Math.max(t, fs.statSync(path.resolve(dir, f)).mtimeMs) } catch {} }
    return String(Math.round(t))
  }
  const h = crypto.createHash('sha1')
  for (const f of CODE_FILES) { try { h.update(f); h.update(fs.readFileSync(path.resolve(dir, f))) } catch { h.update('-') } }
  return h.digest('hex').slice(0, 16)
}
/** Should it be started again? Pure. */
export const robotsOld = (health, stamp) => !!health && !!health.code && health.code !== stamp && Number(health.running || 0) === 0
let newCodeTimer = null
export function restartOnNewCode({ everyMs = 60000 } = {}) {
  if (process.env.ADAL_ROBOTS_NEW_CODE === '0' || robotsInApp() || newCodeTimer) return false
  const look = async () => {
    try {
      const h = await fetch(`${ROBOTS_URL()}/health`, { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => null)
      if (!robotsOld(h, codeStamp())) return
      const t = tokenOf()
      if (!t) return
      console.log(`[robots] Adal Robots (pid ${h.pid}) runs the code from before the install, no run working — started again on the new code`)
      await fetch(`${ROBOTS_URL()}/api/robots/new-code`, { method: 'POST', headers: { 'x-adal-robots': t }, signal: AbortSignal.timeout(5000) }).catch(() => {})
    } catch {}
  }
  newCodeTimer = setInterval(look, everyMs); newCodeTimer.unref?.()
  setTimeout(look, 30000).unref?.()
  return true
}
