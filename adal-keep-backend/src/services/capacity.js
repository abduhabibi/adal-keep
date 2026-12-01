/**
 * capacity.js — how many robots this PC runs at once (the owner, 2026-12-01: "start robots according to the
 * performance of the PC, if it can make 2 simply then do it, up to 10, and tell me how much robots this PC is capable
 * of"). Each run works in its own tab of the one robot window, on the PC where it was pressed (never moved).
 *
 *   by the processor: one run per hardware thread (a run waits on the sites most of the time; two threads → 2)
 *   by the memory:    (free memory + what the robot browser holds now − a reserve for the person) ÷ one run tab
 *                     reserve: 1.5 GB, or 20 % of the memory when that is more (Windows, Adal Keep, the person's work)
 *                     one run tab: measured from the robot browser (its memory ÷ its tabs, a run tab counted 2.5×
 *                     an idle one), never under 250 MB; 350 MB until measured
 *   the number:       the smaller of the two, 1 to 10
 *   live:             looked at again every 2 minutes; the processor over 85 % → no new run now (the ones working go
 *                     on); free memory under the reserve → no new run now. A started run is never stopped for room.
 * Off: ADAL_PARALLEL_RUNS=0 (one at a time, as before). ADAL_PARALLEL_RUNS=<n>: at most n.
 */
import os from 'os'

export const MAX = 10
export const TAB_FLOOR_MB = 250
export const TAB_DEFAULT_MB = 350
export const reserveMB = (totalMB) => Math.max(1536, Math.round(totalMB * 0.2))

/**
 * Pure. → { n, byCpu, byRam, why }.
 * threads: hardware threads; totalMB, freeMB: the PC's memory; browserMB: what the robot browser holds now (it is
 * the robots' own: counted as room); tabMB: one run tab; cap: ADAL_PARALLEL_RUNS.
 */
export function capacityOf({ threads, totalMB, freeMB, browserMB = 0, tabMB = TAB_DEFAULT_MB, cap = process.env.ADAL_PARALLEL_RUNS }) {
  if (String(cap) === '0') return { n: 1, byCpu: 1, byRam: 1, why: 'one at a time (ADAL_PARALLEL_RUNS=0)' }
  const tab = Math.max(TAB_FLOOR_MB, Number(tabMB) || TAB_DEFAULT_MB)
  const byCpu = Math.max(1, Math.floor(Number(threads) || 1))
  const room = Number(freeMB) + Number(browserMB || 0) * 0.5 - reserveMB(Number(totalMB))
  const byRam = Math.max(1, Math.floor(room / tab))
  let n = Math.min(byCpu, byRam, MAX)
  const forced = Number(cap)
  if (forced > 0) n = Math.min(n, Math.floor(forced))
  n = Math.max(1, n)
  const why = n === byCpu ? `${byCpu} processor thread${byCpu === 1 ? '' : 's'}` : n === byRam ? `memory: about ${tab} MB a robot, ${Math.round(Number(freeMB))} MB free` : n === MAX ? `at most ${MAX}` : `at most ${forced} (ADAL_PARALLEL_RUNS)`
  return { n, byCpu, byRam, tabMB: tab, why }
}

/** Pure. May one more run start now? working: runs working; cpu: busy share 0-1 (null unknown); freeMB, totalMB. */
export function mayStartMore({ working, n, cpu, freeMB, totalMB }) {
  if (working < 1) return { ok: true }
  if (working >= n) return { ok: false, why: `${n} working (this PC's number)` }
  if (cpu != null && cpu >= 0.85) return { ok: false, why: `the processor is at ${Math.round(cpu * 100)} %` }
  if (freeMB < reserveMB(totalMB)) return { ok: false, why: `${Math.round(freeMB)} MB free` }
  return { ok: true }
}

// ── This PC ────────────────────────────────────────────────────────────────────────────────────────────────────
let now = null   // { n, byCpu, byRam, tabMB, why, threads, totalMB, freeMB, at }
let tabMeasured = null

/** The robot browser's memory and tabs (Linux: /proc PSS; Windows: its processes' working sets). → { mb, tabs } | null */
export async function browserMemory() {
  try {
    const { openBrowserIfAny, PROFILE_DIR } = await import('./browser.js')
    const b = await openBrowserIfAny()
    if (!b) return null
    const tabs = (await b.pages().catch(() => [])).filter(p => { try { return /^https?:/.test(p.url()) } catch { return false } }).length
    let kb = 0
    if (process.platform === 'linux') {
      const fs = await import('fs')
      for (const pid of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x))) {
        try {
          if (!fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(PROFILE_DIR)) continue
          kb += Number(/^Pss:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] || 0)
        } catch {}
      }
    } else if (process.platform === 'win32') {
      const { execFileSync } = await import('child_process')
      const ps = `(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${PROFILE_DIR.replace(/'/g, "''")}') } | Measure-Object -Property WorkingSetSize -Sum).Sum`
      kb = Math.round(Number(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 30000, windowsHide: true, encoding: 'utf8' }).trim() || 0) / 1024)
    }
    return kb ? { mb: Math.round(kb / 1024), tabs } : null
  } catch { return null }
}

/** One run tab, from the browser's memory: (its memory ÷ (tabs + 1.5 × the run tabs)) × 2.5 — a working tab weighs more. */
export const tabFromBrowser = ({ mb, tabs, runs = 0 }) => tabs > 0 ? Math.round(mb / (tabs + 1.5 * runs) * 2.5) : null

export async function measure({ runs = 0 } = {}) {
  const m = await browserMemory()
  const t = m ? tabFromBrowser({ ...m, runs }) : null
  if (t) tabMeasured = tabMeasured ? Math.round(tabMeasured * 0.7 + t * 0.3) : t
  const totalMB = Math.round(os.totalmem() / 1048576), freeMB = Math.round(os.freemem() / 1048576)
  const threads = os.cpus().length
  now = { ...capacityOf({ threads, totalMB, freeMB, browserMB: m?.mb || 0, tabMB: tabMeasured || TAB_DEFAULT_MB }), threads, totalMB, freeMB, browserMB: m?.mb ?? null, measured: !!tabMeasured, at: Date.now() }
  if (process.env.ADAL_ROBOT_PROCESS === '1') writeFile(now)
  return now
}

// Written by Adal Robots (data/capacity.json) at each look: Adal Keep's server reads it for Settings, the fleet's beat.
import path from 'path'
import fs from 'fs'
const FILE = () => path.resolve(process.env.ADAL_ROBOTS_DATA || path.join(process.cwd(), 'data'), 'capacity.json')
function writeFile(c) { try { fs.mkdirSync(path.dirname(FILE()), { recursive: true }); fs.writeFileSync(FILE() + '.new', JSON.stringify(c)); fs.renameSync(FILE() + '.new', FILE()) } catch {} }
/** What Adal Robots last measured (10 minutes at most), else the number from this PC's processor and memory. */
export function readCapacity() {
  try { const c = JSON.parse(fs.readFileSync(FILE(), 'utf8')); if (Date.now() - Number(c.at) < 10 * 60e3) return { ...c, line: capacityLine(c) } } catch {}
  const c = capacityNow()
  return { ...c, line: capacityLine(c) }
}

/** The number now (measured at the start and every 2 minutes). */
export const capacityNow = () => now || { ...capacityOf({ threads: os.cpus().length, totalMB: os.totalmem() / 1048576, freeMB: os.freemem() / 1048576 }), threads: os.cpus().length, totalMB: Math.round(os.totalmem() / 1048576), freeMB: Math.round(os.freemem() / 1048576), measured: false, at: Date.now() }

/** "This PC can do N robots at once — 2 threads, 7 GB". */
export const capacityLine = (c = capacityNow()) => `This PC can do ${c.n} robot${c.n === 1 ? '' : 's'} at once — ${c.threads} processor thread${c.threads === 1 ? '' : 's'}, ${(c.totalMB / 1024).toFixed(1)} GB memory (${(c.freeMB / 1024).toFixed(1)} GB free)`

let timer = null, lastN = null
export function startCapacity({ runs = () => 0, log = console.log } = {}) {
  if (timer) return
  const look = async () => {
    const c = await measure({ runs: runs() }).catch(() => null)
    if (c && c.n !== lastN) { lastN = c.n; log(`[capacity] ${capacityLine(c)} (${c.why}; a robot about ${c.tabMB} MB${c.measured ? ', measured' : ''})`) }
  }
  look()
  timer = setInterval(look, 2 * 60e3); timer.unref?.()
}
export const _setForTest = (c) => { now = c; lastN = null }
