/**
 * remoteBrowsers.js — a robot started on an Adal Companion works in THAT PC's
 * Adal Browser, on its screen (asked on 2026-11-19: "make the companion do
 * every little thing that the main can").
 *
 * The robots and the data stay on the main PC (the Companion has no database):
 * the main PC drives the Companion's browser over the office network.
 *
 *   • Every minute the Companion (adal-companion.exe, robot.go) tells the main
 *     PC, with its approved key, "my robot browser is on port 47810, token T"
 *     (POST /api/companion/robot-browser). The main PC keeps it in memory,
 *     with the address the call came from.
 *   • A robot started from that Companion (its window opens the main PC's
 *     pages: req.pcAccess is that Companion) carries on_device in its run.
 *   • The worker then connects to http://<companion>:47810/robot/… with the
 *     token (the Companion starts its robot browser if it is closed) and the
 *     run's tab opens there. Not reachable → the run works on the main PC, as
 *     before, and its log says so.
 *   • Files the robot uploads (passport, photo, slip …) are on the main PC:
 *     each is sent to the Companion first (POST /robot/file) and the upload
 *     uses the Companion's copy — every robot's uploads, without changing them.
 */
import fs from 'fs'
import path from 'path'
import { keepAnnounced, announced, askAll } from './robotPCs.js'

/** How long a Companion may take to open its robot browser (its own wait for a first start is 30 s and more). */
const OPEN_MS = () => Number(process.env.ADAL_REMOTE_OPEN_MS) || 50000
const steps = new WeakMap()              // Browser -> how long each step took (a slow one)
/** For the run's log: ": opening its robot browser 24.1 s" (nothing when it was quick). */
export const stepsOf = (browser) => steps.get(browser) || ''
const SEEN_MS = 3 * 60e3                 // a Companion not heard from for 3 minutes is gone
const devices = new Map()                // pc id → { id, name, ip, port, token, at }
const conns = new Map()                  // pc id → Promise<Browser>
const remote = new WeakMap()             // Browser → device
let patched = false
const lost = new Map()                   // pc id → when its browser went away while a run worked in it

/** Adal Robots (its own program): what Adal Keep heard from the Companions. */
function hear() {
  if (process.env.ADAL_ROBOT_PROCESS !== '1') return
  for (const d of announced()) {
    const have = devices.get(d.id)
    if (have && Number(have.at) >= Number(d.at)) continue
    if (have && (have.token !== d.token || have.ip !== d.ip || have.port !== d.port)) dropConnection(d.id)
    devices.set(d.id, { ...d })
  }
}
/** Every PC known that answers now, with how it is (robotPCs.askAll). */
export async function askDevices(ms = 600, opts = {}) {
  hear()
  const list = [...devices.values()].filter(d => d.lan !== false)
  let up = await askAll(list, { ms, ...opts })
  // Nobody answered: this PC itself may be too busy to hear in time (a 2-core Main at 100 %): once more, longer.
  if (!up.length && list.length) up = await askAll(list, { ms: 2500, ...opts })
  for (const d of up) if (!d.answers && devices.has(d.id)) devices.get(d.id).at = d.at
  for (const d of up) if (d.answers && devices.has(d.id)) Object.assign(devices.get(d.id), { at: d.at, answers: true, cores: d.cores, mem_gb: d.mem_gb, free_gb: d.free_gb, load: d.load, battery: d.battery, updating: d.updating, version: d.version })
  return up.map(({ token, ...d }) => d)
}
/** How many PCs of the office this one has heard of. */
export const knownDevices = () => { hear(); return devices.size }
/** The Companions heard lately, with the address of their own door (:47810): peerUpdate.js asks them. */
export const deviceDoors = () => { hear(); return [...devices.values()].map(d => ({ name: d.name, url: `http://${d.ip}:${d.port || 47810}` })) }
/**
 * Is that PC there at all — its adal-companion answers (/robot/now, 3 s)? (2026-12-02: "DESKTOP-10RD4GN went away"
 * written on a Musaned run while that PC was on and answering: its browser had missed three 5-s looks.) A run is told
 * its PC went away only when the PC itself does not answer; a browser slow to answer on a PC that does gets a minute
 * more. Off: ADAL_GONE_CHECK=0 (as before: the browser's looks alone).
 */
export const goneCheckOn = () => process.env.ADAL_GONE_CHECK !== '0'
export async function pcAnswers(id, ms = 3000) {
  const d = devices.get(String(id))
  if (!d) return false
  try { const r = await fetch(`${base(d)}/robot/now`, { headers: { 'x-adal-robot': d.token }, signal: AbortSignal.timeout(ms) }); return r.ok } catch { return false }
}
/** Its PC went away (switched off, off the network) in the last `ms`? */
export const lostLately = (id, ms = 5 * 60e3, now = Date.now()) => now - (lost.get(String(id)) || 0) < ms

/** A Companion says where its robot browser is (called with its approved key). */
export function registerDevice(pc, ip, body = {}) {
  if (!pc?.id) return { ok: false }
  const token = String(body.token || '')
  const port = Number(body.port) || 47810
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token) || !ip) return { ok: false, error: 'bad token' }
  const old = devices.get(pc.id)
  if (old && (old.token !== token || old.ip !== ip || old.port !== port)) dropConnection(pc.id)
  const cores = Math.max(1, Math.min(256, Number(body.cores) || 1))
  // How strong it is now (services/sharePower.js picks who does the heavy work).
  const num = (v, lo, hi) => (v == null || v === '' || !Number.isFinite(Number(v))) ? null : Math.max(lo, Math.min(hi, Number(v)))
  const power = { mem_gb: num(body.mem_gb, 0, 4096), free_gb: num(body.free_gb, 0, 4096), load: num(body.load, 0, 100), battery: body.battery === true }
  // Its internet (adal-companion netprobe.go): how fast and how reliably it reaches the portals.
  const rtt = num(body.net_rtt_ms, 0, 60000)
  const net = rtt == null ? null : { rtt_ms: rtt, mbps: num(body.net_mbps, 0, 10000), ok: num(body.net_ok, 0, 1) }
  // Robots and files go over the office network only, never over the internet.
  const at = String(ip).replace(/^::ffff:/, '')
  const lan = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|127\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(at)
  if (!lan) return { ok: false, error: 'not on the office network' }
  // For the office health page (services/officeHealth.js): its version, Wi-Fi and whether it reaches the other PCs.
  const peersTotal = num(body.peers_total, 0, 500)
  const health = {
    version: body.version ? String(body.version).slice(0, 20) : null,
    updating: body.updating === true,   // installing an update / restarting for it: no run goes there
    wifi: num(body.wifi, 0, 100),
    peers_total: peersTotal,
    peers_ok: peersTotal == null ? null : num(body.peers_ok, 0, peersTotal),
    peers_down: Array.isArray(body.peers_down) ? body.peers_down.slice(0, 20).map(x => String(x).slice(0, 60)) : [],
  }
  // typed: the name given when the PC was let in ("Office PC") — a run pressed there may carry it (pressedPC.js).
  const typed = String(pc.name || '').slice(0, 60), name = String(body.name || pc.name || 'Companion').slice(0, 60)
  if (!old || old.typed !== typed || old.name !== name) console.log(`[remote-browser] ${name} announces itself: access id ${pc.id}, let in as "${typed}"`)
  // Its own Adal Robots up (adal-companion says it since 2026-12-03; null: an older one, not said).
  const robots = body.robots === true ? true : body.robots === false ? false : null
  // Its robot window closed by the person (adal-companion closed.go): no run is sent there.
  const closed = body.closed === true
  devices.set(pc.id, { id: pc.id, name, typed, ip: at, port, token, cores, ...power, net, ...health, lan, robots, closed, at: Date.now() })
  keepAnnounced(() => [...devices.values()])
  return { ok: true }
}

/** That Companion's robot browser is there (heard from in the last 3 minutes). */
export function deviceLive(id, now = Date.now()) {
  hear()
  const d = devices.get(id)
  return !!d && now - d.at < SEEN_MS
}

/**
 * The Companion a request comes from, when its robot browser is there: by its
 * approved key, else by its address (its window and its background program
 * can hold different keys of the same PC). '' for the main PC itself or a phone.
 */
export function deviceForRequest(pc, ip, now = Date.now()) {
  if (pc?.id && deviceLive(pc.id, now)) return pc.id
  const at = String(ip || '').replace(/^::ffff:/, '')
  if (!pc || !at || ['127.0.0.1', '::1'].includes(at)) return ''
  const same = [...devices.values()].filter(d => d.ip === at && now - d.at < SEEN_MS)
  return same.length === 1 ? same[0].id : ''
}

/** A new tab in that Companion's browser, in front, for a person (a move's sign-in). */
export async function tabForPerson(id) {
  const b = await browserForDevice(id)
  const page = await b.newPage()
  await page.bringToFront().catch(() => {})
  return { browser: b, page }
}

/**
 * A run nobody pressed (the scanner queued it) while this PC's Adal Browser is
 * closed: the strongest Companion that is there, and not busy with a run of its
 * own already, does it ("the fast PCs do the most work"). '' when none.
 */
export function freeStrongDevice(busyIds = new Set(), now = Date.now(), version = null) {
  if (process.env.ADAL_LAN_ROBOTS === '0') return ''   // the emergency off switch (sharePower.lanRobots)
  hear()
  // Never one installing an update, silent for 45 s, or on another release than this PC (sharePower.ready).
  const list = [...devices.values()].filter(d => now - d.at < 45e3 && !d.updating && (!version || d.version === version) && !busyIds.has(d.id))
  list.sort((a, b) => (b.cores || 1) - (a.cores || 1) || String(a.id).localeCompare(String(b.id)))
  return list[0]?.id || ''
}

/** The Companions' browsers this PC is connected to now (never opens one). */
export async function connectedBrowsers(now = Date.now()) {
  const out = []
  for (const [id, p] of conns) {
    const d = devices.get(id)
    if (!d || now - d.at >= SEEN_MS) continue
    const b = await Promise.race([p, new Promise(r => setTimeout(() => r(null), 3000))]).catch(() => null)
    if (b?.connected) out.push({ id, name: d.name, browser: b })
  }
  return out
}

export function liveDevices(now = Date.now()) {
  hear()
  return [...devices.values()].filter(d => now - d.at < SEEN_MS).map(({ token, ...d }) => d)
}

export const nameOf = (id) => devices.get(String(id))?.name || ''
/** That PC's own Adal Robots are up (its last announcement said so, within the last 3 minutes). */
export const robotsUpOn = (id, now = Date.now()) => { hear(); const d = devices.get(String(id)); return !!d && d.robots === true && now - d.at < 3 * 60e3 }
/**
 * The strongest idle PC whose own Adal Robots are up (its minute announcement: robots, cores, free memory, load) —
 * for a run this PC is too busy to start (worker: busy hand-off). Not one installing an update, not one over 60 %
 * busy. → its record, or null.
 */
export function idleRobotsPC({ now = Date.now(), not = [] } = {}) {
  return openRobotsPCs({ now, not }).sort(strongestFirst)[0] || null
}
/** The PCs whose own robots are up, idle (under 60 %), not updating, their window not closed by the person. */
export function openRobotsPCs({ now = Date.now(), not = [] } = {}) {
  hear()
  const skip = new Set(not.map(n => String(n).toLowerCase()))
  return [...devices.values()]
    .filter(d => d.robots === true && now - d.at < 3 * 60e3 && !d.updating && !d.closed && !skip.has(String(d.name).toLowerCase()) && (d.load == null || d.load < 60))
}
export const strongestFirst = (a, b) => (b.cores || 0) - (a.cores || 0) || (b.free_gb || 0) - (a.free_gb || 0) || (a.load ?? 50) - (b.load ?? 50)
export function deviceOf(browser) { return browser ? remote.get(browser) || null : null }
export const isRemote = (browser) => !!deviceOf(browser)

function base(d) { return `http://${d.ip.includes(':') ? `[${d.ip}]` : d.ip}:${d.port}` }

function dropConnection(id) {
  const c = conns.get(id)
  conns.delete(id)
  if (c) c.then(b => b.disconnect().catch(() => {})).catch(() => {})
}

/** The Companion's browser (connected once, kept while it stays connected). */
export async function browserForDevice(id, { quiet = false } = {}) {
  const d = devices.get(id)
  if (!d || !deviceLive(id)) throw new Error('That Adal Companion is not on the office network now')
  const have = conns.get(id)
  if (have) {
    const b = await have.catch(() => null)
    if (b?.connected) return b
    conns.delete(id)
  }
  const p = (async () => {
    // Each step by itself and named in the run's log (2026-11-25: "aborted due to timeout" said nothing; the Companion's
    // browser did open, its first start taking longer than the 20 s given).
    const took = [], t0 = Date.now()
    const step = async (name, ms, fn) => {
      const from = Date.now()
      try { const v = await fn(AbortSignal.timeout(ms)); took.push(`${name} ${((Date.now() - from) / 1000).toFixed(1)} s`); return v }
      catch (e) {
        const why = e?.name === 'TimeoutError' || /due to timeout/i.test(String(e?.message)) ? `no answer in ${Math.round((Date.now() - from) / 1000)} s` : (e?.cause?.code || e?.message || 'failed')
        throw new Error(`${name}: ${why}${took.length ? `; before: ${took.join(', ')}` : ''}`)
      }
    }
    const headers = { 'x-adal-robot': d.token }
    // Is it there at all? (A PC that is off fails here in 5 s, whatever a start may take.)
    await step('reaching it', 5000, (signal) => fetch(`${base(d)}/robot/now`, { headers, signal }).then(r => r.arrayBuffer()))
    // quiet: opened for another PC's work — it starts minimized there, never over the person's work.
    const v = await step('opening its robot browser', OPEN_MS(), async (signal) => {
      const r = await fetch(`${base(d)}/robot/json/version${quiet ? '?quiet=1' : ''}`, { headers, signal })
      if (!r.ok) throw new Error(`the Companion's browser did not open (${r.status}${r.status === 404 ? '' : ` ${(await r.text().catch(() => '')).slice(0, 80)}`})`)
      return r.json()
    })
    if (!v.webSocketDebuggerUrl) throw new Error('the Companion gave no browser address')
    const puppeteer = (await import('puppeteer-core')).default
    const b = await step('connecting to it', 20000, (signal) => {
      const c = puppeteer.connect({ browserWSEndpoint: v.webSocketDebuggerUrl, headers, defaultViewport: null, protocolTimeout: 60000 })
      return new Promise((ok, no) => {
        signal.addEventListener('abort', () => { no(signal.reason); c.then(x => x.disconnect()).catch(() => {}) })
        c.then(ok, no)
      })
    })
    // It must answer now, or the run works on the main PC (a browser that connects but never answers held a run 5 min).
    const answers = await Promise.race([b.version().then(() => true, () => false), new Promise(r => setTimeout(() => r(false), 5000))])
    if (!answers) { b.disconnect().catch(() => {}); throw new Error(`its robot browser does not answer (${took.join(', ')})`) }
    steps.set(b, Date.now() - t0 > 3000 ? `: ${took.join(', ')}` : '')
    remote.set(b, d)
    const beat = watchOver(b, d)
    b.on('disconnected', () => { clearInterval(beat); lost.set(id, Date.now()); if (conns.get(id) === p) conns.delete(id) })
    await patchUploads(b)
    console.log(`[remote-browser] connected to ${d.name}'s Adal Browser (${d.ip}): ${took.join(', ')}`)
    // There too: one window, the 5 site tabs (siteTabs.companionSiteTabs; off: ADAL_COMPANION_SITE_TABS=0).
    // (Not when its own robots are up: they keep its tabs — two programs opening them made 10, 2026-12-03.)
    setTimeout(() => { if (process.env.ADAL_BOUNCE_GUARD !== '0' && robotsUpOn(id)) return; import('./siteTabs.js').then(S => S.companionSiteTabs(b, { name: d.name })).catch(() => {}) }, 3000).unref?.()
    return b
  })()
  conns.set(id, p)
  try { return await p } catch (e) { conns.delete(id); throw e }
}

/**
 * A PC switched off or off the network closes nothing: its browser is asked every 5 s, and after 15 s without an answer
 * it is let go — everything waiting on it ends at once, so the run ends (one try) instead of hanging for minutes.
 */
export function watchOver(b, d, { everyMs = 5000, misses = 3, ask = null, answers = null } = {}) {
  let n = 0, asking = false, own = null, grace = 0
  // (Asked over a session: puppeteer answers browser.version() from its own memory.)
  ask = ask || (async () => { own = own || await b.target().createCDPSession(); await own.send('Browser.getVersion') })
  const t = setInterval(async () => {
    if (asking || !b.connected) return
    asking = true
    const ok = await Promise.race([ask().then(() => true, (e) => { own = null; return !/closed|detached|disconnected/i.test(String(e?.message)) && b.connected }), new Promise(r => setTimeout(() => r(false), everyMs - 200))])
    asking = false
    n = ok ? 0 : n + 1
    if (n < misses) return
    // The PC answers: its browser is only slow (a busy PC, the Wi-Fi) — up to a minute more before letting go.
    if (goneCheckOn() && grace < 4 && await (answers || (() => pcAnswers(d.id)))()) {
      if (!grace) console.warn(`[remote-browser] ${d.name}'s browser is slow to answer, the PC answers — waiting`)
      grace++; n = misses - 1; return
    }
    clearInterval(t)
    console.warn(`[remote-browser] ${d.name} does not answer any more — let go`)
    try { await b.disconnect() } catch {}
  }, everyMs)
  t.unref?.()
  return t
}

/** Send one file to the Companion; its path there. */
export async function sendFile(d, localPath) {
  const name = path.basename(localPath).replace(/[^\w.\-]+/g, '_').slice(-120) || 'file'
  const body = await fs.promises.readFile(localPath)
  const r = await fetch(`${base(d)}/robot/file?name=${encodeURIComponent(name)}`, {
    method: 'POST', headers: { 'x-adal-robot': d.token, 'content-type': 'application/octet-stream' }, body, signal: AbortSignal.timeout(120000),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.path) throw new Error(`the file did not reach the Companion (${j.error || r.status})`)
  return j.path
}

/**
 * Every upload (ElementHandle.uploadFile; a file chooser's accept() uses it
 * too) in a Companion's browser sends the files there first. Patched once, on
 * the class of a real handle; uploads in the main PC's browser are unchanged.
 */
async function patchUploads(browser) {
  if (patched) return
  let page = null, own = false
  try {
    page = (await browser.pages())[0]
    if (!page) { page = await browser.newPage(); own = true }
    const h = await page.evaluateHandle(() => document.documentElement)
    const proto = Object.getPrototypeOf(h)
    await h.dispose().catch(() => {})
    patchProto(proto)
  } catch (e) {
    console.warn('[remote-browser] uploads not ready:', e.message)
  } finally {
    if (own) await page.close().catch(() => {})
  }
}

/** (exported for the test) */
export function patchProto(proto) {
  if (patched || !proto || typeof proto.uploadFile !== 'function') return
  const original = proto.uploadFile
  proto.uploadFile = async function (...paths) {
    let d = null
    try { d = deviceOf(this.frame.page().browser()) } catch {}
    if (!d) return original.apply(this, paths)
    const there = []
    for (const p of paths) there.push(await sendFile(d, p))
    return original.apply(this, there)
  }
  patched = true
}

export function _resetForTest() { devices.clear(); conns.clear(); lost.clear(); patched = false }
export const _rememberForTest = (browser, d) => remote.set(browser, d)
