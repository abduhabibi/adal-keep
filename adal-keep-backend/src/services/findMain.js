/**
 * The main PC moved to another address: found again within seconds (2026-12-03, KKK Wi-Fi: DESKTOP-1ACAO6S moved
 * from 192.168.1.7 to .10 and DESKTOP-RPFQ8LN kept main_url http://192.168.1.7:4000 for a long time — no updates,
 * no main PC — until discovery finally found .10).
 *
 * On a Companion or follower (data/main-pc.json main_url), the saved address is asked every 5 s. While it answers,
 * the main PC's instance and computer name are kept (main-pc.json main_instance / main_host). When it fails twice
 * in a row, or for 20 s, three searches start AT ONCE, side by side; the first that finds OUR main PC wins:
 *   - the UDP discovery broadcast (discovery.js), and where the main PC said it is (its id, pcPresence.js);
 *   - its Windows computer name (dns.lookup: the system resolver — NetBIOS / LLMNR / DNS on Windows);
 *   - every address of this PC's /24 on the main PC's port, 64 at a time, asking /api/health.
 * Ours = /api/health says the same instance (with none known yet: any main PC that is not this PC).
 * The new address is saved at once (main_url, the key kept) and logged plainly:
 *   [main-pc] found DESKTOP-1ACAO6S at 192.168.1.10 (was 192.168.1.7)
 * Again every 15 s for 2 minutes, then every minute, while it is not found. Off: ADAL_FIND_MAIN_FAST=0.
 */
import dns from 'dns'
import net from 'net'
import { getLanAddresses, discoverServer } from './discovery.js'

export const findMainOn = (env = process.env) => env.ADAL_FIND_MAIN_FAST !== '0'

/** /api/health at u: { instance, host, role } or null. */
export async function healthAt(u, ms = 1500) {
  try {
    const r = await fetch(`${String(u).replace(/\/+$/, '')}/api/health`, { signal: AbortSignal.timeout(ms) })
    const j = await r.json()
    return r.ok && j?.status === 'ok' ? j : null
  } catch { return null }
}

const knock = (host, port, ms = 700) => new Promise((ok) => {
  const s = net.connect({ host, port })
  const done = (v) => { s.destroy(); ok(v) }
  s.setTimeout(ms, () => done(false)); s.once('connect', () => done(true)); s.once('error', () => done(false))
})

/** Every other address of this PC's /24 networks (Tailscale and link-local left out). */
export function scanTargets(mine = getLanAddresses()) {
  const out = new Set()
  for (const ip of mine) {
    const p = ip.split('.').map(Number)
    if (p.length !== 4 || p[0] === 127 || (p[0] === 169 && p[1] === 254) || (p[0] === 100 && (p[1] & 0xC0) === 64)) continue
    for (let h = 1; h < 255; h++) if (h !== p[3]) out.add(`${p[0]}.${p[1]}.${p[2]}.${h}`)
  }
  return [...out]
}

/**
 * The three searches side by side; resolves with { url, how } for the first that is ours, or null (in ~8 s).
 * deps (tests): health, lookup(host) → [ip], broadcast() → url|null, presence() → [url], targets() → [ip], knock.
 */
export async function findMainFast({ old, instance, host, ownInstance, deps = {} }) {
  const d = {
    health: healthAt,
    lookup: (h) => dns.promises.lookup(h, { all: true, family: 4 }).then(a => a.map(x => x.address)).catch(() => []),
    broadcast: () => discoverServer({ timeoutMs: 2500 }).then(i => i?.url || null).catch(() => null),
    presence: () => [],
    targets: () => scanTargets(),
    knock,
    ...deps,
  }
  const oldUrl = String(old || '').replace(/\/+$/, '')
  let port = 4000
  try { port = Number(new URL(oldUrl).port) || 4000 } catch {}
  let found = null
  const ours = async (u, how) => {
    u = String(u || '').replace(/\/+$/, '')
    if (found || !u || u === oldUrl) return false
    const h = await d.health(u)
    if (!h || found) return false
    if (instance ? h.instance !== instance : (h.instance === ownInstance || h.role !== 'main')) return false
    found = { url: u, how, host: h.host || host || '' }
    return true
  }
  const byBroadcast = async () => {
    for (const u of await Promise.resolve(d.presence()).catch(() => [])) if (await ours(u, 'id')) return
    await ours(await d.broadcast(), 'broadcast')
  }
  const byName = async () => {
    if (!host) return
    for (const ip of await d.lookup(host)) if (net.isIPv4(ip) && await ours(`http://${ip}:${port}`, 'name')) return
  }
  const byScan = async () => {
    const list = d.targets()
    let i = 0
    const worker = async () => {
      while (!found && i < list.length) {
        const ip = list[i++]
        if (await d.knock(ip, port)) await ours(`http://${ip}:${port}`, 'network')
      }
    }
    await Promise.all(Array.from({ length: Math.min(64, list.length) }, worker))
  }
  await Promise.race([
    Promise.all([byBroadcast(), byName(), byScan()]),
    new Promise(r => setTimeout(r, 8000).unref?.()),
  ])
  return found
}

/**
 * Watches the saved address (every 5 s) and heals it. mp = mainPC.js (mainURL, isCompanion, isFollower, instanceId,
 * mainFacts, saveFoundMain). Returns { step(now), stop(), state }.
 */
export function watchMain({ mp, every = 5000, log = console, deps, timer = true } = {}) {
  const state = { fails: 0, deadSince: 0, lastSearch: 0, lastOk: 0, searching: false }
  const step = async (now = Date.now()) => {
    if (!findMainOn() || state.searching) return false
    const url = mp.mainURL()
    if (!url || !(mp.isCompanion() || mp.isFollower())) return false
    const facts = mp.mainFacts()
    const h = await (deps?.health || healthAt)(url, 3000)
    if (h && (!facts.instance || h.instance === facts.instance)) {
      state.fails = 0; state.deadSince = 0; state.lastOk = now
      if (h.instance && (h.instance !== facts.instance || (h.host && h.host !== facts.host))) mp.mainFacts({ instance: h.instance, host: h.host || facts.host })
      return false
    }
    state.fails++
    if (!state.deadSince) state.deadSince = now
    if (state.fails < 2 && now - state.deadSince < 20000) return false
    const gap = now - state.deadSince > 120000 ? 60000 : 15000
    if (state.lastSearch && now - state.lastSearch < gap) return false
    state.lastSearch = now; state.searching = true
    try {
      const got = await findMainFast({ old: url, instance: facts.instance, host: facts.host, ownInstance: mp.instanceId(), deps })
      if (!got) { log.log?.(`[main-pc] ${url} does not answer and the main PC was not found on the network yet — looking again soon`); return false }
      const at = (u) => { try { return new URL(u).hostname } catch { return u } }
      log.log?.(`[main-pc] found ${got.host || facts.host || 'the main PC'} at ${at(got.url)} (was ${at(url)}; by its ${got.how})`)
      mp.saveFoundMain(got.url)
      state.fails = 0; state.deadSince = 0; state.lastSearch = 0; state.lastOk = now
      return true
    } finally { state.searching = false }
  }
  let t = null
  if (timer) { t = setInterval(() => { step().catch(() => {}) }, every); t.unref?.() }
  return { step, state, stop: () => clearInterval(t), answeredRecently: (ms = 60000, now = Date.now()) => !!state.lastOk && now - state.lastOk < ms }
}

let watcher = null
/** main.js: on this PC (only does anything on a Companion or follower). */
export async function startMainWatch() {
  if (!findMainOn() || watcher) return watcher
  const mp = await import('./mainPC.js')
  const P = await import('./pcPresence.js').catch(() => null)
  watcher = watchMain({ mp, deps: { presence: () => { try { const p = P?.presenceNow?.(); const id = mp.mainFacts().pc_id; return id && p?.urlsOf ? p.urlsOf(id) : [] } catch { return [] } } } })
  return watcher
}
export const mainWatch = () => watcher
