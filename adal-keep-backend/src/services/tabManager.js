/**
 * tabManager.js — every automation run owns exactly one browser tab.
 *
 * PROBLEM it solves
 * -----------------
 * Runs used to share tabs. A run adopted any tab already on its portal —
 * including a tab another run was still driving, or one the operator had
 * open — and the run id was written to localStorage, which every tab on the
 * same site shares. With two runs at once both ended up in one tab, and the
 * last one clicked took it over.
 *
 * WHAT THIS DOES
 * --------------
 *   openRunTab(browser, runId) → the run's own tab. A resumed run gets its tab
 *                                back; a new run takes a free tab already on
 *                                its site (signed in, no page load from
 *                                nothing) and goes to its page, else a new tab.
 *   tabOfRun(runId)            → that tab, or null.
 *   closeRunTab(runId)         → closes that tab and nothing else.
 *
 * A tab is only ever taken when nobody needs it (findFreeTab): never one that
 * a run owns, one waiting for a paused run, one a person is looking at, or a
 * person's half-filled form.
 *
 * All tabs live in the browser's shared default context, so cookies are
 * shared: a new tab on a portal the browser is logged into stays logged in.
 *
 * Cross-platform: pure Puppeteer/CDP — Windows / macOS / Linux identical.
 */
import { noteHeaders } from './directRead.js'
import { notNeeded } from './pageDiet.js'
import { noteSent } from './lostBrowser.js'
import { stopRequest } from './emptyPicture.js'
import { robotsOwnTab } from './robotsOwnTab.js'
import { stopSignOut, onePageOn } from './oneSitePage.js'
import { tabRank } from './bestTab.js'
import { watchCrash, crashed } from './crashedTab.js'
import { noteCall } from './siteApi.js'
import { newRunTab, outOfSight, sendAway, spaceOf } from './browser.js'
import { isRemote } from './remoteBrowsers.js'

/**
 * A Companion's robot browser closes by itself when its last tab closes, and
 * the next robot then waits for it to start again (asked on 2026-11-23: "it
 * restarts every time I tried to run a robot"). Before a run's tab closes there,
 * a blank tab is opened when it is the last one: the browser stays open.
 */
export async function keepBrowserOpen(page) {
  try {
    const b = page?.browser?.()
    if (!b || !isRemote(b)) return false
    const others = (await b.pages()).filter(p => p !== page && !p.isClosed?.())
    if (others.length) return false
    await b.newPage()
    return true
  } catch { return false }
}

export const PEERS = {
  musaned: { hosts: ['tawtheeq.musaned.com.sa', 'accounts.wahid.sa'], label: 'Musaned' },
  lmis:    { hosts: ['lmis.gov.et'],                                  label: 'LMIS' },
  mofa:    { hosts: ['visa.mofa.gov.sa'],                             label: 'Visa platform' },
  insurance: { hosts: ['agency.niscofetap.com'],                        label: 'Insurance (FetaP)' },
  tasheer: { hosts: ['agents.tasheer.com'],                             label: 'Tasheer' },
}

export function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase() } catch { return '' }
}

export function isPeerUrl(url, peer) {
  const p = PEERS[peer]
  if (!p) return false
  const h = hostOf(url)
  if (!h) return false
  return p.hosts.some(x => h === x || h.endsWith('.' + x))
}

const TRACKERS = /(^|\.)(google-analytics\.com|googletagmanager\.com|doubleclick\.net|facebook\.net|facebook\.com|hotjar\.com|clarity\.ms|tiktok\.com|snapchat\.com|twitter\.com|linkedin\.com|youtube\.com)$/i

const LOGOUT_MUSANED = /^https?:\/\/[^/]*(wahid\.sa|musaned\.com\.sa)(:\d+)?\/.*(openid-connect\/logout|\/logout\b)/i
// (2026-12-01, the owner: Musaned, LMIS, Tasheer and Enjaz never sign out.) The same for LMIS, Tasheer and Enjaz: their
// own idle timer sends the tab to a sign-out address — stopped, the day's sign-in stays. Off: ADAL_KEEP_SIGNED_IN_ALL=0
// (Musaned only, as before).
const LOGOUT_OTHERS = /^https?:\/\/[^/]*(lmis\.gov\.et|tasheer\.com|visa\.mofa\.gov\.sa)(:\d+)?\/.*(\/log-?out\b|\/sign-?out\b|\/logoff\b|openid-connect\/logout)/i
const LOGOUT = { test: (u) => LOGOUT_MUSANED.test(u) || (process.env.ADAL_KEEP_SIGNED_IN_ALL !== '0' && LOGOUT_OTHERS.test(u)) }
const CAPTCHA_HOSTS = /(^|\.)(google\.com|gstatic\.com|recaptcha\.net)$/i

function isClosed(page) {
  try { return !page || crashed(page) || (typeof page.isClosed === 'function' && page.isClosed()) } catch { return true }
}

// --------------------------------------------------------------------------
// Tab setup (mute + focus emulation + dynamic image interception)
// --------------------------------------------------------------------------
/**
 * Bring a tab up to the standard automation hygiene: muted, focus-emulated
 * (so Chrome never throttles its timers/network when the user switches away),
 * and request-intercepted with the dynamic `page.__adalAllowImages` policy.
 * Idempotent — safe to call on a tab the run already owns.
 */
export async function setupTab(page, { runId, mute = true } = {}) {
  if (!page) return page
  { const B = await import('./browser.js'); await B.frameReady(page); B.frameSafe(page) }   // its main frame there first, and while it works (a tab of a browser over the network)
  // A run takes a standing tab that was resting (siteTabs.restIdleTabs): awake again first.
  if (page.__adalFrozen && runId != null) await wakeTab(page).catch(() => {})
  // The tab remembers its run in the page itself, so after a server restart
  // Adal Keep finds it again. Going to another site wipes window.name: it is
  // written again on every page load (the top page only, not its frames).
  if (runId !== undefined && runId !== null) {
    const name = (id) => { if (window === window.top) window.name = `adal-run-${id}` }
    try {
      page.evaluate?.(name, String(runId))?.catch?.(() => {})
      if (page.__adalNamed !== runId) {
        page.__adalNamed = runId
        // The last run's script goes first: a reused tab ran one more on every page for each run it ever had.
        const old = page.__adalNameScript
        page.__adalNameScript = Promise.resolve(old).then(async (id) => {
          if (id) await page.removeScriptToEvaluateOnNewDocument?.(id).catch(() => {})
          return (await page.evaluateOnNewDocument?.(name, String(runId)))?.identifier
        }).catch(() => null)
      }
    } catch {}
  }
  // A run never brings itself forward: only a person's Open does (LiveTab).
  page.bringToFront = async () => {}
  watchCrash(page)
  // A desktop page whatever the window's size: in a narrow one the sites fold
  // their menus away and the run cannot find them. It ends with the run.
  // (The visible robot window: the page takes the window's own size, fitted to the screen — browser.fitScreenOn; a page
  // pinned at 1366×900 in a shorter window could not be scrolled to its bottom.)
  // (A Companion's visible window driven from here too: never a size of this PC's — freeViewport, browser.js.)
  const B = await import('./browser.js').catch(() => null)
  const fit = B ? await B.visiblePage(page).catch(() => false) : false
  const desktopPage = () => fit ? (B.freeViewportOn() ? B.freeViewport(page) : page.__adalCdp?.send('Emulation.clearDeviceMetricsOverride').catch(() => {})) : page.__adalCdp?.send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => {})
  try { await page.__adalWake?.() } catch {}   // slowed by robotGuard: a run works at full speed
  if (runId !== undefined && page.__adalRunId !== runId) page.__adalSent = ''   // what this run sends is its own (lostBrowser.js)
  if (page.__adalSetup) {
    page.__adalCdp?.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {})
    await desktopPage()
    if (runId !== undefined) page.__adalRunId = runId
    await setFileDialogs(page, true) // a resumed run takes the dialogs back
    return page
  }

  try {
    const cdp = await page.target().createCDPSession()
    page.__adalCdp = cdp
    try { await cdp.send('Page.setAudioMuted', { muted: mute }) } catch {}
    try { await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }) } catch {}
    page.__adalFocused = true
    await catchFileDialogs(page, cdp)
    await desktopPage()
  } catch (e) {
    console.log('[tabManager] cdp setup failed:', e.message)
  }

  try {
    await page.setRequestInterception(true)
    page.on('request', req => {
      noteHeaders(page, req)   // (directRead.js: Musaned's own data headers, for reads without a page load)
      // Never signed out by the site itself (the owner: "keep every login for a day"): a Musaned page whose
      // sign-in refresh failed on a dropped line went to the sign-out address — six tabs on this PC, 2026-11-24.
      // Only Adal Keep's own account switch signs out (page.__adalMayLogOut, or a tab of its own).
      if (!page.__adalMayLogOut && req.isNavigationRequest() && LOGOUT.test(req.url())) {
        console.log(`[tabManager] a sign-out of ${hostOf(req.url())} stopped (the day's sign-in stays)`)
        page.__adalSignOutStopped = Date.now()
        stopSignOut(req)
        return
      }
      // Only what the work needs comes down: no tracking scripts, videos or
      // sounds (and no pictures, except where the reCAPTCHA needs them). With
      // 3–4 runs at once every run gets more of the internet connection.
      const type = req.resourceType()
      // Google's reCAPTCHA (its box and its pictures) always comes: a person must see it to tick it.
      const allowImages = page.__adalAllowImages === true || CAPTCHA_HOSTS.test(hostOf(req.url()))
      // Fonts too (2026-11-23): 100–400 KB a page on a slow line, and the robot reads text, not letters' shapes.
      if (notNeeded(req, { pictures: page.__adalAllowImages === true }) || (!allowImages && (type === 'image' || type === 'font')) || type === 'media' || TRACKERS.test(hostOf(req.url()))) stopRequest(req)
      else {
        noteSent(page, req)
        if (type === 'xhr' || type === 'fetch') noteCall(req.method(), req.url())   // the portal's own data calls (siteApi.js)
        // (A search sent as a whole page — Enjaz's, Tasheer's forms — noted too: which reads could be data calls.)
        else if (type === 'document' && req.method() === 'POST') noteCall('POST-PAGE', req.url())
        req.continue().catch(() => {})
      }
    })
  } catch (e) {
    console.log('[tabManager] request interception attach failed:', e.message)
  }

  // A person's clicks and keys in this tab (see isFree).
  const watch = () => {
    if (window.__adalWatch) return
    window.__adalWatch = true
    const mark = (e) => { if (e.isTrusted) try { sessionStorage.setItem('adal-touched', String(Date.now())) } catch {} }
    for (const ev of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(ev, mark, true)
  }
  try { page.evaluateOnNewDocument?.(watch)?.catch?.(() => {}); page.evaluate?.(watch)?.catch?.(() => {}) } catch {}

  if (runId !== undefined) page.__adalRunId = runId
  page.__adalSetup = true
  return page
}

// --------------------------------------------------------------------------
// File dialogs — the system "Open file" window never opens in a run tab
// --------------------------------------------------------------------------
/*
 * Chrome asks the page's DevTools clients first when a page opens a file
 * dialog. A run tab always answers: with the file the run is attaching
 * (expectFile), or with nothing — then the dialog simply does not open.
 * When the run hands the tab to a person, the dialogs are given back
 * (setFileDialogs(page, false)) so the person can pick files by hand.
 */
async function catchFileDialogs(page, cdp) {
  await cdp.send('Page.enable').catch(() => {})
  cdp.on('Page.fileChooserOpened', async (ev) => {
    const want = page.__adalNextFile
    if (!want) {
      console.log(`[tabManager] run #${page.__adalRunId} file dialog blocked (no file was expected)`)
      return
    }
    page.__adalNextFile = null
    let ok = false
    if (ev.backendNodeId) {
      try {
        await cdp.send('DOM.setFileInputFiles', { files: want.files, backendNodeId: ev.backendNodeId })
        ok = true
      } catch (e) {
        console.log(`[tabManager] run #${page.__adalRunId} could not hand the file to the page: ${e.message}`)
      }
    }
    want.resolve(ok)
  })
  await setFileDialogs(page, true)
}

/** true: dialogs are caught (automation). false: a person gets them again. */
export async function setFileDialogs(page, intercept) {
  const cdp = page?.__adalCdp
  if (!cdp) return false
  try {
    await cdp.send('Page.setInterceptFileChooserDialog', { enabled: !!intercept })
    page.__adalDialogsCaught = !!intercept
    return true
  } catch { return false }
}

/**
 * Arm the tab: the next file dialog it opens receives `filePath`. Click the
 * page's Browse/dropzone after calling this. Resolves true when the file was
 * handed over, false when no dialog opened within `timeoutMs`.
 */
export function expectFile(page, filePath, timeoutMs = 10000) {
  disarmFile(page)
  return new Promise((resolve) => {
    const t = setTimeout(() => { if (page.__adalNextFile?.resolve === done) page.__adalNextFile = null; resolve(false) }, timeoutMs)
    const done = (ok) => { clearTimeout(t); resolve(ok) }
    page.__adalNextFile = { files: [filePath], resolve: done }
  })
}

/** Cancel a pending expectFile (it resolves false). */
export function disarmFile(page) {
  const prev = page?.__adalNextFile
  if (prev) { page.__adalNextFile = null; prev.resolve(false) }
}

// --------------------------------------------------------------------------
// Run → tab registry
// --------------------------------------------------------------------------
const _tabs = new Map() // runId -> Page

/** The tab a run owns, or null when it has none (or it was closed). */
export function tabOfRun(runId) {
  const id = Number(runId)
  const page = _tabs.get(id)
  if (!page) return null
  if (isClosed(page)) { _tabs.delete(id); return null }
  return page
}

/** Forgets a run's tab (it stopped answering): the next look finds it again or says there is none. */
export function dropTab(runId) { _tabs.delete(Number(runId)) }

/** Does this tab answer? A closed or unattached tab never does, and its calls would hang. */
export async function tabAnswers(page, ms = 2500) {
  if (!page || isClosed(page)) return false
  if (page.__adalAnswered && Date.now() - page.__adalAnswered < 3000) return true
  let t
  const ok = await Promise.race([page.evaluate(() => 1).then(() => true, () => false), new Promise(r => { t = setTimeout(() => r(false), ms) })])
  clearTimeout(t)
  if (ok) page.__adalAnswered = Date.now()
  return ok
}

// Which site each kind of run works on (to find its tab when nothing else does).
const RUN_HOSTS = [
  [/^musaned/, /musaned\.com\.sa|wahid\.sa/], [/^mofa|^visa/, /visa\.mofa\.gov\.sa/], [/^wafid/, /wafid\.com/],
  [/^insurance/, /niscofetap\.com/], [/^tasheer/, /tasheer\.com/], [/^(police|lmis|contract_import|delete_labour)/, /lmis\.gov\.et/],
  // Settings → Transitions: the tab already signed in on the system an agency moves from.
  [/^enjazplus/, /^https:\/\/([a-z0-9-]+\.)*enjazplus\.com\//], [/^pextran/, /^https:\/\/[a-z0-9-]+\.agency\.pextran\.com\//],
]
const RUN_PEERS = [[/^musaned/, 'musaned'], [/^mofa|^visa/, 'mofa'], [/^insurance/, 'insurance'], [/^tasheer/, 'tasheer'], [/^(police|lmis|contract_import|delete_labour)/, 'lmis']]
export const peerOf = (workflowId) => RUN_PEERS.find(([w]) => w.test(String(workflowId || '')))?.[1] || null
/** The site a kind of run works on (a host pattern), or null. */
export const siteOfWorkflow = (workflowId) => RUN_HOSTS.find(([w]) => w.test(String(workflowId || '')))?.[1] || null

// The accounts of each portal. Its main account (the default, else the first)
// works in the browser's own space; every other account in a space of its own
// (browser.js accountSpace), so two accounts are signed in side by side (asked
// on 2026-11-15). Tasheer has one sign-in for the agency.
const ACCOUNT_TABLES = { musaned: 'musaned_accounts', lmis: 'lmis_accounts', mofa: 'visa_accounts', insurance: 'insurance_accounts' }
/** The space a portal account works in: null = the browser's own. */
export async function spaceForAccount(db, browser, peer, accountId) {
  const table = ACCOUNT_TABLES[peer]
  if (!table || !accountId || !db || !browser?.createBrowserContext) return null
  const main = await db(table).orderBy('is_default', 'desc').orderBy('id').first('id').catch(() => null)
  if (!main || Number(main.id) === Number(accountId)) return null
  const { accountSpace } = await import('./browser.js')
  return accountSpace(browser, `${peer}:${Number(accountId)}`)
}
/** The space key (browser.js accountSpace) an account's tabs are in: '' = the browser's own (the main account). */
export async function spaceKeyForAccount(db, peer, accountId) {
  const table = ACCOUNT_TABLES[peer]
  if (!table || !accountId || !db) return ''
  const main = await db(table).orderBy('is_default', 'desc').orderBy('id').first('id').catch(() => null)
  return !main || Number(main.id) === Number(accountId) ? '' : `${peer}:${Number(accountId)}`
}
/** A run's space, from its account (the run's row, else what it saved). */
export async function spaceForRun(db, browser, job) {
  let id = job?.account_id
  if (!id) { try { id = JSON.parse(job?.context || '{}').account_id } catch {} }
  return spaceForAccount(db, browser, peerOf(job?.workflow_id), id)
}
const spaceIs = (p, space) => { try { return p.browserContext() === space && !(space === p.browser?.()?.defaultBrowserContext?.() && spaceOf(p)) } catch { return !space } }

/** The runs that still need their tabs (a paused one's tab waits for it). */
export async function activeRunIds(db) {
  const rows = await db('automation_queue').whereIn('status', ['pending', 'running', 'paused']).select('id').catch(() => [])
  return new Set(rows.map(r => Number(r.id)))
}

const PERSON_MS = 60000
const inTime = (p, ms = 3000) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))])

/** Is this tab free to take? (A frozen tab answers nothing: not free.) */
async function isFree(p, busyRuns, signedIn = false) {
  if (p.__adalBorrowed || (p.__adalRunId !== undefined && !Number.isFinite(Number(p.__adalRunId)))) return false
  if (!(await outOfSight(p))) return false   // a run is never seen working: only in the agents' window
  const st = await inTime(p.evaluate(() => ({
    name: window.name,
    front: document.visibilityState === 'visible',
    touched: Number(sessionStorage.getItem('adal-touched')) || 0,
    typed: [...document.querySelectorAll('input, textarea')].some(e =>
      !['hidden', 'password', 'checkbox', 'radio', 'file', 'submit', 'button'].includes(e.type) && e.value && e.value !== e.defaultValue),
  })).catch(() => null))
  if (!st) return false
  if (robotsOwnTab(st, busyRuns)) return true
  // A tab a run drove always says "visible" (its focus is faked), so there a
  // person shows by their clicks and keys since the run let go.
  // The tab already signed in is used — also the one in front — quietly (muted,
  // never brought forward), instead of a new tab that signs in again (asked on
  // 2026-11-16). Never one with something typed in it.
  if (p.__adalCdp ? Date.now() - st.touched < PERSON_MS : (st.front && !(signedIn && !st.typed))) return false
  const run = /^adal-run-(\d+)$/.exec(st.name || '')?.[1]
  if (run) return !busyRuns.has(Number(run))
  return !!p.__adalCdp || !st.typed   // never a run's tab: what is typed there is a person's
}

/** A tab on this workflow's site nobody needs, signed in if there is one. */
async function findFreeTab(browser, workflowId, busyRuns, space = null) {
  const host = RUN_HOSTS.find(([w]) => w.test(String(workflowId)))?.[1]
  if (!host || !browser?.pages) return null
  const owned = new Set(_tabs.values())
  const peer = RUN_PEERS.find(([w]) => w.test(String(workflowId)))?.[1]
  // Only a tab of this account's space (another space is another account's sign-in).
  const mine = space || browser.defaultBrowserContext?.() || null
  const onSite = (await browser.pages().catch(() => [])).filter(p => !isClosed(p) && !owned.has(p) && host.test(p.url()) && (!mine || spaceIs(p, mine)))
  const signedIn = (p) => { try { return !!signedInHere[peer]?.(p.url()) } catch { return false } }
  for (const p of onSite.sort((a, b) => signedIn(b) - signedIn(a) || tabRank(b.url()) - tabRank(a.url()))) {
    if (await isFree(p, busyRuns, signedIn(p))) return p
  }
  return null
}

/**
 * The runs whose tab is theirs alone: the one working now, and one waiting on
 * its page for a person's Save. Every other run's tab is the site's tab.
 */
export async function keepingRunIds(db) {
  const rows = await db('automation_queue').where('status', 'running')
    .orWhere(q => q.where('status', 'paused').whereIn('pause_reason', ['awaiting-human-save', 'awaiting-epro-save']))
    .select('id').catch(() => [])
  return new Set(rows.map(r => Number(r.id)))
}

const ownerOf = (p) => { for (const [id, t] of _tabs) if (t === p) return id; return null }
/** Does a run work in this tab? */
export const isRunTab = (p) => ownerOf(p) !== null

/** A person is using this tab now (clicked or typed in the last minute, or typed a form). */
async function personIn(p, busyRuns = null) {
  const st = await inTime(p.evaluate(() => ({
    name: window.name,
    touched: Number(sessionStorage.getItem('adal-touched')) || 0,
    typed: [...document.querySelectorAll('input, textarea')].some(e =>
      !['hidden', 'password', 'checkbox', 'radio', 'file', 'submit', 'button'].includes(e.type) && e.value && e.value !== e.defaultValue),
  })).catch(() => null))
  if (!st) return true
  if (robotsOwnTab(st, busyRuns)) return false
  return Date.now() - st.touched < PERSON_MS || (!p.__adalCdp && st.typed)
}

/**
 * One tab for each website (asked on 2026-11-18): the tab already on the site,
 * signed in, is used again by the next run — also one an earlier run still
 * holds while it waits, or one in sight (it goes out of sight). A new tab only
 * when the site has none, or its only tab is working or waiting for a Save.
 */
async function siteTab(browser, workflowId, keep, space = null) {
  const host = RUN_HOSTS.find(([w]) => w.test(String(workflowId)))?.[1]
  if (!host || !browser?.pages) return null
  const peer = peerOf(workflowId)
  const mine = space || browser.defaultBrowserContext?.() || null
  const signedIn = (p) => { try { return !!signedInHere[peer]?.(p.url()) } catch { return false } }
  const onSite = (await browser.pages().catch(() => []))
    .filter(p => !isClosed(p) && !p.__adalBorrowed && host.test(p.url()) && (!mine || spaceIs(p, mine)))
    .filter(p => { const o = ownerOf(p); return o === null || !keep.has(o) })
  for (const p of onSite.sort((a, b) => signedIn(b) - signedIn(a) || tabRank(b.url()) - tabRank(a.url()))) {
    if (await personIn(p)) continue
    for (const [id, t] of [..._tabs]) if (t === p) _tabs.delete(id)
    if (!(await outOfSight(p))) await sendAway(p).catch(() => {})
    return p
  }
  return null
}

/**
 * After a run: the site keeps one tab (the signed-in one); the other tabs runs
 * opened there and nobody needs any more are closed.
 */
export async function tidySiteTabs(browser, workflowId, keep = new Set(), busyRuns = null) {
  const host = RUN_HOSTS.find(([w]) => w.test(String(workflowId)))?.[1]
  if (!host || !browser?.pages) return 0
  const peer = peerOf(workflowId)
  const signedIn = (p) => { try { return !!signedInHere[peer]?.(p.url()) } catch { return false } }
  const pages = (await browser.pages().catch(() => [])).filter(p => !isClosed(p) && host.test(p.url()))
  const bySpace = new Map()
  for (const p of pages) { let c = null; try { c = p.browserContext() } catch {} ; if (!bySpace.has(c)) bySpace.set(c, []); bySpace.get(c).push(p) }
  let closed = 0
  for (const tabs of bySpace.values()) {
    if (tabs.length < 2) continue
    const held = (p) => { const o = ownerOf(p); return p.__adalBorrowed || (o !== null && keep.has(o)) }
    // The one that stays: a held one, else a signed-in one.
    const stays = tabs.find(held) || tabs.find(signedIn) || tabs[0]
    for (const p of tabs) {
      if (p === stays || held(p)) continue
      const ours = p.__adalCdp || /^adal-run-/.test(await inTime(p.evaluate(() => window.name).catch(() => ''), 2000) || '')
      if (!ours || !(await outOfSight(p)) || (await personIn(p, busyRuns))) continue
      for (const [id, t] of [..._tabs]) if (t === p) _tabs.delete(id)
      p.__adalClosedBy = p.__adalClosedBy || 'one tab per site (a second tab of the account)'
      await p.close().catch(() => {})
      closed++
    }
  }
  if (closed) console.log(`[tabManager] ${workflowId}: ${closed} extra tab(s) closed — one tab for the site`)
  return closed
}

// One at a time: two runs starting together must not take the same tab.
let _claims = Promise.resolve()
const oneAtATime = (fn) => { const p = _claims.then(fn, fn); _claims = p.catch(() => {}); return p }

/**
 * The browser's tabs, each given a moment: browser.pages() waits for every tab
 * to attach, and one that never does (a tab just opening, a blank one) held
 * the live view blank for good.
 */
export async function pagesOf(browser, ms = 3000) {
  const got = await Promise.all(browser.targets().filter(t => t.type() === 'page').map(t => Promise.race([t.page().catch(() => null), new Promise(r => setTimeout(() => r(null), ms))])))
  return got.filter(Boolean)
}

/**
 * The run's tab even after a server restart (when the registry above is
 * empty): the tab named after the run, or the only tab on the run's site.
 * Found tabs are adopted, so the run also resumes in them.
 */
export async function findRunTab(browser, runId, workflowId = '', { bySite = true, adopt = true, lookOnly = false, liveRuns = null } = {}) {
  const known = tabOfRun(runId)
  if (known) return known
  if (!browser) return null
  const pages = await pagesOf(browser)
  let found = null
  // A tab that never answers (a blank or discarded one) must not hold everything behind it.
  const names = await Promise.all(pages.map(p => Promise.race([p.evaluate(() => window.name).catch(() => ''), new Promise(r => setTimeout(() => r(''), 2000))])))
  found = pages.find((p, i) => names[i] === `adal-run-${runId}`) || null
  if (!found && bySite) {
    const host = RUN_HOSTS.find(([w]) => w.test(String(workflowId)))?.[1]
    const onSite = host ? pages.filter(p => host.test(p.url())) : []
    if (onSite.length === 1) found = onSite[0]
    // Another run's tab is only looked at, never taken over (2026-11-25, Main: three waiting Musaned runs each
    // "found" the one sign-in tab, and the next started in it).
    if (found && adopt) {
      const other = ownerOf(found)
      const i = pages.indexOf(found), named = /^adal-run-(\d+)$/.exec(names[i] || '')?.[1]
      if (other !== null && other !== Number(runId)) return lookOnly ? found : null
      if (named && Number(named) !== Number(runId) && liveRuns?.has(Number(named))) return lookOnly ? found : null
    }
  }
  if (found && !adopt) return found   // only to look at (a finished run's live view): nobody's tab
  if (found) {
    _tabs.set(Number(runId), found)
    await setupTab(found, { runId: Number(runId) }).catch(() => {})
    console.log(`[tabManager] run #${runId} found its tab again (${found.url().slice(0, 60)})`)
  }
  return found
}

/** Run ids that own an open tab right now. */
export function runsWithTabs() {
  return [..._tabs.keys()].filter(id => tabOfRun(id))
}

/**
 * The tab this run works in. A run that paused for a person (sign-in, OTP,
 * Submit) gets the same tab back when it resumes; otherwise a free tab on its
 * site, else a new tab. The run then goes to the page it needs by itself.
 */
// The run's tab is the window's active tab while it runs (the owner, 2026-12-01: a robot a person can watch) — when the
// robot window is on the screen; minimized on the taskbar it stays there (nothing pops up). Off: ADAL_ROBOT_WINDOW_VISIBLE=0.
export async function openRunTab(...a) {
  const page = await openRunTabNow(...a)
  if (page) showRunTab(page).catch(() => {})
  return page
}
export async function showRunTab(page) {
  const { robotWindow } = await import('./browser.js')
  if (!robotWindow() || process.env.ADAL_ROBOT_WINDOW_VISIBLE === '0' || page.isClosed?.()) return false
  const c = await page.createCDPSession()
  try {
    const { windowId } = await c.send('Browser.getWindowForTarget')
    const { bounds } = await c.send('Browser.getWindowBounds', { windowId })
    if (bounds?.windowState === 'minimized') return false
    const b = await page.browser().target().createCDPSession()
    try { await b.send('Target.activateTarget', { targetId: page.target()._targetId }) } finally { b.detach().catch(() => {}) }
    return true
  } finally { c.detach().catch(() => {}) }
}
async function openRunTabNow(browser, runId, { workflowId = '', busyRuns = new Set(), keepRuns = null, space = null, quiet = false, fresh = false } = {}) {
  const id = Number(runId)
  const own = tabOfRun(id)
  if (own) {
    await setupTab(own, { runId: id })
    console.log(`[tabManager] run #${id} back in its own tab`)
    return own
  }
  if (!browser || typeof browser.newPage !== 'function') throw new Error('No browser to open a tab in')
  // Work for another PC (sharePower.js): its own tab in the window out of sight
  // there — never a tab the person at that PC may be looking at.
  if (quiet) {
    // (fresh: the one on the site was dead — a new one.)
    // A free tab already on the site is taken (tab reuse, 2026-11-21; LMIS: never
    // a second LMIS of the same account). findFreeTab never takes the front tab
    // nor one a person typed in.
    // Also the site's tab an earlier run still holds while it waits for a sign-in (siteTab): one tab per
    // site and account, never a second one beside it (2026-11-23: two Musaned runs opened two tabs).
    const there = fresh ? null : await oneAtATime(async () => {
      const p = await findFreeTab(browser, workflowId, busyRuns, space) || (keepRuns && await siteTab(browser, workflowId, keepRuns, space))
      if (p) _tabs.set(id, p)
      return p
    })
    if (there) {
      await letPageGo(there)
      there.__adalReused = there.url()
      await setupTab(there, { runId: id })
      console.log(`[tabManager] run #${id} took the free tab already on ${there.url().slice(0, 60)} (out of sight)`)
      return there
    }
    const waited = fresh ? null : await waitForSiteTab(browser, id, workflowId, busyRuns, space)
    if (waited) { await letPageGo(waited); waited.__adalReused = waited.url(); await setupTab(waited, { runId: id }); console.log(`[tabManager] run #${id} waited for the site's one tab and took it (out of sight)`); return waited }
    const page = await newRunTab(browser, space, { quiet: true })
    _tabs.set(id, page)
    await setupTab(page, { runId: id })
    const peer = peerOf(workflowId)
    const lent = peer && !onePageOn() ? await borrowSignIn(page, peer).catch(() => null) : null   // (never a copied sign-in beside the signed-in tab: oneSitePage.js)
    console.log(`[tabManager] run #${id} opened its own tab out of sight${lent ? ', signed in from another tab' : ''}`)
    return page
  }
  const free = await oneAtATime(async () => {
    const p = await findFreeTab(browser, workflowId, busyRuns, space) || (keepRuns && await siteTab(browser, workflowId, keepRuns, space))
    if (p) _tabs.set(id, p)
    return p
  })
  if (free) {
    await letPageGo(free)
    free.__adalReused = free.url()
    await setupTab(free, { runId: id })
    console.log(`[tabManager] run #${id} took the free tab on ${free.url().slice(0, 60)}`)
    return free
  }
  const waited = await waitForSiteTab(browser, id, workflowId, busyRuns, space)
  if (waited) { await letPageGo(waited); waited.__adalReused = waited.url(); await setupTab(waited, { runId: id }); console.log(`[tabManager] run #${id} waited for the site's one tab and took it`); return waited }
  const page = await newRunTab(browser, space)
  _tabs.set(id, page)
  await setupTab(page, { runId: id })
  // Every site: a tab of the same space signed in already lends its sign-in to
  // the new tab before its first page loads (no second sign-in, no new code).
  const peer = peerOf(workflowId)
  const lent = peer && !onePageOn() ? await borrowSignIn(page, peer).catch(() => null) : null   // (never a copied sign-in beside the signed-in tab: oneSitePage.js)
  console.log(`[tabManager] run #${id} opened its own tab${space ? ' (in its account own space)' : ''}${lent ? ', signed in from another tab' : ''} (${runsWithTabs().length} run tab(s) open)`)
  return page
}

/** "Leave site?" would stop the run's first page load in a tab that was in use. */
async function letPageGo(page) {
  if (page.__adalLeaves) return
  page.__adalLeaves = true
  page.on('dialog', d => { if (d.type() === 'beforeunload') d.accept().catch(() => {}) })
}

/**
 * For a background check (not a run): a free tab on the site, or a new one.
 * doneWithTab() afterwards closes only a tab the check opened itself.
 */
export async function borrowTab(browser, workflowId, busyRuns = new Set(), keepRuns = null, { giveWay = null, waitMs = 5 * 60e3 } = {}) {
  const take = () => oneAtATime(async () => {
    const p = await findFreeTab(browser, workflowId, busyRuns) || (keepRuns && await siteTab(browser, workflowId, keepRuns))
    if (p) { p.__adalBorrowed = true; p.__adalGiveWay = giveWay }
    return p
  })
  let free = await take()
  // One page a site (oneSitePage.js): a run (or a person) has it — the check waits for it, never a second tab beside it.
  for (const t0 = Date.now(); !free && onePageOn() && (await siteTabsNow(browser, workflowId)).length && Date.now() - t0 < waitMs;) {
    await new Promise(r => setTimeout(r, 1000))
    free = await take()
  }
  if (!free && onePageOn() && (await siteTabsNow(browser, workflowId)).length) throw new Error(`The ${PEERS[peerOf(workflowId)]?.label || (/^wafid/.test(workflowId) ? 'Wafid' : 'site')}'s page is in use (a run or a person): this check goes on at its next time`)
  if (free) await letPageGo(free)
  return free || newRunTab(browser)
}
/** The site's tabs of the browser's own space now (only their addresses are looked at). */
async function siteTabsNow(browser, workflowId, space = null) {
  const host = RUN_HOSTS.find(([w]) => w.test(String(workflowId)))?.[1]
  const mine = space || browser.defaultBrowserContext?.() || null
  if (!host || !browser?.pages) return []
  return (await (typeof browser.targets === 'function' ? pagesOf(browser, 1500) : browser.pages().catch(() => []))).filter(p => !isClosed(p) && host.test(p.url()) && (!mine || spaceIs(p, mine)))
}
/**
 * One page a site, for a run: its site's tab is in use for a moment (a check, the session keeper, a person's click):
 * a check is asked to give way, and the run waits for the tab (60 s at most) instead of opening a second one.
 */
async function waitForSiteTab(browser, id, workflowId, busyRuns, space, limitMs = 60000) {
  if (!onePageOn() || !(await siteTabsNow(browser, workflowId, space)).length) return null
  const asked = new Set()
  for (const t0 = Date.now(); Date.now() - t0 < limitMs;) {
    const p = await oneAtATime(async () => { const f = await findFreeTab(browser, workflowId, busyRuns, space); if (f) _tabs.set(id, f); return f })
    if (p) return p
    // Only a tab busy for a moment is waited for: one a check or the keeper holds, one a person clicked in a minute ago
    // (never a form waiting for its Save, or a person's own form: those stay theirs, as before).
    let brief = false
    for (const t of await siteTabsNow(browser, workflowId, space)) {
      if (t.__adalBorrowed) { brief = true; if (t.__adalGiveWay && !asked.has(t)) { asked.add(t); try { t.__adalGiveWay() } catch {} } continue }
      if (ownerOf(t) === null && Date.now() - (Number(await inTime(t.evaluate(() => sessionStorage.getItem('adal-touched')).catch(() => 0), 1500)) || 0) < PERSON_MS) brief = true
    }
    if (!brief) return null
    await new Promise(r => setTimeout(r, 500))
  }
  return null
}
/**
 * Only a tab already open on that site and free (never a new one): the
 * automatic checks work where a person already signed in, and nowhere else.
 */
export async function borrowOpenTab(browser, workflowId, busyRuns = new Set()) {
  const free = await oneAtATime(async () => {
    const p = await findFreeTab(browser, workflowId, busyRuns)
    if (p) p.__adalBorrowed = true
    return p
  })
  if (free) await letPageGo(free)
  return free || null
}
export async function doneWithTab(page) {
  if (!page) return
  page.__adalGiveWay = null
  if (!page.__adalBorrowed) { await keepBrowserOpen(page); page.__adalClosedBy = page.__adalClosedBy || 'the end of its run'; await page.close().catch(() => {}); return }
  page.__adalBorrowed = false
  page.__adalRunId = undefined
  handTabToPerson(page)
}

/**
 * Let go of a run's tab WITHOUT closing it (a failed run: the operator can
 * still look at what the portal showed). No run will ever use it again.
 */
export function forgetRunTab(runId) {
  const page = tabOfRun(runId)
  page?.__adalCdp?.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  // No run in it: it is a tab behind like any other (its timers and animations slow down out of sight).
  page?.__adalCdp?.send('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {})
  if (page) handTabToPerson(page)
  return _tabs.delete(Number(runId))
}

/** The run stops driving this tab (paused for a person, failed, done). */
export function handTabToPerson(page) {
  disarmFile(page)
  setFileDialogs(page, false).catch(() => {})
  // The run's own clicks count as "trusted" too: only what comes after is a person's.
  try { page.evaluate?.(() => { try { sessionStorage.removeItem('adal-touched') } catch {} })?.catch?.(() => {}) } catch {}
}

/** A tab closed by the browser itself: also one whose page answers nothing (page.close waits for the page). */
export async function closeTarget(page, ms = 4000) {
  const within = (p) => Promise.race([Promise.resolve(p).then(() => true, () => false), new Promise(r => setTimeout(() => r(false), ms))])
  try {
    await keepBrowserOpen(page)
    const s = page.browser().target().createCDPSession()
    const cdp = await Promise.race([s.catch(() => null), new Promise(r => setTimeout(() => r(null), ms))])
    if (!cdp) return within(page.close())
    const ok = await within(cdp.send('Target.closeTarget', { targetId: page.target()._targetId }))
    cdp.detach().catch(() => {})
    for (const [id, t] of [..._tabs]) if (t === page) _tabs.delete(id)
    return ok
  } catch { return false }
}

/** Close the tab this run owns. Returns true when a tab was closed. */
export async function closeRunTab(runId) {
  const id = Number(runId)
  const page = _tabs.get(id)
  _tabs.delete(id)
  if (isClosed(page)) return false
  try {
    await keepBrowserOpen(page)
    await page.close()
  } catch {
    return false
  }
  console.log(`[tabManager] run #${id} tab closed`)
  return true
}

// --------------------------------------------------------------------------
// One sign-in shared by every tab
// --------------------------------------------------------------------------
/**
 * Runs on the same portal take turns signing in: a second run waits while
 * the first one signs in (and a person types the code), then finds the
 * portal signed in and asks for no new code. Returns a release function.
 */
const _turns = {}
export function signInTurn(peer) {
  const before = _turns[peer] || Promise.resolve()
  let release
  const mine = new Promise(r => { release = r })
  _turns[peer] = before.then(() => mine)
  let done = false
  return before.then(() => () => { if (!done) { done = true; release() } })
}

/** A tab that is signed in to the portal (the person's or another run's). */
const signedInHere = {
  lmis: (url) => isPeerUrl(url, 'lmis') && !/\/(auth|login)/i.test(new URL(url).pathname),
  musaned: (url) => hostOf(url) === 'tawtheeq.musaned.com.sa',
  insurance: (url) => isPeerUrl(url, 'insurance') && !/(login|sign-?in|auth)/i.test(new URL(url).pathname),
  mofa: (url) => isPeerUrl(url, 'mofa') && !/\/account\/login/i.test(new URL(url).pathname),
  tasheer: (url) => isPeerUrl(url, 'tasheer') && /\/auth\//i.test(new URL(url).pathname),
}

/**
 * Before a run signs in: when another tab is already signed in to this
 * portal, its sign-in is used. Cookies are shared by every tab; what a portal
 * keeps per tab (sessionStorage) is copied into this tab before its pages
 * load. Returns the address of that signed-in tab, or null
 * (page.__adalSignedInHere: true when it is this very tab).
 */
export async function borrowSignIn(page, peer) {
  const isIn = signedInHere[peer]
  if (!isIn || !page?.browser) return null
  // This tab first: one taken from an earlier run is usually signed in itself,
  // and then the run carries on right here (asked on 2026-11-15).
  const mine = (() => { try { return page.target?.() } catch { return null } })()
  const isMine = (t) => !!mine && (t === mine || (t._targetId && t._targetId === mine._targetId))
  // Only tabs of this tab's own space: another space is another account's sign-in.
  const space = (() => { try { return page.browserContext() } catch { return null } })()
  const targets = page.browser().targets().filter(t => { try { return t.type() === 'page' && (!space || t.browserContext() === space) } catch { return false } })
  targets.sort((a, b) => isMine(b) - isMine(a))
  for (const t of targets) {
    let url = ''
    try { url = t.url() } catch { continue }
    if (!isIn(url)) continue
    const other = isMine(t) ? page : await t.page().catch(() => null)
    if (!other) continue
    const st = await other.evaluate(() => ({
      // A site's public front page (LMIS's home with its Login button) is not signed in.
      pub: (() => { const t = [...document.querySelectorAll('a, button')].map(e => (e.innerText || '').trim()); return t.some(x => /^(log ?in|sign ?in)$/i.test(x)) && !t.some(x => /log ?out|sign ?out|ውጣ/i.test(x)) })(),
      pw: !!document.querySelector('input[type="password"]'),
      drawn: document.readyState === 'complete' && (document.body?.innerText || '').trim().length > 80,
      data: JSON.stringify(Object.fromEntries(Object.keys(sessionStorage).map(k => [k, sessionStorage.getItem(k)]))),
    })).catch(() => null)
    // (A page still drawing itself — little text yet — is not taken as signed in either.)
    if (!st || st.pw || st.pub || !st.drawn) continue
    // Signed in in this very tab: nothing to copy, and the run loads no page (a load can lose LMIS's sign-in).
    if (other === page) { page.__adalSignedInHere = true; return url }
    page.__adalSignedInHere = false
    if (page.__adalBorrowScript) await page.removeScriptToEvaluateOnNewDocument?.(page.__adalBorrowScript).catch(() => {})
    page.__adalBorrowScript = (await page.evaluateOnNewDocument((data, hosts) => {
      try {
        const h = location.hostname
        if (!hosts.some(x => h === x || h.endsWith('.' + x))) return
        const o = JSON.parse(data)
        for (const k of Object.keys(o)) if (sessionStorage.getItem(k) === null) sessionStorage.setItem(k, o[k])
      } catch {}
    }, st.data, PEERS[peer].hosts).catch(() => null))?.identifier
    return url
  }
  return null
}


/**
 * The sites in English before a run starts: the steps look for English words.
 * Each site's switch shows only when it is in Arabic (Keycloak's sign-in page
 * lists both languages, so its own language is asked there).
 */
export async function toEnglish(page, ctx) {
  const how = await page.evaluate(() => {
    const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    const visa = [...document.querySelectorAll('a.language[id^="en"]')].find(seen)
    if (visa) { visa.click(); return 'switch' }
    const musaned = document.querySelector('a[applangswitcher]')
    if (musaned && /^(en|english)$/i.test(musaned.textContent.trim())) { musaned.click(); return 'switch' }
    const signIn = /^ar/i.test(document.documentElement.lang) && document.querySelector('a[href*="kc_locale=en"]')
    if (signIn) { signIn.click(); return 'link' }
    return ''
  }).catch(() => '')
  if (!how) return false
  ctx?.onLog?.('info', '🌐 changing the site to English')
  await new Promise(r => setTimeout(r, 3000)) // the page reloads in English
  await page.waitForFunction(() => document.readyState === 'complete', { timeout: 20000 }).catch(() => {})
  return true
}

// Runs in the page: the visible boxes that take a sign-in code.
const codeBoxes = () => {
  const vis = (e) => e && e.offsetParent !== null && !e.disabled && !e.readOnly
  return [...document.querySelectorAll('input')].filter(vis).filter(e => /otp|totp|code|one-time|verification/i.test(`${e.name} ${e.id} ${e.autocomplete} ${e.placeholder} ${e.getAttribute('formcontrolname') || ''}`) || (e.maxLength === 1 && /text|tel|number/.test(e.type)))
}

/** Is a code box on the page now? */
export const codeBoxUp = (page) => page.evaluate(`(${codeBoxes})().length > 0`).catch(() => false)

/** Types a sign-in code into the page's code box(es). False when there is none. */
export async function typeCodeInto(page, code) {
  const fill = (boxes, code) => {
    const set = (el, v) => {
      const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
      el.focus(); proto.set.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }))
    }
    const singles = boxes.filter(e => e.maxLength === 1)
    if (singles.length >= code.length) { singles.slice(0, code.length).forEach((el, i) => set(el, code[i])); return 'boxes' }
    if (boxes[0]) { set(boxes[0], code); return 'box' }
    return ''
  }
  return !!(await page.evaluate(`(${fill})((${codeBoxes})(), ${JSON.stringify(String(code))})`).catch(() => ''))
}

/** Presses the button that sends a typed code. */
export async function pressCodeButton(page) {
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button, input[type="submit"]')].filter(e => e.offsetParent !== null && !e.disabled)
      .find(e => /sign\s*in|verify|confirm|log\s*in|submit|continue|تحقق|تسجيل|دخول|تأكيد/i.test(e.innerText || e.value || ''))
    b?.click()
  }).catch(() => {})
}

/** A resting standing tab (frozen: no script runs, no processor) → active again. */
export async function wakeTab(page) {
  const c = await page.createCDPSession()
  try { await c.send('Page.setWebLifecycleState', { state: 'active' }); page.__adalFrozen = false } finally { c.detach().catch(() => {}) }
}
