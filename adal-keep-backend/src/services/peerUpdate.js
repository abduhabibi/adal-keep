/**
 * peerUpdate.js — a Companion newer than the main PC (installed from the USB, say) updates Main
 * (the owner, 2026-11-27: "the PCs update each other so all of them always run the same version").
 * Main → Companions is lanServe.js + adal-companion lanupdate.go; this is the way back.
 *
 * Main looks at its Companions' offers (adal-companion peerserve.go: GET :47810/peer/release, /peer/file/<sha>):
 *   • only a release signed with Adal's update key (checked here, never trusted from the Companion),
 *   • only a newer one (lanRelease.isNewer: the commit date, as .adal-version.json),
 *   • every piece fetched and checked by its SHA-256 into a folder; a piece the Companion lacks: not taken,
 *   • said in the window first (one line), installed a minute later and only while no run works (the same
 *     10-minute rule as every update), through the same install, health check and way back (applyLocalRelease).
 * Off: ADAL_PEER_UPDATES=0.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { verifyManifest } from './updateChannel.js'
import { isNewer, piecesOf } from './lanRelease.js'

export const peerUpdatesOn = () => process.env.ADAL_PEER_UPDATES !== '0'
const HEX = /^[0-9a-f]{64}$/
const ANNOUNCE_MS = () => Number(process.env.ADAL_PEER_ANNOUNCE_MS ?? 60_000)

const getJSON = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!r.ok) throw new Error(`${r.status}`)
  return r.json()
}
const getBuf = async (url) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(10 * 60_000) })
  if (!r.ok) throw new Error(`${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

/** The newest signed release the Companions offer that is newer than `mine`. → { url, name, env } or null */
export async function bestOffer(peers, mine, { get = getJSON } = {}) {
  let best = null
  for (const p of peers) {
    try {
      const env = await get(`${p.url}/peer/release`)
      if (!env?.manifest || !verifyManifest(env.manifest, env.signature)) continue
      if (!isNewer(env.manifest, mine)) continue
      if (!best || isNewer(env.manifest, best.env.manifest)) best = { ...p, env }
    } catch {}
  }
  return best
}

// A copy that drops goes on where it stopped (2026-12-02: a 114 MB update did not get across to DESKTOP-1ACAO6S over
// its USB Wi-Fi stick). Each piece goes into <sha>.part, asked with "Range: bytes=<what is here>-", tried again up to 6
// times with growing pauses; a minute with no byte coming counts as dropped. The pieces stay (adal-peer-pieces/) until
// the release is installed, so the next look goes on with them instead of starting again; a release not whole is
// looked at again in 5 minutes (not 30). Off: ADAL_LAN_RESUME=0 (each piece whole in one go, as before).
export const lanResumeOn = () => process.env.ADAL_LAN_RESUME !== '0'
export const PIECES = () => process.env.ADAL_PEER_PIECES || path.join(os.tmpdir(), 'adal-peer-pieces')
const pause = (ms) => new Promise(r => setTimeout(r, ms))
const IDLE_MS = () => Number(process.env.ADAL_LAN_IDLE_MS || 60_000)

/** url → dest, going on from dest.part after a drop. → true when whole (the caller checks the SHA-256). */
export async function getToFile(url, dest, { tries = 6, pauses = [2000, 5000, 10000, 20000, 30000] } = {}) {
  const part = dest + '.part'
  for (let i = 0; i < tries; i++) {
    const have = fs.existsSync(part) ? fs.statSync(part).size : 0
    const ac = new AbortController()
    let idle = setTimeout(() => ac.abort(), IDLE_MS())
    try {
      const r = await fetch(url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: ac.signal })
      if (r.status === 416) { fs.renameSync(part, dest); return true }   // (all of it was here already)
      if (!r.ok) throw new Error(`${r.status}`)
      const append = have > 0 && r.status === 206
      const out = fs.createWriteStream(part, { flags: append ? 'a' : 'w' })
      try {
        for await (const chunk of r.body) {
          clearTimeout(idle); idle = setTimeout(() => ac.abort(), IDLE_MS())
          if (!out.write(chunk)) await new Promise(res => out.once('drain', res))
        }
      } finally { await new Promise(res => out.end(res)) }
      fs.renameSync(part, dest)
      return true
    } catch (e) {
      if (i === 0 || i === tries - 1) console.warn(`[peer-update] copy dropped (${e.message}), ${fs.existsSync(part) ? fs.statSync(part).size : 0} bytes here: going on${i < tries - 1 ? '' : ' at the next look'}`)
      if (i < tries - 1) await pause(pauses[Math.min(i, pauses.length - 1)])
    } finally { clearTimeout(idle) }
  }
  return false
}
const shaOfFile = (f) => new Promise((ok, no) => {
  const h = crypto.createHash('sha256')
  fs.createReadStream(f).on('data', d => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', no)
})

/** Every piece of the offer into dir/files/<sha256>, checked; dir/current.json. → true when whole. */
export async function fetchOffer(offer, dir, { get = getBuf, getTo = null } = {}) {
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true })
  for (const p of piecesOf(offer.env.manifest)) {
    let ok = false
    for (const s of [p.sha256, p.raw?.sha256].filter(x => HEX.test(x || ''))) {
      if (getTo) {
        const dest = path.join(dir, 'files', s)
        try {
          if (fs.existsSync(dest) && await shaOfFile(dest) === s) { ok = true; break }   // (from an earlier look)
          if (!(await getTo(`${offer.url}/peer/file/${s}`, dest))) continue
          if (await shaOfFile(dest) === s) { ok = true; break }
          fs.rmSync(dest, { force: true })   // (wrong bytes: asked again whole next time)
        } catch {}
        continue
      }
      try {
        const b = await get(`${offer.url}/peer/file/${s}`)
        if (crypto.createHash('sha256').update(b).digest('hex') !== s) continue
        fs.writeFileSync(path.join(dir, 'files', s), b)
        ok = true; break
      } catch {}
    }
    if (!ok) return false
  }
  fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify({ manifest: offer.env.manifest, signature: offer.env.signature }))
  return true
}

let pending = null   // { sha, at, offer }
const skipped = new Map()   // sha → until (a release a Companion could not hand whole: again in 30 minutes)
/**
 * One look (every minute, with the update watcher). deps: peers(), mine(), busy() → bool, apply(dir), notice
 * (updateNotice: .peer is the window's line). → what it did: null | 'announced' | 'waiting' | 'installed' | 'failed'
 */
export async function peerStep({ peers, mine, busy, apply, notice, now = Date.now(), get, getFile }) {
  if (!peerUpdatesOn()) return null
  const have = await mine()
  const offer = await bestOffer(await peers(), have, { get })
  if (offer && skipped.get(offer.env.manifest.sha) > now) return null
  if (!offer) { pending = null; if (notice) notice.peer = null; return null }
  const m = offer.env.manifest
  if (pending?.sha !== m.sha) {
    pending = { sha: m.sha, at: now }
    if (notice) notice.peer = { from: offer.name || offer.url, short: m.short || String(m.sha).slice(0, 7), at: new Date(now).toISOString() }
    console.log(`🆕 ${offer.name || offer.url} runs a newer Adal Keep (${m.short || m.sha}): it is installed here in a minute, when no run works`)
    return 'announced'
  }
  if (now - pending.at < ANNOUNCE_MS() || await busy()) return 'waiting'
  const resume = lanResumeOn() && !getFile
  const dir = resume ? path.join(PIECES(), String(m.sha).replace(/[^\w]/g, '').slice(0, 64)) : fs.mkdtempSync(path.join(os.tmpdir(), 'adal-peer-'))
  let keep = false
  try {
    if (resume) { fs.mkdirSync(dir, { recursive: true }); oldPieces(dir) }
    if (!(await fetchOffer(offer, dir, resume ? { getTo: getToFile } : { get: getFile }))) {
      keep = resume   // (what came stays: the next look goes on from there)
      console.warn(`[peer-update] ${offer.name || offer.url}: not every piece of ${m.short} came${resume ? ' — going on with the rest in 5 minutes' : ': not taken'}`)
      skipped.set(m.sha, now + (resume ? 5 : 30) * 60_000); pending = null; if (notice) notice.peer = null; return 'failed'
    }
    const r = await apply(dir)
    console.log(`[peer-update] ${m.short} from ${offer.name || offer.url}: ${r?.error || r?.message || 'done'}`)
    pending = null
    if (notice) notice.peer = null
    return r?.error ? 'failed' : 'installed'
  } finally { if (!keep) fs.rmSync(dir, { recursive: true, force: true }) }
}
// Pieces of other releases kept from before (older than 2 days): gone, so they never fill the disk.
function oldPieces(keepDir) {
  try {
    for (const d of fs.readdirSync(PIECES())) {
      const f = path.join(PIECES(), d)
      if (f !== keepDir && Date.now() - fs.statSync(f).mtimeMs > 2 * 86400_000) fs.rmSync(f, { recursive: true, force: true })
    }
  } catch {}
}
export const _resetPeerForTests = () => { pending = null; skipped.clear() }
