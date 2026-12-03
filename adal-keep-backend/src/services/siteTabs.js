/**
 * siteTabs.js — five standing tabs (the owner, 2026-11-27): when Adal Robots starts, its browser opens one tab each
 * for Musaned, Wafid, Enjaz, Tasheer and LMIS, when none is open there, out of sight ("Watch robots" shows them).
 * A person signs in once a site; the robot never types a password or a code and never ticks a captcha. The tab then
 * stands by, kept signed in by the session keeper (sessionKeeper.js), and a task for that site takes it at once
 * (tabManager.findFreeTab: the site's free tab, never a second one). A site that signed out stays as it is,
 * "sign in needed" on the Robots page: nothing is tried again by itself (no reload, no sign-in). Insurance: on demand,
 * as before. Looked at once at the start and every 2 minutes (only a missing tab is opened, never one loaded again).
 * Off: ADAL_SITE_TABS=0. Never throws.
 */
import { SITES, WAFID_STANDBY } from './sessionKeeper.js'

export const siteTabsOn = (env = process.env) => env.ADAL_SITE_TABS !== '0'
const EVERY_MS = 2 * 60e3

const site = (key) => SITES.find(s => s.key === key)
/** The five, in the Robots page's order. signedIn(url): true / false; Wafid has no sign-in. */
export const STANDING = [
  { key: 'musaned', name: 'Musaned', start: site('musaned').start, host: /(^|\.)(musaned\.com\.sa|wahid\.sa)$/i, out: site('musaned').out },
  { key: 'wafid', name: 'Wafid', start: WAFID_STANDBY, host: /(^|\.)wafid\.com$/i, out: null },
  { key: 'mofa', name: 'Enjaz', start: site('mofa').start, host: site('mofa').host, out: site('mofa').out },
  { key: 'tasheer', name: 'Tasheer', start: site('tasheer').start, host: site('tasheer').host, out: site('tasheer').out },
  { key: 'lmis', name: 'LMIS', start: site('lmis').start, host: site('lmis').host, out: site('lmis').out },
]
const hostOf = (u) => { try { return new URL(u).hostname } catch { return '' } }
const onSite = (s, url) => s.host.test(hostOf(url))
export function signedInOn(s, url) {
  if (!onSite(s, url)) return false
  if (!s.out) return true
  try { const u = new URL(url); return !s.out.test(u.pathname + ' ' + u.hostname) } catch { return false }
}

/** What a site's tab is now. Pure. tab: { url, working } | null → 'no-tab' | 'working' | 'standby' | 'sign-in-needed'. */
export function tabState(s, tab) {
  if (!tab) return 'no-tab'
  if (tab.working) return 'working'
  return signedInOn(s, tab.url) ? 'standby' : 'sign-in-needed'
}

const pagesNow = async (browser) => {
  try {
    const { pagesOf } = await import('./tabManager.js')
    const { spaceOf } = await import('./browser.js')
    return (await pagesOf(browser, 1500)).filter(p => !p.isClosed?.() && !spaceOf(p))   // the main account's space
  } catch { return [] }
}

// site key → the target id of the standing tab opened here, for each browser (this PC's, a Companion's: never mixed)
// (Keyed by the browser itself — its address — not by one connection to it: two connections are one browser.)
const standingOf = new Map()
export const browserKey = (b) => { try { return (process.env.ADAL_SITE_TAB_BROWSER_KEY !== '0' && b.wsEndpoint?.()) || b } catch { return b } }
const standingIn = (b) => { const k = browserKey(b); let m = standingOf.get(k); if (!m) standingOf.set(k, m = new Map()); return m }

/**
 * One tab a site: a site's extra tabs close — the signed-in one stays (else the oldest). Never a run's, a borrowed or
 * shown one, one a person touched in 10 minutes, one with something typed, the one window's anchor. → how many closed.
 */
export async function oneTabPerSite(browser, { log = (m) => console.log('[site-tabs] ' + m), now = Date.now() } = {}) {
  if (process.env.ADAL_SITE_TAB_ADOPT === '0') return 0
  let closed = 0
  try {
    const { isRunTab } = await import('./tabManager.js')
    const pages = await pagesNow(browser)
    for (const s of STANDING) {
      const mine = pages.filter(p => { try { return onSite(s, p.url()) } catch { return false } })
      if (mine.length < 2) continue
      const look = await Promise.all(mine.map(p => Promise.race([p.evaluate(() => ({
        name: window.name, touched: Number(sessionStorage.getItem('adal-touched')) || 0,
        typed: [...document.querySelectorAll('input, textarea')].some(e => !['hidden', 'password', 'checkbox', 'radio', 'file', 'submit', 'button'].includes(e.type) && e.value && e.value !== e.defaultValue),
      })).catch(() => null), new Promise(r => setTimeout(() => r(null), 3000))])))
      // The site's one tab kept: never a run's own (it goes when its run ends; the browser's tab order changes under
      // load — 2026-12-03, the release test: the run's tab came first, and the standing tab was closed with the spare).
      // Off: ADAL_RUN_TAB_GUARD=0 (as before).
      const runs = (i) => runTabGuardOn() && /^adal-run-\d+$/.test(look[i]?.name || '')
      const free = mine.filter((p, i) => !runs(i))
      const keep = (runTabGuardOn() && free.length ? free : mine).find(p => signedInOn(s, p.url())) || (runTabGuardOn() && free.length ? free[0] : mine[0])
      let here = 0
      for (const [i, p] of mine.entries()) {
        const l = look[i]
        if (p === keep || !l || l.typed || l.name === 'adal-agents-window' || isRunTab(p) || p.__adalBorrowed || p.__adalPerson || p.__adalShown || now - l.touched < 10 * 60e3) continue
        if (/^adal-run-\d+$/.test(l.name || '') && (p.__adalRunId !== undefined || runTabGuardOn())) continue   // (a run's, whoever runs it)
        p.__adalClosedBy = 'one tab a site (a second one of ' + s.name + ')'
        await p.close().catch(() => {})
        here++
      }
      closed += here
      if (here) log(`${s.name}: ${here} extra tab(s) closed — one tab a site`)
    }
  } catch {}
  return closed
}

/** A blank tab nobody uses (the browser's first one, the old anchor) in the robot window on the screen, or null. */
async function spareBlank(browser) {
  try {
    const { robotWindow } = await import('./browser.js')
    if (!robotWindow() || process.env.ADAL_SITE_TAB_BLANK === '0') return null
    const { isRunTab } = await import('./tabManager.js')
    for (const p of await browser.pages()) {
      let u = ''
      try { u = p.url() } catch { continue }
      if (!/^(about:blank|chrome:\/\/newtab|brave:\/\/newtab)/.test(u) || isRunTab(p) || p.__adalRunId !== undefined || p.__adalBorrowed || p.__adalPerson || p.__adalStanding) continue
      return p
    }
  } catch {}
  return null
}

/** Opens the tab of each site that has none. → the keys opened. */
// One round at a time (2026-12-01: on a busy PC a round still opening its tabs — each a few seconds — met the next one,
// which opened the sites the first had not reached yet: Tasheer twice). A round that finds another still going opens
// none. Off: ADAL_SITE_TAB_ONE_ROUND=0.
// (A browser each — by its address, so two connections to one browser are one round: 2026-12-03, the owner: "Sometimes
// it duplicates tabs" — two rounds over two connections opened 10. The round ends by closing a site's extra tabs no run
// uses. Off: ADAL_SITE_TAB_BROWSER_KEY=0.)
const roundGoing = new Set()   // (a browser each: a Companion's round never holds this PC's back)
export async function ensureSiteTabs(browser, opts = {}) {
  if (process.env.ADAL_SITE_TAB_ONE_ROUND === '0' || !browser) return ensureSiteTabsNow(browser, opts)
  const key = browserKey(browser)
  if (roundGoing.has(key)) return []
  roundGoing.add(key)
  try {
    const opened = await ensureSiteTabsNow(browser, opts)
    if (opened.length && process.env.ADAL_SITE_TAB_BROWSER_KEY !== '0') await oneTabPerSite(browser, opts).catch(() => {})
    return opened
  } finally { roundGoing.delete(key) }
}
async function ensureSiteTabsNow(browser, { log = (m) => console.log('[site-tabs] ' + m), sites = STANDING } = {}) {
  if (!siteTabsOn() || !browser) return []
  const opened = [], standing = standingIn(browser)
  try {
    const { newRunTab } = await import('./browser.js')
    const { setupTab } = await import('./tabManager.js')
    // (2026-11-30, Main after a restart: four LMIS tabs. A standing tab still loading on a slow line showed
    // about:blank or an error page, and the next round opened another.) A site has its tab when the browser's own
    // list shows a tab on it, or its standing tab opened here is still there whatever it shows — the list read from
    // the browser itself, never a page that did not answer in time. Off: ADAL_SITE_TAB_ADOPT=0 (as before).
    const adopt = process.env.ADAL_SITE_TAB_ADOPT !== '0'
    for (const s of sites) {
      if (adopt) {
        let targets
        try { targets = browser.targets().filter(t => t.type() === 'page') } catch { return opened }   // the browser did not answer: nothing opened this round
        const ids = new Set(targets.map(t => t._targetId))
        if (targets.some(t => { try { return onSite(s, t.url()) } catch { return false } }) || (standing.get(s.key) && ids.has(standing.get(s.key)))) continue
      } else {
        const pages = await pagesNow(browser)
        if (pages.some(p => { try { return onSite(s, p.url()) } catch { return false } })) continue
      }
      // The window's first blank tab becomes the first site tab (one window, exactly the 5 tabs — the owner, 2026-12-02).
      const blank = await spareBlank(browser)
      const p = blank || await newRunTab(browser, null, { quiet: true })
      try { standing.set(s.key, p.target()._targetId) } catch {}
      await setupTab(p).catch(() => {})
      p.__adalStanding = s.key
      if (s.key === 'wafid') p.__adalStandbyAt = Date.now()
      await p.goto(s.start, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(e => log(`${s.name}: its page did not load (${e.message}) — the tab stays, a person can sign in there`))
      opened.push(s.key)
      log(`${s.name}: a standing tab opened (out of sight)`)
    }
  } catch (e) { log(`not opened: ${e.message}`) }
  return opened
}

/** Each site's tab now, for the Robots page. → [{ key, name, state, path }] */
export async function siteTabsNow({ browser = null, running = new Set() } = {}) {
  if (!browser) { try { browser = await (await import('./browser.js')).openBrowserIfAny() } catch { browser = null } }
  const pages = browser ? await pagesNow(browser) : []
  let isRunTab = () => false
  try { isRunTab = (await import('./tabManager.js')).isRunTab } catch {}
  return STANDING.map(s => {
    const mine = pages.filter(p => { try { return onSite(s, p.url()) } catch { return false } })
    const working = mine.find(p => isRunTab(p) || p.__adalBorrowed || running.has(Number(p.__adalRunId)))
    const p = working || mine.find(x => signedInOn(s, x.url())) || mine[0] || null
    let path = ''
    try { if (p) { const u = new URL(p.url()); path = u.hostname + u.pathname } } catch {}
    return { key: s.key, name: s.name, state: tabState(s, p ? { url: p.url(), working: !!working } : null), path, tabs: mine.length }
  })
}

// Light on the PC (2026-12-01, the owner: "puppeteer might be hard on the PC"): a standing tab not signed in, that no run
// or person has touched for 10 minutes, rests — frozen (its scripts stop; no processor), never reloaded; it wakes the
// moment a run takes it (tabManager.setupTab) or a person opens it. A signed-in one is never frozen (its keep-alive
// keeps the sign-in). Off: ADAL_REST_IDLE_TABS=0.
export async function restIdleTabs(browser, { now = Date.now() } = {}) {
  if (process.env.ADAL_REST_IDLE_TABS === '0' || !browser) return 0
  let n = 0
  try {
    const { isRunTab } = await import('./tabManager.js')
    for (const p of await pagesNow(browser)) {
      if (p.__adalFrozen || isRunTab(p) || p.__adalBorrowed || p.__adalPerson || p.__adalShown || p.__adalRunId !== undefined) continue
      let url = ''
      try { url = p.url() } catch { continue }
      const s = STANDING.find(x => onSite(x, url))
      if (!s || signedInOn(s, url)) continue
      if (await namedRun(p)) continue   // another program's run works in it
      const touched = Number(await Promise.race([p.evaluate(() => sessionStorage.getItem('adal-touched')).catch(() => 0), new Promise(r => setTimeout(() => r(now), 2000))])) || 0
      if (now - Math.max(touched, p.__adalStandbyAt || 0) < 10 * 60e3) continue
      const c = await p.createCDPSession().catch(() => null)
      if (!c) continue
      try { await c.send('Page.setWebLifecycleState', { state: 'frozen' }); p.__adalFrozen = true; n++ } catch {} finally { c.detach().catch(() => {}) }
    }
  } catch {}
  return n
}

let timer = null
/** At the start (20 s, the browser up) and every 2 minutes; never while a run has the internet (runFocus.js). */
export function startSiteTabs() {
  if (!siteTabsOn() || timer) return
  const round = async () => {
    // Closed by the person: nothing opens (personClosed.js) — not even a look that would start the browser.
    try { if ((await import('./personClosed.js')).closedByPerson()) return } catch {}
    try { if ((await import('./runFocus.js')).held('the standing site tabs')) return } catch {}
    try { const B = await import('./browser.js'), b = await B.getBrowser(); await B.oneWindowOnly(b).catch(() => {}); if (B.robotWindow()) await B.freeViewports(b); await oneTabPerSite(b); await ensureSiteTabs(b); await restIdleTabs(b) } catch (e) { console.warn('[site-tabs]', e.message) }
  }
  setTimeout(round, 20000).unref?.()
  timer = setInterval(round, EVERY_MS)
  timer.unref?.()
  // A person opened Adal Keep (the launcher) or pressed "Open window": the window with its 5 tabs AT ONCE, not at the
  // next round (the owner, 2026-12-03: "when I open it, it should immediately open the Chrome"). Asked within the last
  // 2 minutes when this program starts counts too. Off: ADAL_CLOSED_REST=0.
  import('./personClosed.js').then(C => {
    if (!C.closedRestOn()) return
    let seen = Date.now() - C.openAskedAt() < 2 * 60e3 ? 0 : C.openAskedAt()
    const look = () => { const at = C.openAskedAt(); if (at > seen) { seen = at; console.log('[site-tabs] a person opened Adal Keep: the robot window now'); round() } }
    look()
    setInterval(look, 1000).unref?.()
  }).catch(() => {})
  console.log('[site-tabs] Musaned, Wafid, Enjaz, Tasheer and LMIS: one standing tab each (off: ADAL_SITE_TABS=0)')
}

// ── Short of memory (2026-11-27, Main: 427 MB free of 7.3 GB) ───────────────────────────────────────────────────
// The browser that holds the standing tabs is never quit for memory: blank and error tabs and a site's second tab that
// is not signed in close (never a run's, a borrowed one, one on the screen, or one a person touched in 10 minutes),
// and every tab drops its caches and its unused JavaScript memory. Off: ADAL_MEMORY_SHRINK=0 (quit as before).
/**
 * A Companion's robot browser, driven from this PC (remoteBrowsers.js): one window, the 5 site tabs there too (the owner,
 * 2026-12-02: "1 window with 5 tabs in it"), once each time this PC connects to it. adal-companion first makes it the
 * one open window (robot_window.go). Off: ADAL_COMPANION_SITE_TABS=0.
 */
export async function companionSiteTabs(browser, { name = 'a Companion', log = (m) => console.log(`[site-tabs] ${name}: ${m}`) } = {}) {
  if (!siteTabsOn() || process.env.ADAL_COMPANION_SITE_TABS === '0' || !browser) return []
  await (await import('./browser.js')).oneWindowOnly(browser, { log }).catch(() => {})
  await (await import('./browser.js')).freeViewports(browser).catch(() => {})   // (its window's own size on every tab)
  await oneTabPerSite(browser, { log }).catch(() => {})
  return ensureSiteTabs(browser, { log })
}

export const shrinkOn = (env = process.env) => siteTabsOn(env) && env.ADAL_MEMORY_SHRINK !== '0'
export const CRITICAL_FREE_MB = () => Number(process.env.ADAL_CRITICAL_FREE_MB) || 250

const PERSON_MS = 10 * 60e3

/**
 * A run's tab, whoever runs it (2026-12-02, DESKTOP-10RD4GN: the main PC's run worked in that PC's browser, and that
 * PC's own Adal Robots — the same browser, its own tab list — took the run's Musaned sign-in tab for a spare one: closed
 * after 29 s, "Target closed"). A tab named adal-run-N is a run's, never closed, frozen or counted spare here, whether
 * this program opened it or not. Off: ADAL_RUN_TAB_GUARD=0 (only this program's own run tabs, as before).
 */
export const runTabGuardOn = () => process.env.ADAL_RUN_TAB_GUARD !== '0'
const RUN_NAME = /^adal-run-\d+$/
export async function namedRun(p, ms = 2000) {
  if (!runTabGuardOn()) return false
  let t
  const n = await Promise.race([p.evaluate(() => window.name).catch(() => ''), new Promise(r => { t = setTimeout(() => r(null), ms) })]).finally(() => clearTimeout(t))
  return n === null ? true : RUN_NAME.test(n || '')   // (a tab that does not answer: kept, as a run's)
}
/** Which tabs may close. Pure. tabs: [{ url, run, borrowed, shown, touched }] → indexes. */
export function spareForMemory(tabs, now = Date.now()) {
  const go = [], keptSite = new Set()
  // (Never the one window's blank anchor tab: every new tab is opened from it — browser.js.)
  const free = (t) => !t.anchor && !t.run && !t.borrowed && !t.shown && now - (t.touched || 0) >= PERSON_MS
  // First the signed-in one of each site is kept, then the first other one.
  const order = tabs.map((t, i) => ({ t, i, s: STANDING.find(s => onSite(s, t.url)) })).sort((a, b) => (b.s && signedInOn(b.s, b.t.url)) - (a.s && signedInOn(a.s, a.t.url)))
  for (const { t, i, s } of order) {
    if (!free(t)) { if (s) keptSite.add(s.key); continue }
    if (/^(about:blank|chrome-error:|chrome:\/\/newtab)/i.test(t.url || 'about:blank')) { go.push(i); continue }
    if (!s) continue
    if (keptSite.has(s.key) && !signedInOn(s, t.url)) { go.push(i); continue }
    keptSite.add(s.key)
  }
  return go.sort((a, b) => a - b)
}

export async function shrinkBrowser(browser) {
  let closed = 0, pages = 0
  try {
    const { pagesOf, isRunTab } = await import('./tabManager.js')
    const all = (await pagesOf(browser, 1500)).filter(p => !p.isClosed?.())
    const look = await Promise.all(all.map(async p => ({
      anchor: await Promise.race([p.evaluate(() => window.name === 'adal-agents-window').catch(() => false), new Promise(r => setTimeout(() => r(false), 2000))]),
      url: p.url(), run: isRunTab(p) || p.__adalRunId !== undefined || await namedRun(p), borrowed: !!p.__adalBorrowed || !!p.__adalPerson, shown: !!p.__adalShown,
      touched: Number(await Promise.race([p.evaluate(() => sessionStorage.getItem('adal-touched')).catch(() => 0), new Promise(r => setTimeout(() => r(Date.now()), 2000))])) || 0,
    })))
    const go = new Set(spareForMemory(look))
    // (The browser keeps one tab at least.)
    for (const i of go) { if (all.length - closed <= 1) break; all[i].__adalClosedBy = 'the memory guard (a spare tab)'; await all[i].close().catch(() => {}); closed++ }
    for (const [i, p] of all.entries()) {
      if (go.has(i)) continue
      try {
        const c = await p.target().createCDPSession()
        await c.send('Memory.simulatePressureNotification', { level: 'critical' }).catch(() => {})
        await c.send('HeapProfiler.collectGarbage').catch(() => {})
        await c.detach().catch(() => {})
        pages++
      } catch {}
    }
  } catch {}
  return { closed, pages }
}
