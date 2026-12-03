/**
 * browser.js
 *
 * Single persistent Chromium instance shared across all automation lanes.
 * Never spawns more than one browser process.
 *
 * Adal Browser (<install>\\browser\\AdalBrowser.exe) is Adal Keep's own Chromium:
 * no Brave or Chrome is needed. The agents work in ONE window kept out of sight
 * (off the screen): a run that needs nobody is never seen, and nothing ever
 * pops up. A person brings a tab forward by pressing Open in the notification
 * (LiveTab). All runs
 * share one profile: one sign-in, and passwords saved in it stay.
 *
 * Cross-platform: Windows / macOS / Linux.
 *
 * v2 — A run's tab is never throttled: its focus is emulated while the run has
 *      it (tabManager.setupTab). The flags that switched the slowing of every
 *      tab behind off (background-timer-throttling, renderer-backgrounding)
 *      are gone since 2026-11-25: tabs finished runs left ran on at full speed.
 *
 * v3 — Removed `--blink-settings=imagesEnabled=false`. That flag is
 *      browser-wide and can't be overridden per-tab, which made the
 *      Musaned reCAPTCHA image challenges render as empty white squares.
 *      Image policy is now decided per-job in worker.js via the dynamic
 *      `page.__adalAllowImages` flag inside the request interceptor.
 */

import { robotsInApp } from './robotsInApp.js'
import fs from 'fs'
import os from 'os'
import { headlessArgs, noWindows } from './noWindows.js'
import { watchingNow, watchedWindow } from './watchRobots.js'
import path from 'path'
import { spawn, execFile, execFileSync } from 'child_process'
import { fileURLToPath } from 'url'

let _browser = null
/**
 * Still connected. Puppeteer 25 dropped isConnected() for the `connected`
 * getter: `_browser.isConnected && _browser.isConnected()` was always false,
 * so every look made a NEW connection to Adal Browser (2026-11-23, Main): each one ran
 * the 7-s port check on a weak PC (the live view gave up at 6 s: "does not
 * answer"), the old connections were never let go, and each new one put its own
 * request filter on the run's tabs — Musaned's page stayed blank.
 */
export const alive = (b) => !!b && (typeof b.isConnected === 'function' ? b.isConnected() : b.connected === true)
let _connecting = null

/**
 * Adal Browser's executable, or null.
 *
 * Windows: only Adal Keep's own browser (<install>\\browser\\AdalBrowser.exe,
 * or ADAL_BROWSER_EXE on a Companion). Never Brave, Chrome or Edge of the PC
 * (asked on 2026-11-20: Transitions opened the PC's Chrome — "Brave not
 * found → using chrome.exe" — slow, on the screen, and signed in nowhere).
 * Linux / macOS (developers' PCs): the Chromium that is there.
 */
export function findBrowserExecutable() {
  if (!ADAL_MODE) return systemBrowser()
  if (process.platform === 'win32') {
    try { return fs.existsSync(OWN_BROWSER) ? OWN_BROWSER : null } catch { return null }
  }
  const candidates = [OWN_BROWSER]
  if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    )
  } else {
    candidates.push(
      '/usr/bin/brave-browser',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
    )
  }
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c } catch {}
  }
  return null
}

// One browser profile for Adal Keep, kept between restarts (LMIS and Musaned
// stay signed in). The launcher opens the Adal Keep page with this same
// profile, so the page and every run are tabs of ONE window.
// Adal Browser has a profile of its own: Chromium refuses a profile a newer
// browser wrote, and Brave's may be newer.
// (A Companion standing in for the main PC: its own Adal Browser, ADAL_BROWSER_EXE.)
const OWN_BROWSER = process.env.ADAL_BROWSER_EXE || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'browser', 'AdalBrowser.exe')

/*
 * Which browser the robots use (the owner, 2026-11-23: "get that specific browser stuff [from before Adal
 * Browser] and put it back here and just make the robots work"):
 *   system (default) — as before f7eb45e (2026-11-04): the PC's own Brave, else Chrome, else Edge (Windows
 *     always has Edge), started by Adal Keep on port 9222 with its own profile and driven over CDP; a run's
 *     tab is a plain new tab. Out of sight: headless on Linux, off-screen on Windows. Adal Browser only when
 *     the PC has none of them.
 *   adal (ADAL_ROBOT_BROWSER=adal) — Adal Browser (<install>\browser\AdalBrowser.exe) only, its agents' window.
 */
export const ADAL_MODE = process.env.ADAL_ROBOT_BROWSER === 'adal'
export const robotBrowserMode = () => (ADAL_MODE ? 'adal' : 'system')
export function systemBrowser(exists = fs.existsSync, platform = process.platform) {
  const c = []
  if (platform === 'win32') {
    const pf = process.env['ProgramFiles'] || 'C:\\Program Files'
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
    const la = process.env['LOCALAPPDATA'] || path.join(process.env.USERPROFILE || 'C:\\Users\\Public', 'AppData', 'Local')
    c.push(
      path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(pf86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(la, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(la, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    )
  } else if (platform === 'darwin') {
    c.push('/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge')
  } else {
    c.push('/usr/bin/brave-browser', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium')
  }
  c.push(OWN_BROWSER)   // none of them: Adal Browser after all
  for (const x of c) { try { if (exists(x)) return x } catch {} }
  return null
}
export const ownBrowserPath = () => OWN_BROWSER
/** The profile folder for that browser: Brave keeps the old one; another browser its own (a profile a newer browser wrote is refused). */
export function profileFor(exe, mode = robotBrowserMode()) {
  const name = String(exe || '').toLowerCase()
  if (mode === 'adal' ? (process.platform === 'win32' || fs.existsSync(OWN_BROWSER)) : name === String(OWN_BROWSER).toLowerCase()) return 'adal-browser'
  if (/msedge/.test(name)) return 'browser-profile-edge'
  if (/chrome|chromium/.test(name) && !/brave/.test(name)) return 'browser-profile-chrome'
  return 'browser-profile'
}
export const PROFILE_DIR = process.env.ADAL_BROWSER_PROFILE ||
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', profileFor(findBrowserExecutable()))
// Out of sight needs today's AdalKeep.exe: an older one opens Adal Keep's page
// inside this browser, and that page must stay on the screen.
// Adal Robots with its window on the screen (the person ticks in it): only in that program (ADAL_ROBOT_PROCESS) and
// only when switched on for this PC (ADAL_ROBOTS_WINDOW=1). Off: no window, as the owner asked (2026-11-23). Adal
// Keep itself never shows one.
export const robotWindow = () => process.env.ADAL_ROBOT_PROCESS === '1' && process.env.ADAL_ROBOTS_WINDOW === '1'
const HIDDEN = !robotWindow() && (process.platform !== 'win32' || process.env.ADAL_HIDDEN_AGENTS === '1')
/** A person is needed in this tab: it and its window to the front (only with the window switched on). */
export async function raiseForPerson(page) {
  if (!robotWindow() || !page || page.isClosed?.()) return false
  const c = await page.createCDPSession().catch(() => null)
  if (!c) return false
  try {
    const { windowId, bounds } = await c.send('Browser.getWindowForTarget')
    if (bounds?.windowState === 'minimized') await c.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
    await c.send('Page.bringToFront')
    return true
  } catch { return false } finally { c.detach().catch(() => {}) }
}
const DEBUG_PORT = Number(process.env.ADAL_CDP_PORT) || 9222   // (Adal Robots may use another: robots/adal-robots.mjs)
const OFF = { left: -32000, top: -32000, width: 1366, height: 900 }
export const OFF_BOUNDS = OFF   // (services/watchRobots.js sends the window back here)

/**
 * Start Brave fresh: one window, no tabs brought back from last time. Brave
 * is usually stopped without closing (the PC shut down, Adal Keep restarted),
 * so it thought it had crashed and reopened every old tab — slow (each old
 * portal page loads again) and a second window. Its last session is let go
 * (runs open their own tabs again anyway) and it starts on a new tab.
 */
function freshStart() {
  try {
    const prefs = path.join(PROFILE_DIR, 'Default', 'Preferences')
    if (fs.existsSync(prefs)) {
      const p = JSON.parse(fs.readFileSync(prefs, 'utf8'))
      p.profile = { ...(p.profile || {}), exit_type: 'Normal', exited_cleanly: true }
      p.session = { ...(p.session || {}), restore_on_startup: 5 }
      // A site zoomed out or in once (Ctrl −, Ctrl +) stays so for good: every site at 100 % again (a page at 67 % reads
      // 1920×878 in a 1280×585 window). Off: ADAL_FREE_VIEWPORT=0.
      if (process.env.ADAL_FREE_VIEWPORT !== '0' && p.partition?.per_host_zoom_levels) delete p.partition.per_host_zoom_levels
      fs.writeFileSync(prefs, JSON.stringify(p))
    }
    const sessions = path.join(PROFILE_DIR, 'Default', 'Sessions')
    for (const f of fs.existsSync(sessions) ? fs.readdirSync(sessions) : []) fs.rmSync(path.join(sessions, f), { force: true })
  } catch (e) { console.warn('[browser] fresh start:', e.message) }
}

// The browser's own work that no run needs (2026-11-25, measured): its component updates (1–3 s of processor and 25–47 MB
// down in the first 2 minutes after each fresh start), its account sync, its default apps; pages kept in memory for a
// "Back" nobody presses (about 100 MB at a run's peak). ADAL_BROWSER_DIET=0: as before.
const DIET = process.env.ADAL_BROWSER_DIET !== '0'
export const DIET_FLAGS = ['--disable-component-update', '--disable-sync', '--disable-default-apps', '--disable-domain-reliability']

const BROWSER_ARGS = [
  ...(DIET ? DIET_FLAGS : []),
  // Linux: no window at all (services/noWindows.js); the live view shows the pages.
  ...headlessArgs(),
  `--remote-debugging-port=${DEBUG_PORT}`,
  `--user-data-dir=${PROFILE_DIR}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-crash-restore-bubble',
  // Out of sight from its first moment.
  ...(HIDDEN ? [`--window-position=${OFF.left},${OFF.top}`, `--window-size=${OFF.width},${OFF.height}`] : ['--start-maximized']),
  // Windows / Mac: drawing pages on the graphics chip leaves the processor
  // free (low-end PCs slowed down with everything drawn by the processor).
  ...(process.platform === 'linux' ? ['--disable-gpu'] : []),
  // Linux with the robot window on the screen: Wayland when the desktop is Wayland (else X), a normal window.
  ...(process.platform === 'linux' && !noWindows() ? ['--ozone-platform-hint=auto'] : []),
  '--disable-dev-shm-usage',
  '--disable-background-networking',
  // A run's window out of sight keeps its full speed. Tabs behind are slowed as in any browser (once a second,
  // a lower priority): a run's tab is not (its focus is emulated while the run has it — tabManager.setupTab),
  // the tabs finished runs left are (2026-11-25, measured: 50 → 1 tick a second in those, 50 in a run's).
  '--disable-backgrounding-occluded-windows',
  // (2026-11-26, the owner: "the robots lag"): no tab of the robots' browser is put to a lower priority or slowed
  // to one timer a second when it is behind — one tab a site now, so few tabs. ADAL_BG_THROTTLE=1: as before.
  ...(process.env.ADAL_BG_THROTTLE === '1' ? [] : ['--disable-renderer-backgrounding', '--disable-background-timer-throttling']),
  // NOTE: do NOT add '--blink-settings=imagesEnabled=false': it is
  // browser-wide and blanks the Musaned reCAPTCHA images. Image policy is
  // per tab (`page.__adalAllowImages`, see tabManager.setupTab).
  '--disable-notifications',
  // IntensiveWakeUpThrottling: never slower than once a second (a site renews its sign-in by a timer).
  // SpareRendererForSitePerProcess: no extra empty page process kept waiting
  // (tens of MB on a 4 GB PC; runs reuse their tabs, so it is rarely used).
  '--disable-features=Translate,MediaRouter,OptimizationHints,CalculateNativeWinOcclusion,SpareRendererForSitePerProcess,AutofillServerCommunication,IntensiveWakeUpThrottling' + (DIET ? ',BackForwardCache' : ''),
  '--disable-popup-blocking',
  '--noerrdialogs',
  '--disable-infobars',
  // No crash reports gathered or sent.
  '--disable-breakpad',
]

/**
 * System mode on a PC that used Adal Browser: its sign-ins (Musaned, LMIS … cookies) come along once, so
 * nobody signs in again. Adal Browser's profile is copied (caches left out) to this browser's profile
 * when that has no newer sign-ins of its own; Adal Browser's own stays as it was (ADAL_ROBOT_BROWSER=adal
 * goes back to it). An older profile of the same name is kept beside it. Never while the browser runs.
 */
function cacheSize(dir) {
  let n = 0
  const walk = (d) => { let l = []; try { l = fs.readdirSync(d, { withFileTypes: true }) } catch { return } ; for (const e of l) { if (n > 1e9) return; const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else try { n += fs.statSync(f).size } catch {} } }
  for (const c of ['Cache', 'Code Cache']) walk(path.join(dir, 'Default', c))
  return n
}
export function carryOverSignIns({ from = path.join(path.dirname(PROFILE_DIR), 'adal-browser'), to = PROFILE_DIR, mode = robotBrowserMode(), now = Date.now() } = {}) {
  if (mode === 'adal' || path.resolve(from) === path.resolve(to) || process.env.ADAL_BROWSER_PROFILE) return false
  const cookies = (dir) => {
    let t = 0
    for (const f of [['Default', 'Network', 'Cookies'], ['Default', 'Cookies']]) { try { t = Math.max(t, fs.statSync(path.join(dir, ...f)).mtimeMs) } catch {} }
    return t
  }
  const theirs = cookies(from)
  if (!theirs || cookies(to) >= theirs) return false
  try {
    if (fs.existsSync(to)) fs.renameSync(to, `${to}.before-${new Date(now).toISOString().slice(0, 10)}-${now % 100000}`)
    // Its page cache comes too (a first page from an empty one takes 2–3 times as long), unless it is very big.
    const cacheToo = cacheSize(from) < 250e6
    const SKIP = /^(GPUCache|GrShaderCache|ShaderCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|Service Worker|CacheStorage|Crashpad|Safe Browsing|component_crx_cache|optimization_guide_model_store|BrowserMetrics|Singleton.*|lockfile|LOCK)$/i
    fs.cpSync(from, to, { recursive: true, filter: (src) => !SKIP.test(path.basename(src)) && (cacheToo || !/^(Cache|Code Cache)$/i.test(path.basename(src))) })
    console.log(`[browser] the sign-ins of Adal Browser carried over to ${path.basename(to)} (nobody signs in again)`)
    return true
  } catch (e) { console.warn('[browser] sign-ins not carried over:', e.message); return false }
}

async function connectTo(puppeteer, url) {
  const b = await puppeteer.connect({ browserURL: url, defaultViewport: null })
  b.on('disconnected', () => {
    // Why, in one line (2026-12-01, DESKTOP-1ACAO6S: a run at Musaned's tick lost its browser and nobody could tell why):
    // the PC's free memory, the runs with a tab, whether the browser still answers on its port (only the link lost).
    const free = Math.round(os.freemem() / 1048576)
    import('./tabManager.js').then(async T => {
      const runs = T.runsWithTabs?.() || []
      const answers = await fetch(`${url.replace(/\/+$/, '')}/json/version`, { signal: AbortSignal.timeout(3000) }).then(r => r.ok).catch(() => false)
      console.warn(`[browser] disconnected — ${answers ? 'the browser still answers on its port (only the link was lost)' : 'the browser is gone (closed, crashed or stopped)'}; ${free} MB free; ${runs.length ? `runs with a tab: ${runs.map(r => '#' + r).join(', ')}` : 'no run had a tab'}`)
    }).catch(() => console.log('[browser] disconnected'))
    if (_browser === b) _browser = null
  })
  // A site's pop-up from a run's tab (a slip, a contract) goes out of sight too.
  if (HIDDEN) b.on('targetcreated', async (t) => {
    if (t.type() !== 'page' || !t.opener()) return
    const from = await t.opener().page().catch(() => null)
    const page = await t.page().catch(() => null)
    if (from && page && await outOfSight(from)) await hide(page).catch(() => {})
  })
  return b
}

/** Nobody can see this tab's window. */
export async function outOfSight(page) {
  if (!HIDDEN) return true
  // Headless (Linux, services/noWindows.js): no window, nobody can see any tab. Its window
  // state is not to be read: "minimized" sticks only sometimes there, and a signed-in tab
  // was then taken for one in sight and a run opened a new one.
  if (noWindows()) return true
  try {
    const { windowId, bounds } = await (await windowOf(page)).cdp.send('Browser.getWindowForTarget')
    // Watched by a person (services/watchRobots.js): still the robots' window, its tabs reused as before.
    if (watchedWindow(windowId)) return true
    return bounds.windowState === 'minimized' || bounds.left < -10000
  } catch { return true }
}

function freeProfile() {
  import('./personClosed.js').then(C => C.closingByUs()).catch(() => {})   // (Adal Keep's own close, not the person's)
  try {
    if (process.platform === 'win32') {
      const find = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${PROFILE_DIR.replace(/'/g, "''")}') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', find], { timeout: 15000, windowsHide: true, stdio: 'ignore' })
    } else execFileSync('pkill', ['-f', '--', `--user-data-dir=${PROFILE_DIR}`], { timeout: 5000, stdio: 'ignore' })
  } catch {}   // nothing left behind: pkill says so with an error
  for (const f of ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile']) fs.rmSync(path.join(PROFILE_DIR, f), { force: true })
}

/**
 * The command line of the program that holds the control port (Windows), or
 * null when it cannot be told. A PC that once had no Adal Browser started the
 * PC's Chrome or Brave on this port, and that Chrome kept answering for good:
 * every run and every Transition went on in it.
 */
function portOwner() {
  if (process.platform !== 'win32') return Promise.resolve(null)
  const ps = `$c = Get-NetTCPConnection -LocalPort ${DEBUG_PORT} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { (Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)").CommandLine }`
  return new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 10000, windowsHide: true, encoding: 'utf8' },
    (err, out) => resolve(err ? null : (String(out || '').trim() || null))))
}
const lower = (p) => String(p || '').toLowerCase().replace(/\//g, '\\')
/** 'ours' (Adal Browser), 'old' (another browser Adal Keep started on its profile), 'foreign', or 'unknown'. */
export function whoseBrowser(cmd, own = OWN_BROWSER, dataDir = path.dirname(PROFILE_DIR)) {
  if (!cmd) return 'unknown'
  const c = lower(cmd)
  if (c.includes(lower(own)) || /(^|[\\"\s])adalbrowser\.exe/.test(c)) return 'ours'
  if (c.includes(lower(dataDir))) return 'old'
  return 'foreign'
}
// Checked once for each browser started (its address changes with every start), not
// for each connection: the check takes ~7 s on a weak PC.
const _checked = new Set()
const endpointOf = (b) => { try { return b.wsEndpoint() } catch { return '' } }
async function onlyOurs(b, { closeOld = false } = {}) {
  // The PC's own browser is the robots' browser (system mode): no look at who holds the port (7 s on Main).
  if (!ADAL_MODE) return b
  if (process.platform !== 'win32' || process.env.BRAVE_CDP_URL || process.env.ADAL_ROBOT_CDP || _checked.has(endpointOf(b))) return b
  const who = whoseBrowser(await portOwner())
  if (who === 'ours' || who === 'unknown') { _checked.add(endpointOf(b)); return b }
  if (who === 'old' && closeOld) {
    // Adal Keep's own agents' window, in the PC's Chrome or Brave: closed, and Adal Browser starts instead.
    console.warn('[browser] the control port is held by the PC\'s Chrome/Brave on Adal Keep\'s profile: it is closed, Adal Browser starts instead')
    await b.close().catch(() => b.disconnect().catch(() => {}))
    await new Promise(r => setTimeout(r, 1500))
    freeProfile()
    return null
  }
  b.disconnect().catch(() => {})
  if (who === 'old') return null
  const e = new Error('Another browser (not Adal Browser) holds Adal Keep\'s browser port 9222. Close that browser, then press the button again: Adal Keep starts Adal Browser itself.')
  e.foreignBrowser = true
  throw e
}

/** A Companion PC's robot browser (adal-companion's): a window on the screen, minimized, with its 5 site tabs (see below). */
async function companionWindow(puppeteer) {
  const { startCompanionBrowser } = await import('./robotsEverywhere.js')
  // (2026-12-02, DESKTOP-10RD4GN: adal-companion had started it headless — the 5 site tabs, no window.) Headless and no
  // run in it: closed (its profile and sign-ins kept) and started again as a window, once. Off: ADAL_ROBOT_WINDOW_VISIBLE=0.
  if (await isHeadless(_browser) && !companionRestarted && !(await import('./tabManager.js').then(T => T.runsWithTabs?.() || []).catch(() => [])).length) {
    companionRestarted = true
    console.log('[browser] the robot browser runs without a window — started again as a window on this PC\'s screen (its sign-ins kept)')
    const old = _browser
    _browser = null
    await old.close().catch(() => old.disconnect().catch(() => {}))
    await new Promise(r => setTimeout(r, 4000))   // its profile let go (asking its address now would start it again too early)
    await startCompanionBrowser()
    _browser = await connectTo(puppeteer, process.env.ADAL_ROBOT_CDP)
  }
  // Open on the screen, one window (its extra windows' tabs moved into it), once a start of Adal Robots.
  if (!companionTucked && !(await isHeadless(_browser))) {
    companionTucked = true
    await bringOnScreen(_browser).catch(() => 0)
    await oneWindowOnly(_browser).catch(() => 0)
    console.log('[browser] the window is open on this PC\'s screen (one window, the 5 site tabs)')
  }
}

/**
 * Get the shared browser. Connects to the Adal Keep browser when it is
 * already open (the launcher may have opened it); otherwise starts it, with
 * the Adal Keep page as its first tab. Runs then open tabs in that window —
 * never a new window. The browser is not closed when the server stops.
 */
export async function getBrowser(fresh = false) {
  if (!robotsInApp()) throw Object.assign(new Error('The robots work in Adal Robots now: Adal Keep does not open the robot browser (ADAL_ROBOTS_IN_APP=1 to use it here).'), { status: 409, robotsElsewhere: true })
  if (alive(_browser)) return _browser
  if (_connecting) { await _connecting; if (alive(_browser)) return _browser }

  const puppeteer = (await import('puppeteer-core')).default
  const cdpUrl = process.env.BRAVE_CDP_URL || process.env.ADAL_ROBOT_CDP || `http://localhost:${DEBUG_PORT}`
  let open = null
  try { open = await connectTo(puppeteer, cdpUrl) } catch { /* not open yet — start it */ }
  // Another look connected meanwhile: one connection only.
  if (open && alive(_browser)) { open.disconnect().catch(() => {}); return _browser }
  if (open) {
    // Only Adal Browser: the PC's Chrome or Brave on this port is never used.
    _browser = await onlyOurs(open, { closeOld: true })
    if (_browser) {
      watchGone(_browser, cdpUrl)
      // An open window found at the start: its tabs take the window's size (an earlier program's override gone).
      if (robotWindow()) freeViewports(_browser).catch(() => {})
      console.log('[browser] connected to the open browser at', cdpUrl)
      // Started by an older Adal Robots out of sight (-32000,-32000): its windows come onto the screen, minimized — no
      // restart, no tab lost (2026-12-02, DESKTOP-1ACAO6S: the robots took the browser from before the update and no
      // window showed). Its next fresh start has the visible flags (BROWSER_ARGS).
      if (robotWindow() && process.env.ADAL_ROBOT_CDP) await companionWindow(puppeteer).catch(e => console.warn('[browser] robot window:', e.message))
      else if (robotWindow()) bringOnScreen(_browser).catch(e => console.warn('[browser] onto the screen:', e.message))   // (not waited for: the runs go on)
      return _browser
    }
  }

  // Closed by the person (personClosed.js): nothing starts it again until a person opens Adal Keep. Off: ADAL_CLOSED_REST=0.
  if ((await import('./personClosed.js')).closedByPerson()) throw (await import('./personClosed.js')).closedError()
  // A Companion (robotsEverywhere.js): the Companion's own robot browser — the one the main PC drives — started by the
  // Companion program; never a second browser of its own (one tab a site a PC, the same sign-ins whoever drives).
  if (process.env.ADAL_ROBOT_CDP) {
    const { startCompanionBrowser } = await import('./robotsEverywhere.js')
    await startCompanionBrowser()
    _browser = await connectTo(puppeteer, process.env.ADAL_ROBOT_CDP)
    console.log('[browser] connected to the Companion\'s robot browser at', process.env.ADAL_ROBOT_CDP)
    if (robotWindow()) await companionWindow(puppeteer).catch(e => console.warn('[browser] robot window:', e.message))
    return _browser
  }
  // (Tests: only their own browser, never one started here.)
  if (process.env.ADAL_NO_BROWSER_START === '1') throw new Error('No browser (not started in tests)')
  const exec = findBrowserExecutable()
  if (!exec) {
    throw new Error(ADAL_MODE
      ? 'Adal Browser is not on this PC yet: it is getting ready, try again in a minute.'
      : 'No browser for the robots on this PC: install Brave, Chrome or Edge (Windows has Edge), then press the button again.')
  }

  carryOverSignIns()
  fs.mkdirSync(PROFILE_DIR, { recursive: true })
  freshStart()
  // No page of its own: with Brave already open on this profile (without the
  // control port) a start only adds a tab to that window — it used to be an
  // Adal Keep tab every time a run or watcher looked for the browser.
  const child = spawn(exec, BROWSER_ARGS, { detached: true, stdio: 'ignore', windowsHide: true })
  child.unref()
  child.on('exit', (code, signal) => console.warn(`[browser] its program ended (code ${code ?? '-'}${signal ? `, ${signal}` : ''}; ${Math.round(os.freemem() / 1048576)} MB free)`))
  console.log('[browser] started', exec, 'profile', PROFILE_DIR)

  const deadline = Date.now() + 30000
  let lastErr = null
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 500))
    try {
      _browser = await connectTo(puppeteer, cdpUrl)
      watchGone(_browser, cdpUrl)
      // Just started: Brave restores its last tabs and replaces its first
      // blank one — a run's tab opened in that moment is closed under it.
      await new Promise(r => setTimeout(r, 3000))
      // The day's sign-ins back (sessionKeeper): no new sign-in, no captcha after a restart.
      await (await import('./sessionKeeper.js')).restoreSessionCookies(_browser).catch(e => console.warn('[browser] sign-ins not restored:', e.message))
      await tuckAway().catch(() => {})
      return _browser
    } catch (e) { lastErr = e }
  }
  // Left running on this profile without its control port: it answers nothing,
  // so it is closed and started again instead of stopping every run.
  if (!fresh) {
    // Never while a run works in it (2026-12-01, a 2-core PC: a slow answer read as "no control port" closed the
    // browser under a run at Musaned's tick): the run's browser is kept; this look fails instead. Off: ADAL_KEEP_BUSY_BROWSER=0.
    const runs = await import('./tabManager.js').then(T => T.runsWithTabs?.() || []).catch(() => [])
    if (runs.length && process.env.ADAL_KEEP_BUSY_BROWSER !== '0') {
      console.warn(`[browser] it did not answer in 30 s, but runs work in it (${runs.map(r => '#' + r).join(', ')}) — not closed; asked again later`)
      throw new Error('The robot browser is slow to answer right now (a run works in it) — try again in a moment.')
    }
    console.warn('[browser] open without its control port — starting it again')
    freeProfile()
    return getBrowser(true)
  }
  throw new Error('The browser is open without Adal Keep\'s control (it was opened by hand). Close every browser window, then press the button again — Adal Keep opens it itself.')
}

/**
 * The robot window went away and Adal Keep did not close it (its port does not answer any more): the person closed it —
 * it rests for good (personClosed.js). This PC's own robot window only; a Companion's is watched by adal-companion.
 */
function watchGone(b, cdpUrl) {
  if (!b || b.__adalWatched || !robotWindow() || process.env.ADAL_ROBOT_CDP) return
  b.__adalWatched = true
  b.on?.('disconnected', () => setTimeout(async () => {
    try {
      if (b.__adalLetGo) return
      const C = await import('./personClosed.js')
      if (C.closedByUsLately()) return
      try { if ((await fetch(`${cdpUrl}/json/version`, { signal: AbortSignal.timeout(2000) })).ok) return } catch {}
      C.markClosed('the robot window was closed')
    } catch {}
  }, 1500).unref?.())
}

/**
 * The Adal Keep browser when it is open — never starts it. For watchers
 * that only act on tabs a person or a run already opened.
 */
export async function openBrowserIfAny() {
  if (!robotsInApp()) return null   // no connection to the robot browser (Adal Robots has it)
  if (alive(_browser)) return _browser
  // Many looks at once (live view, watchers, a run) share one connection.
  if (!_connecting) _connecting = (async () => {
    try {
      const puppeteer = (await import('puppeteer-core')).default
      const b = await connectTo(puppeteer, process.env.BRAVE_CDP_URL || process.env.ADAL_ROBOT_CDP || `http://localhost:${DEBUG_PORT}`)
      if (alive(_browser)) { b.disconnect().catch(() => {}); return _browser }
      _browser = await onlyOurs(b).catch(() => null)
      if (_browser) watchGone(_browser, process.env.BRAVE_CDP_URL || process.env.ADAL_ROBOT_CDP || `http://localhost:${DEBUG_PORT}`)
      return _browser
    } catch { return null }
  })().finally(() => { _connecting = null })
  return _connecting
}

async function windowOf(page) {
  const cdp = page.__adalCdp || await page.target().createCDPSession()
  const { windowId } = await cdp.send('Browser.getWindowForTarget')
  return { cdp, windowId }
}
const place = async ({ cdp, windowId }, bounds) => {
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
  await cdp.send('Browser.setWindowBounds', { windowId, bounds })
}

/**
 * A run's window out of sight. Linux desktops do not let a program place its
 * windows (Wayland): there it is minimized, and it keeps working the same.
 * Only ever a window of Adal Keep's own: moving a person's window resizes it.
 */
async function hide(page) {
  if (noWindows()) return   // headless on Linux: there is no window to hide
  if (robotWindow()) return   // the robot window is a normal window on the screen (ADAL_ROBOT_WINDOW_VISIBLE)
  if (watchingNow()) return   // a person watches the robots' window (services/watchRobots.js)
  const w = await windowOf(page)
  if (process.platform !== 'linux') return place(w, OFF)
  // A new window ignores this until the desktop has finished showing it.
  for (let i = 0; i < 8; i++) {
    await w.cdp.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'minimized' } })
    await new Promise(r => setTimeout(r, 500))
    const { bounds } = await w.cdp.send('Browser.getWindowBounds', { windowId: w.windowId })
    if (bounds.windowState === 'minimized' && i >= 2) return
  }
}

const ANCHOR = 'adal-agents-window'
const named = (page) => page.url() === 'about:blank' && page.evaluate((n) => window.name === n, ANCHOR).catch(() => false)

async function makeAnchor(page) {
  await page.goto('about:blank').catch(() => {})
  await page.evaluate((n) => { window.name = n }, ANCHOR)
  await hide(page)
  return page
}

/** The first window of a browser just started, while it is still empty: the agents' window. */
// The robot window on the screen (the owner, 2026-12-01/02: "every running robot should be in another available to see
// browser" … "just open window … 1 window with 5 tabs in it"): one real, normal window, open from the start behind Adal
// Keep, never a second one; it comes to the front only for "Open window" or a person's step (raiseForPerson).
// Off: ADAL_ROBOT_WINDOW_VISIBLE=0 (out of sight, as before).
export const ON_SCREEN = { left: 40, top: 20, width: 1366, height: 860 }
/**
 * The robot window fits the PC's screen (the owner, 2026-12-03: "make the musaned able to scroll to the bottom" — on
 * Yusra's PC the window was 1366×860 at 40,20, taller than her screen, and every tab's page was pinned at 1366×900:
 * the bottom of Musaned's page was under the taskbar and could not be scrolled to): the window is maximized (the
 * screen's work area, the taskbar left out), placed first at a size that fits any screen; the tabs' pages take the
 * window's own size (no device-metrics override — tabManager.setupTab). Off: ADAL_FIT_SCREEN=0 (as before).
 */
export const fitScreenOn = () => robotWindow() && process.env.ADAL_FIT_SCREEN !== '0'

/**
 * A page takes its window's own size again: any device-metrics override on it is taken away — also one another
 * connection set and still holds (2026-12-03, Yusra's PC: the Musaned tab at 1920×878 in her 1280×672 window, the
 * pre-check's CONTINUE below her screen; a plain clear from another connection leaves the other's in place, a zero
 * override then a clear takes it away). A session of its own, let go after. Off: ADAL_FREE_VIEWPORT=0. Never throws.
 */
export const freeViewportOn = () => process.env.ADAL_FREE_VIEWPORT !== '0'
export async function freeViewport(page) {
  if (!freeViewportOn() || !page) return
  let c = null
  try {
    c = await page.createCDPSession()
    await c.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 0, mobile: false })
    await c.send('Emulation.clearDeviceMetricsOverride')
  } catch {} finally { c?.detach().catch(() => {}) }
}
/** Every tab of a visible robot window (this PC's, or a Companion's driven from here): its window's own size. */
export async function freeViewports(browser) {
  if (!freeViewportOn() || !browser) return 0
  let n = 0
  try { for (const p of await browser.pages()) { await Promise.race([freeViewport(p), new Promise(r => setTimeout(r, 3000))]); n++ } } catch {}
  return n
}
/** The page is in a window a person sees: this PC's robot window, or a Companion's robot browser driven from here. */
export async function visiblePage(page) {
  if (fitScreenOn()) return true
  try { return !!(await import('./remoteBrowsers.js')).deviceOf(page?.browser?.()) } catch { return false }
}
export const onScreen = () => fitScreenOn() ? { left: 40, top: 20, width: 1024, height: 640 } : ON_SCREEN
/** That window maximized — the screen's work area (fitScreenOn). */
export async function fitWindow(cdp, windowId) {
  if (!fitScreenOn()) return false
  try { await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } }); return true } catch { return false }
}
let companionRestarted = false, companionTucked = false
/** A browser with no window at all (started --headless). */
export const isHeadless = async (b) => /headless/i.test(await b.version().catch(() => '')) || /HeadlessChrome/.test(await b.userAgent().catch(() => ''))
/** The browser's windows: [{ windowId, targets: [{ id, url, page? }] }], the one with most tabs first. */
async function windowsOf(browser) {
  const cdp = await browser.target().createCDPSession()
  const by = new Map()
  try {
    for (const t of browser.targets().filter(t => t.type() === 'page')) {
      const r = await Promise.race([cdp.send('Browser.getWindowForTarget', { targetId: t._targetId }), new Promise(res => setTimeout(() => res(null), 3000))]).catch(() => null)
      if (!r) continue
      if (!by.has(r.windowId)) by.set(r.windowId, { windowId: r.windowId, targets: [] })
      by.get(r.windowId).targets.push({ id: t._targetId, url: t.url(), target: t })
    }
  } finally { cdp.detach().catch(() => {}) }
  return [...by.values()].sort((a, b) => b.targets.length - a.targets.length)
}
/**
 * One window (the owner, 2026-12-02: "make sure you haven't created 5 windows, I only need 1 window"): a second
 * window's tabs are opened again in the one window and it is closed — never one a run works in (that one closes when
 * its run ends). → how many windows were closed. Off: ADAL_ONE_WINDOW=0.
 */
export async function oneWindowOnly(browser, { log = (m) => console.log(m) } = {}) {
  if (!oneWindowOn()) return 0
  const wins = await windowsOf(browser)
  if (wins.length < 2) return 0
  const { isRunTab } = await import('./tabManager.js')
  const pages = await browser.pages().catch(() => [])
  const pageOf = (id) => pages.find(p => { try { return p.target()._targetId === id } catch { return false } })
  let closed = 0
  const again = []
  for (const w of wins.slice(1)) {
    const ps = w.targets.map(t => pageOf(t.id))
    if (ps.some(p => p && (isRunTab(p) || p.__adalRunId !== undefined || p.__adalBorrowed || p.__adalPerson))) continue
    for (const t of w.targets) if (/^https?:/.test(t.url)) again.push(t.url)
    for (const t of w.targets) { const p = pageOf(t.id); if (p) await p.close().catch(() => {}); else await t.target.page().then(x => x?.close()).catch(() => {}) }
    closed++
  }
  // (With the others closed, a new tab opens in the one window left.)
  const have = new Set((await browser.pages().catch(() => [])).map(p => { try { return p.url() } catch { return '' } }))
  for (const u of again) {
    if (have.has(u)) continue
    const p = await browser.newPage().catch(() => null)
    if (p) { await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {}); have.add(u) }
  }
  if (closed) log(`[browser] ${closed} extra window${closed === 1 ? '' : 's'} closed — their tabs are in the one window now`)
  return closed
}

/** Every window of the browser to the taskbar (minimized). → how many. */
export async function minimizeAll(browser) {
  const cdp = await browser.target().createCDPSession()
  let n = 0
  try {
    const seen = new Set()
    for (const t of browser.targets().filter(t => t.type() === 'page')) {
      const r = await Promise.race([cdp.send('Browser.getWindowForTarget', { targetId: t._targetId }), new Promise(res => setTimeout(() => res(null), 3000))]).catch(() => null)
      if (!r || seen.has(r.windowId)) continue
      seen.add(r.windowId)
      if (r.bounds?.windowState === 'minimized') continue
      if (offScreen(r.bounds)) await cdp.send('Browser.setWindowBounds', { windowId: r.windowId, bounds: onScreen() }).catch(() => {})
      await cdp.send('Browser.setWindowBounds', { windowId: r.windowId, bounds: { windowState: 'minimized' } }).catch(() => {})
      n++
    }
  } finally { cdp.detach().catch(() => {}) }
  return n
}
/** Out of sight: a window placed far off the screen (Pure). */
export const offScreen = (b) => !!b && b.windowState !== 'minimized' && (Number(b.left) < -10000 || Number(b.top) < -10000)
/**
 * Every window of the robot browser that is off the screen → on it, open (normal; never brought to the front here).
 * → how many were moved. Off: ADAL_ROBOT_WINDOW_VISIBLE=0 (robotWindow() false: never called).
 */
export async function bringOnScreen(browser, { log = (m) => console.log(m) } = {}) {
  const cdp = await browser.target().createCDPSession()
  let moved = 0
  try {
    const seen = new Set()
    for (const t of browser.targets().filter(t => t.type() === 'page')) {
      const r = await Promise.race([cdp.send('Browser.getWindowForTarget', { targetId: t._targetId }), new Promise(res => setTimeout(() => res(null), 3000))]).catch(() => null)
      if (!r || seen.has(r.windowId)) continue
      seen.add(r.windowId)
      if (!offScreen(r.bounds)) {
        // On the screen already: made to fit it (a window bigger than the screen hides the page's bottom).
        if (r.bounds?.windowState === 'normal') await fitWindow(cdp, r.windowId)
        continue
      }
      await cdp.send('Browser.setWindowBounds', { windowId: r.windowId, bounds: { windowState: 'normal' } }).catch(() => {})
      await cdp.send('Browser.setWindowBounds', { windowId: r.windowId, bounds: onScreen() })
      await fitWindow(cdp, r.windowId)
      moved++
    }
  } finally { cdp.detach().catch(() => {}) }
  if (moved) log(`[browser] the window is open on this PC's screen — ${moved} window${moved === 1 ? '' : 's'} brought from out of sight`)
  return moved
}
async function tuckAway() {
  if (!HIDDEN && robotWindow()) {
    // One real window, open (the owner, 2026-12-02: "just open window … 1 window with 5 tabs in it"): left as the browser
    // opened it — behind Adal Keep, never brought to the front here; its first blank tab becomes the first site tab.
    const browser = await openBrowserIfAny()
    if (browser) { await bringOnScreen(browser).catch(() => {}); await oneWindowOnly(browser).catch(() => {}) }
    console.log('[browser] the window is open on this PC\'s screen (one window, the 5 site tabs)')
    return
  }
  if (!HIDDEN) return
  const browser = await openBrowserIfAny()
  const page = (await browser?.pages().catch(() => []))?.[0]
  if (page && /^(about:blank|chrome:\/\/newtab|brave:\/\/newtab)/.test(page.url())) await makeAnchor(page)
}

/**
 * The one window the agents work in: a blank tab out of sight that every run
 * tab is opened from. It survives a server restart, and comes back if closed.
 */
async function agentsWindow(browser) {
  const pages = await browser.pages()
  for (const page of pages) if (await named(page)) return page
  // One window: the browser has a window already (its first tabs brought back) — the anchor is a tab in it.
  if (oneWindowOn() && !ADAL_MODE && pages.length) { const t = await backgroundTab(browser).catch(() => null); if (t) return makeAnchor(t) }
  return makeAnchor(await newWindow(browser, robotWindow() ? onScreen() : OFF, true))
}

async function newWindow(browser, bounds, background) {
  const cdp = await browser.target().createCDPSession()
  try {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true, background, ...bounds })
    const target = await browser.waitForTarget(t => t._targetId === targetId, { timeout: 15000 })
    return await target.page()
  } finally { cdp.detach().catch(() => {}) }
}

/**
 * A run's new tab, in the agents' window: no new window ever shows. A plain new
 * tab would go to the last used window, a person's.
 */
/**
 * A new tab only once its main frame is there (2026-12-02, a run in DESKTOP-10RD4GN's browser driven over the office
 * network: "Requesting main frame too early!" at its first step — the tab made, its frame tree not come yet). Up to
 * 10 s. Off: ADAL_FRAME_READY=0.
 */
export async function frameReady(page, { ms = 10000 } = {}) {
  if (!page || process.env.ADAL_FRAME_READY === '0') return page
  const until = Date.now() + ms
  for (;;) {
    try { page.mainFrame(); return page } catch (e) {
      if (!/too early/i.test(String(e?.message)) || Date.now() > until) return page
      await new Promise(r => setTimeout(r, 100))
    }
  }
}
/**
 * A run's tab whose frame comes and goes (2026-12-02, Musaned on Adal Nuzla in DESKTOP-10RD4GN's browser: "Requesting
 * main frame too early!" mid-run — a navigation or a tab swap in the one window, the frame tree not back yet): its
 * calls that touch the frame wait for it and try that one call once more; url() answers the tab's own address
 * meanwhile. Nothing else is tried again; the run is not. Off: ADAL_FRAME_SAFE=0.
 */
const FRAME_CALLS = ['goto', 'evaluate', 'evaluateHandle', '$', '$$', '$eval', '$$eval', 'waitForSelector', 'waitForFunction', 'waitForNavigation', 'click', 'type', 'focus', 'hover', 'select', 'title', 'content', 'reload', 'setContent', 'addScriptTag', 'addStyleTag']
export function frameSafe(page) {
  if (!page || page.__adalFrameSafe || process.env.ADAL_FRAME_SAFE === '0') return page
  page.__adalFrameSafe = true
  const early = (e) => /main frame too early/i.test(String(e?.message))
  const url = page.url.bind(page)
  page.url = () => { try { return url() } catch (e) { if (!early(e)) throw e; try { return page.target().url() } catch { return 'about:blank' } } }
  for (const k of FRAME_CALLS) {
    const f = page[k]
    if (typeof f !== 'function') continue
    page[k] = async function (...a) {
      try { return await f.apply(page, a) } catch (e) {
        if (!early(e)) throw e
        console.warn(`[browser] ${k}: the tab's frame was not there yet — waited for it, once more`)
        await frameReady(page)
        return f.apply(page, a)
      }
    }
  }
  return page
}
export async function newRunTab(browser, space = null, opts = {}) { return frameSafe(await frameReady(await newRunTabNow(browser, space, opts))) }
async function newRunTabNow(browser, space = null, { quiet = false } = {}) {
  // An account's own space: a tab there (its window), signed in as that account.
  // (Out of sight too: a space's first tab is a window of its own, and a run is never seen working.)
  if (space && space !== browser.defaultBrowserContext?.()) {
    const page = await backgroundTab(browser, space.id).catch(() => space.newPage())
    if (HIDDEN || quiet) await hide(page).catch(() => {})
    if (quiet) keepBehind(page)
    return page
  }
  if (!browser.target) return browser.newPage()
  // System mode (as before Adal Browser): a plain new tab — headless on Linux; on a PC with windows
  // its own window out of sight (a plain tab would go to whichever window was used last, maybe a person's).
  if (!ADAL_MODE) {
    if (noWindows() || !HIDDEN) return quiet ? keepBehind(await browser.newPage()) : browser.newPage()
    // One window (the owner, 2026-11-27: "one window, many tabs"): every run tab and the standing site tabs are tabs of
    // the robots' one window, opened from its blank anchor tab like Adal Browser's agents' window; only the first one
    // is placed out of sight. Off: ADAL_ONE_WINDOW=0 (a window out of sight for each tab, as before).
    if (oneWindowOn()) {
      const made = _opening.then(() => tabInAgentsWindow(browser))
      _opening = made.catch(() => {})
      return keepBehind(await made)
    }
    const page = await newWindow(browser, OFF, true)
    await hide(page).catch(() => {})
    return keepBehind(page)
  }
  // Work for another PC (services/sharePower.js): in the agents' window out of
  // sight on that PC, and it never comes to the front there.
  if (quiet) {
    const made = _opening.then(() => tabInAgentsWindow(browser))
    _opening = made.catch(() => {})
    return keepBehind(await made)
  }
  // On the person's screen: the run's tab opens behind, the person stays on the tab they are on.
  if (!HIDDEN) return backgroundTab(browser).catch(() => browser.newPage())
  // One at a time: the new tab is told apart by being the only new one.
  const made = _opening.then(() => tabInAgentsWindow(browser))
  _opening = made.catch(() => {})
  return made
}
let _opening = Promise.resolve()
export const oneWindowOn = (env = process.env) => env.ADAL_ONE_WINDOW !== '0'

/** A tab working for another PC never jumps in front of the person at this one. */
function keepBehind(page) {
  if (page && !page.__adalBehind) {
    page.__adalBehind = true
    page.bringToFront = async () => {}
  }
  return page
}

/** A new tab that opens behind the one the person is on (it is not brought forward). */
async function backgroundTab(browser, browserContextId = undefined) {
  const cdp = await browser.target().createCDPSession()
  try {
    // (browserContextId: an account's own space — its window, behind the person's.)
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', background: true, ...(browserContextId ? { browserContextId } : {}) })
    const target = await browser.waitForTarget(t => t._targetId === targetId, { timeout: 15000 })
    return await target.page()
  } finally { cdp.detach().catch(() => {}) }
}

async function tabInAgentsWindow(browser) {
  const anchor = await agentsWindow(browser)
  const before = new Set(browser.targets())
  const cdp = await anchor.target().createCDPSession()
  try {
    await cdp.send('Runtime.evaluate', { expression: "window.open('about:blank', '_blank', 'noopener'); 0", userGesture: true })
    const target = await browser.waitForTarget(t => t.type() === 'page' && !before.has(t), { timeout: 10000 })
    return await target.page()
  } finally { cdp.detach().catch(() => {}) }
}

/** With Adal Keep: the browser is up, out of sight, for the runs and the background checks. */
export function startBrowserQuietly() {
  if (!robotsInApp()) return
  if (HIDDEN) setTimeout(() => getBrowser().then(hideRunWindows).catch(e => console.warn('[browser] not started:', e.message)), 5000).unref?.()
}

/** Run tabs left in a window on the screen go out of sight, unless a person's Adal Keep is in it. */
async function hideRunWindows(browser) {
  const windows = new Map()
  for (const page of await browser.pages()) {
    const name = await page.evaluate(() => window.name).catch(() => '')
    const { windowId } = await windowOf(page).catch(() => ({}))
    if (!windowId) continue
    const w = windows.get(windowId) || { page, run: false, person: false }
    w.run ||= /^adal-run-/.test(name || '')
    w.person ||= /^https?:\/\/(localhost|127\.0\.0\.1)/.test(page.url())
    windows.set(windowId, w)
  }
  for (const w of windows.values()) if (w.run && !w.person && !(await outOfSight(w.page))) await hide(w.page).catch(() => {})
}

// ── Each portal account in a browser space of its own (asked on 2026-11-15) ──
// A portal keeps its sign-in in the browser's cookies, which every tab of one
// space shares: two Musaned accounts could not be signed in together ("nuzla
// is signed in: log out to sign in as zadulmead"). The site's main account
// stays in the browser's own space (the person's tabs, saved passwords); every
// other account gets a space of its own — its own window, its own sign-in.
// Spaces stay while Adal Browser is open (also over a restart of Adal Keep);
// a restarted Adal Browser asks those accounts to sign in once again.
const SPACES = process.env.ADAL_SPACES_FILE || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'browser-spaces.json')
const readSpaces = () => { try { return JSON.parse(fs.readFileSync(SPACES, 'utf8')) } catch { return {} } }
const _making = new Map()
/** The browser space of one portal account ("musaned:7"): found again by its id, else made. */
export function accountSpace(browser, key) {
  if (!_making.has(key)) {
    _making.set(key, (async () => {
      const id = readSpaces()[key]
      const have = id && browser.browserContexts().find(c => c.id === id)
      if (have) return have
      const made = await browser.createBrowserContext()
      const all = readSpaces(); all[key] = made.id
      try { fs.mkdirSync(path.dirname(SPACES), { recursive: true }); fs.writeFileSync(SPACES, JSON.stringify(all, null, 1)) } catch {}
      console.log(`[browser] ${key} has a browser space of its own`)
      return made
    })().finally(() => setTimeout(() => _making.delete(key), 0)))
  }
  return _making.get(key)
}
/** Which account's space a tab is in ("musaned:7"), or '' for the browser's own. */
export function spaceOf(page) {
  try {
    const id = page.browserContext()?.id, spaces = Object.entries(readSpaces())
    // (A connection made before that space was counts its tabs as the main account's: the tab itself knows. Its
    // signed-in tab was closed as a spare copy. And a space without a name just now is never the main account's.)
    const own = page.target?.()?._getTargetInfo?.()?.browserContextId
    return spaces.find(([, v]) => v === id || (own && v === own))?.[0] || (id ? '?' : '')
  } catch { return '' }
}

/** The browser for a person's own use: its own window, apart from the agents', with the saved passwords. */
export async function openForPerson(space = null) {
  const browser = await getBrowser()
  // An account with a space of its own: a window of that space.
  if (space && space !== browser.defaultBrowserContext()) { const p = await space.newPage(); await p.bringToFront().catch(() => {}); return p }
  if (!HIDDEN) return browser.newPage()
  const page = await newWindow(browser, {}, false)
  if (process.platform !== 'linux') {
    const w = await windowOf(page)
    await w.cdp.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'maximized' } }).catch(() => {})
  }
  await page.bringToFront()
  return page
}

/** A window a person is done with goes out of sight; its tab keeps working. */
export async function sendAway(page) {
  if (HIDDEN) await hide(page)
}

/**
 * Close everything cleanly. Call on process shutdown.
 */
export async function closeBrowser() {
  // Let go of the browser without closing it: the person's tabs stay open.
  if (_browser) {
    _browser.__adalLetGo = true
    try { await _browser.disconnect() } catch {}
    _browser = null
    console.log('[browser] released')
  }
}

/**
 * Adal Browser is quit (not just let go): nothing needs it, and an idle one with only blank tabs burned a weak
 * PC's processor for an hour (2026-11-22). Its sign-ins stay in its profile on disk; the next run starts it again.
 */
export async function quitBrowser() {
  const b = _browser || await openBrowserIfAny().catch(() => null)
  if (!b) return false
  _browser = null
  ;(await import('./personClosed.js')).closingByUs()   // (Adal Keep's own close, not the person's)
  try { await b.close() } catch { try { await b.disconnect() } catch {} }
  console.log('[browser] idle with nothing to keep — quit')
  return true
}

export const _browserArgs = BROWSER_ARGS
