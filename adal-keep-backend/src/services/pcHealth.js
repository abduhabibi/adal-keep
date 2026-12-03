/**
 * pcHealth.js — the PC's own dangers, found before they hurt:
 *   - the disk filling up (documents, backups and the database stop being saved);
 *   - the database damaged (checked once a day: PRAGMA quick_check);
 *   - a server that froze and was restarted (watchdog.js, data/last-freeze.json).
 * Each shows in the notification bar on this PC (attention calls) and goes to
 * Adal Keep Admin with the PC's health (diag.js).
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const BACKEND = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
export const LOW_DISK_MB = 3 * 1024
const DAY = 24 * 3600 * 1000

let state = { at: null, disk: null, database: null, freeze: null }
let timer = null

/** Free space on the disk that holds Adal Keep, in MB. */
export function diskFree(dir = BACKEND) {
  try { const s = fs.statfsSync(dir); return { free_mb: Math.round(s.bavail * s.bsize / 1048576), total_mb: Math.round(s.blocks * s.bsize / 1048576) } } catch { return null }
}

export async function checkDatabase(db) {
  const at = new Date().toISOString()
  try {
    const row = (await db.raw('PRAGMA quick_check'))?.[0]
    const said = row ? String(Object.values(row)[0]) : 'ok'
    let size_mb = null
    try { size_mb = Math.round(fs.statSync(path.join(BACKEND, 'data.sqlite')).size / 104857.6) / 10 } catch {}
    return { ok: said === 'ok', at, why: said === 'ok' ? null : said.slice(0, 200), size_mb }
  } catch (e) { return { ok: false, at, why: String(e.message).slice(0, 200) } }
}

export function lastFreeze() {
  try {
    const f = JSON.parse(fs.readFileSync(path.join(BACKEND, 'data', 'last-freeze.json'), 'utf8'))
    return Date.now() - Date.parse(f.at) < 7 * DAY ? f : null
  } catch { return null }
}

// More of the PC's health in plain words (2026-12-02 review; off: ADAL_HEALTH_MORE=0): copying with another PC
// stopped a day ago, no good backup for 2 days, the database still busy after every try in the last hour.
export const healthMoreOn = () => process.env.ADAL_HEALTH_MORE !== '0'
const HOUR = 3600 * 1000
export async function moreHealth({ now = Date.now(), node, backup, fails = [] } = {}) {
  const out = []
  try {
    if (node?.engine?.db) {
      const me = node.engine.pcId
      const pcs = await node.engine.db.raw(`SELECT pc_id, name, seen_at FROM sync_pcs WHERE revoked_at IS NULL AND suspended_at IS NULL`)
      for (const p of pcs) {
        if (p.pc_id === me) continue
        const seen = Math.max(p.seen_at ? Date.parse(p.seen_at) || 0 : 0, Number(node.peerState?.get(p.pc_id)?.seen) || 0)   // (never seen: not said)
        if (seen && now - seen > DAY) out.push({ kind: 'copy', name: p.name || 'another PC', since: new Date(seen).toISOString() })
      }
    }
  } catch {}
  if (backup && backup.enabled !== false && backup.mine) {
    const good = (backup.last_good_at || backup.last_ok) ? Date.parse(backup.last_good_at || backup.last_ok) || 0 : 0
    if (now - good > 2 * DAY) out.push({ kind: 'backup', since: good ? new Date(good).toISOString() : null, why: backup.last_error || null })
  }
  const n = fails.filter(t => now - t < HOUR).length
  if (n) out.push({ kind: 'busy', n })
  return out
}
async function gatherMore() {
  if (!healthMoreOn()) return []
  const sync = await import('./sync/index.js').catch(() => null)
  const node = sync?.syncNode?.() || null
  let backup = null
  try {
    const b = (await import('./telegramBackup.js')).getConfig()
    const { notMainPC } = await import('./mainPC.js')
    backup = { ...b, mine: node ? node.roles.isMain() : !notMainPC() }   // (the backups are the main role's)
  } catch {}
  const { busyFails } = await import('./dbSteady.js')
  return moreHealth({ node, backup, fails: busyFails })
}

export async function checkPC(db, { withDatabase = true } = {}) {
  state = {
    at: new Date().toISOString(),
    disk: diskFree(),
    database: withDatabase ? await checkDatabase(db) : state.database,
    freeze: lastFreeze(),
    more: await gatherMore().catch(() => []),
  }
  if (state.disk && state.disk.free_mb < LOW_DISK_MB) console.error(`[pc] the disk is almost full: ${state.disk.free_mb} MB free`)
  if (state.database && !state.database.ok) console.error(`[pc] the database check failed: ${state.database.why}`)
  return state
}

export const pcStatus = () => state

/** For the notification bar on this PC (attention calls; negative numbers are not runs). */
export function pcCalls(s = state) {
  const out = []
  if (s.disk && s.disk.free_mb < LOW_DISK_MB) out.push({ run_id: -101, full_name: 'This PC', title: `The disk is almost full: ${(s.disk.free_mb / 1024).toFixed(1)} GB left`, body: 'Free some space (empty the Recycle Bin, move old files away), or documents and backups stop being saved.', at: Date.parse(s.at) || Date.now(), image: null })
  const when = (iso) => { const h = Math.round((Date.now() - Date.parse(iso)) / HOUR); return h < 48 ? `${h} hours ago` : `${Math.round(h / 24)} days ago` }
  for (const m of healthMoreOn() ? s.more || [] : []) {
    if (m.kind === 'copy') out.push({ run_id: -103, full_name: 'This PC', title: `${m.name} has not copied with this PC since ${when(m.since)}`, body: `Turn ${m.name} on (with Adal Keep open) on the office network: the two then catch up by themselves — profiles, documents and updates. Nothing is lost meanwhile.`, at: Date.parse(s.at) || Date.now(), image: null })
    if (m.kind === 'backup') out.push({ run_id: -104, full_name: 'This PC', title: m.since ? `No backup to Telegram since ${when(m.since)}` : 'No backup to Telegram yet', body: `${m.why ? `It said: ${String(m.why).slice(0, 120)}. ` : ''}Keep this PC on with internet for an hour; if it stays, open Settings → Backup & updates.`, at: Date.parse(s.at) || Date.now(), image: null })
    if (m.kind === 'busy') out.push({ run_id: -105, full_name: 'This PC', title: `The database was too busy ${m.n} time${m.n === 1 ? '' : 's'} in the last hour`, body: 'Something you saved may not have been kept: look at your last change once more. Adal has been told.', at: Date.parse(s.at) || Date.now(), image: null })
  }
  if (s.database && !s.database.ok) out.push({ run_id: -102, full_name: 'This PC', title: 'The database check found a problem', body: 'Adal has been told. Keep working; do not turn the PC off while it saves. The backup has a good copy.', at: Date.parse(s.database.at) || Date.now(), image: null })
  return out
}

export function startPCHealth(db) {
  if (timer || process.env.NODE_ENV === 'test') return
  // The disk every 30 minutes, the database once a day (the day kept over restarts: reading
  // the whole database at each start made a slow disk busy just after Adal Keep opened).
  const DONE = path.join(BACKEND, 'data', 'pc-check.json')
  let lastDb = 0
  try { const j = JSON.parse(fs.readFileSync(DONE, 'utf8')); if (j.ok) lastDb = Math.min(Date.now(), Date.parse(j.at) || 0) } catch {}
  const kept = () => { try { fs.writeFileSync(DONE, JSON.stringify({ at: state.database?.at, ok: !!state.database?.ok })) } catch {} }
  setTimeout(() => checkPC(db, { withDatabase: false }).catch(() => {}), 3 * 60 * 1000).unref?.()
  setTimeout(() => { if (Date.now() - lastDb >= DAY) { lastDb = Date.now(); checkPC(db).then(kept).catch(() => {}) } }, 20 * 60 * 1000).unref?.()
  timer = setInterval(() => {
    const withDatabase = Date.now() - lastDb >= DAY
    if (withDatabase) lastDb = Date.now()
    checkPC(db, { withDatabase }).then(() => { if (withDatabase) kept() }).catch(() => {})
  }, 30 * 60 * 1000)
  timer.unref?.()
}
