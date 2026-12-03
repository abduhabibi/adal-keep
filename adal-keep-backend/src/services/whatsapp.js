import { changed } from './changes.js'
import { execFileSync } from 'child_process'
/**
 * WhatsApp for every person of the agency (Settings → WhatsApp): each employee
 * links their own WhatsApp — a QR code, or a code for "Link with phone number"
 * when they are on the phone. It IS web.whatsapp.com:
 * Every account lives in a hidden browser of its own (data/whatsapp/session-…),
 * apart from the Brave a person uses: closing Brave or Adal Keep's window does
 * not touch it, and it stays signed in. It starts with the server, and
 * keepConnected() brings it back when it drops, stalls or its browser dies, so
 * nobody signs in again unless the phone itself unlinks it.
 *
 * A person chooses who gets a CV (profile → CV on WhatsApp, or CVs → WhatsApp);
 * each of their agents (a chat in Saudi Arabia) gets her CV made with the
 * agent's own template(s). When Musaned says an employer chose her, the agent
 * who chose her keeps it and the CV is deleted for everyone at the others (or,
 * when too old to delete, answered "Selected — no longer available").
 */
import fs from 'fs'
import { headlessHere } from './noWindows.js'
import path from 'path'
import { fileURLToPath } from 'url'
import { findBrowserExecutable } from './browser.js'
import { buttonsFirst, phoneDigits, noteStep, codeFromButtons, readCode, pageState, whyNoPage, masked } from './waLinkCode.js'

const BACKEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const DIR = path.join(BACKEND, 'data', 'whatsapp')
// Which accounts were connected (to connect again after a restart) and which one lives in Adal Keep's Brave.
const NOTE = path.join(DIR, 'accounts.json')

let dbRef = null
const sessions = new Map() // key → { client, state, own }

/** Who is asking: the employee chosen on that PC or phone (?u=…), else the agency's owner. */
/**
 * One WhatsApp for the whole agency (asked on 2026-11-09): connected once —
 * from the phone or a PC — it is the same on this PC, every PC and every
 * phone. Whoever asks gets the one already connected (else the one being set up).
 */
export const keyOf = () => {
  const n = readNote()
  const all = [...new Set([n.brave, ...(n.on || [])].filter(Boolean))]
  // None ready: the one that was in use last (not an old one that would need a new QR).
  const last = n.lastReady && (n.on || []).includes(n.lastReady) ? n.lastReady : null
  return all.find(k => sessions.get(k)?.state?.status === 'ready') || last || n.brave || all[0] || 'owner'
}

const readNote = () => { try { return JSON.parse(fs.readFileSync(NOTE, 'utf8')) } catch { return { brave: null, on: [] } } }
const writeNote = (n) => { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(NOTE, JSON.stringify(n)) } catch {} }
const noteOn = (key, on) => {
  const n = readNote()
  n.on = [...new Set([...(n.on || []).filter(k => k !== key), ...(on ? [key] : [])])]
  writeNote(n)
}

/** The number each person last linked: "Integrate with WhatsApp" asks for it only once. */
export const lastNumber = (key) => readNote().numbers?.[key] || ''
const rememberNumber = (key, number) => {
  const d = String(number || '').replace(/\D/g, '')
  if (!d) return
  const n = readNote()
  writeNote({ ...n, numbers: { ...(n.numbers || {}), [key]: d } })
}

const blank = () => ({ status: 'off', qr: null, code: null, me: null, error: null, since: null, where: null })
const session = (key) => {
  if (!sessions.has(key)) sessions.set(key, { client: null, state: blank(), own: false })
  return sessions.get(key)
}
export const stateOf = (key) => {
  const s = session(key)
  // Its WhatsApp tab is gone (Brave closed or restarted): that QR is dead — say so.
  if (['qr', 'starting', 'code'].includes(s.state.status) && s.client && (!s.client.pupPage || s.client.pupPage.isClosed?.())) {
    if (s.client.pupPage) { s.client = null; setState(key, { status: 'off', qr: null, code: null, error: 'The WhatsApp tab was closed — press Connect again' }) }
  }
  return s.state
}

/**
 * The browser WhatsApp is told it is: the real one (a current Brave/Chrome).
 * whatsapp-web.js says "Chrome 101" by default, which WhatsApp now refuses to
 * link (the QR shows, the phone says it could not link).
 */
let chromeMajor = null
function realUserAgent(exe, fromBrowser = '') {
  let ua = String(fromBrowser || '').replace('HeadlessChrome', 'Chrome')
  if (/Chrome\/(\d+)/.test(ua) && Number(ua.match(/Chrome\/(\d+)/)[1]) >= 120) return ua
  if (chromeMajor === null) {
    chromeMajor = 142
    try { const v = execFileSync(exe, ['--version'], { timeout: 5000 }).toString().match(/(\d{3})\.\d+/); if (v) chromeMajor = Number(v[1]) } catch {}
  }
  const osPart = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64'
  return `Mozilla/5.0 (${osPart}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`
}
/**
 * The same browser in every place WhatsApp looks: the user-agent text alone
 * left the browser's "brands" empty (navigator.userAgentData), which no real
 * Chrome does — now both say the same Chrome.
 */
async function realBrowser(page, ua) {
  const major = String(ua.match(/Chrome\/(\d+)/)?.[1] || chromeMajor || 142)
  const platform = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux'
  const brands = [{ brand: 'Chromium', version: major }, { brand: 'Google Chrome', version: major }, { brand: 'Not_A Brand', version: '24' }]
  await page.setUserAgent(ua, {
    brands, fullVersionList: brands.map(b => ({ ...b, version: b.brand === 'Not_A Brand' ? '24.0.0.0' : `${major}.0.0.0` })),
    fullVersion: `${major}.0.0.0`, platform, platformVersion: platform === 'Windows' ? '10.0.0' : '6.8.0', architecture: 'x86', model: '', mobile: false, bitness: '64', wow64: false,
  }).catch(e => console.warn('[whatsapp] browser brands:', e.message))
}
// A change of WhatsApp's state (QR, code, signing in, READY) is told to every open page at once over the /api/changes stream (table "whatsapp_state"):
// the page asks then, not at its next 1.5 s / 15 s look. ADAL_WA_PUSH=0: the pages' own looks only.
export const waPushOn = () => process.env.ADAL_WA_PUSH !== '0'
const setState = (key, s) => {
  const was = session(key).state.status
  const r = Object.assign(session(key).state, s, { since: new Date().toISOString() })
  if (waPushOn() && (s.status === undefined || s.status !== was || 'qr' in s || 'code' in s || 'error' in s)) { try { changed('whatsapp_state') } catch {} }
  return r
}

/** Let go of WhatsApp: its hidden browser closes. */
async function release(c) {
  if (!c) return
  try { await c.pupBrowser?.close() } catch {}
}

/**
 * A browser left behind on this account's profile (the server stopped without
 * closing it) keeps the profile locked, and a new one cannot start.
 */
function freeProfile(key) {
  const dir = path.join(DIR, `session-${key}`)
  try {
    if (process.platform === 'win32') {
      const find = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${dir.replace(/'/g, "''")}') -and $_.Name -match 'brave|chrome|msedge' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', find], { timeout: 15000, windowsHide: true, stdio: 'ignore' })
    } else execFileSync('pkill', ['-f', '--', `--user-data-dir=${dir}`], { timeout: 5000, stdio: 'ignore' })
  } catch {}   // nothing left behind: pkill says so with an error
  for (const f of ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile']) fs.rmSync(path.join(dir, f), { force: true })
}

// Passing states of a page that is still loading, not failures. "Already exists":
// WhatsApp reloaded and the library's check looked before the browser had put its
// functions back. "Timed out": the page was too busy to answer. Both pass by
// themselves, and closing the browser would throw away what it has loaded so far.
export const PASSING = /already exists|timed out/i

/**
 * Starts this person's WhatsApp: signed in already → ready at once; otherwise
 * a QR code, or (with `phone`) a code to type in WhatsApp → Linked devices →
 * Link with phone number instead. Safe to call again.
 */
/**
 * WhatsApp on this copy at all (asked on 2026-11-23): never in a test or isolated copy
 * (ADAL_ISOLATED=1, a copy of an agency checked on another PC, or ADAL_WHATSAPP=0) — it
 * would sign in the agency's real number, or ask WhatsApp for a link code, from a test.
 */
export const whatsappAllowed = (env = process.env) => env.ADAL_ISOLATED !== '1' && env.ADAL_WHATSAPP !== '0'
const OFF_HERE = 'WhatsApp is off on this copy (a test or isolated copy): it never signs in from here.'

export async function connect(db, key = 'owner', { phone = '' } = {}, tries = 2) {
  if (db) dbRef = db
  const s = session(key)
  if (!whatsappAllowed()) { setState(key, { status: 'off', qr: null, code: null, error: OFF_HERE }); return s.state }
  if (s.client && !['off', 'failed'].includes(s.state.status) && !phone) return s.state
  // WhatsApp's own window is open on this profile: connecting would close it.
  if (s.state.status === 'web') return s.state
  // One start-up at a time: a second one would close the first one's WhatsApp tab.
  if (s.startingAt && Date.now() - s.startingAt < 45000 && !phone) return s.state
  s.startingAt = Date.now()
  s.linkOnly = false
  if (s.client) { const old = s.client; s.client = null; await release(old) }
  freeProfile(key)
  setState(key, { status: 'starting', qr: null, code: null, error: null })
  const { default: wweb } = await import('whatsapp-web.js')
  const opts = {}
  const exe = findBrowserExecutable()
  if (!exe) { setState(key, { status: 'failed', error: 'Adal Browser is not on this PC yet' }); return s.state }
  opts.authStrategy = new wweb.LocalAuth({ clientId: key, dataPath: DIR })
  opts.userAgent = realUserAgent(exe)
  // Right after the library's own user-agent, before WhatsApp's page opens.
  const afterLaunch = opts.authStrategy.afterBrowserInitialized.bind(opts.authStrategy)
  opts.authStrategy.afterBrowserInitialized = async (...a) => { if (s.client?.pupPage) await realBrowser(s.client.pupPage, opts.userAgent); return afterLaunch(...a) }
  // A page busy loading the chats answers late: find out in 90s, not WhatsApp's 3 minutes.
  opts.puppeteer = { executablePath: exe, headless: true, protocolTimeout: 90_000, args: ['--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-dev-shm-usage', '--mute-audio', '--disable-extensions',
    // Light: nothing the hidden WhatsApp does not need (updates, sync, translate, spell check…).
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps', '--no-pings', '--disable-breakpad',
    '--disable-features=Translate,MediaRouter,OptimizationHints,CalculateNativeWinOcclusion,SpareRendererForSitePerProcess,AutofillServerCommunication',
    '--disable-site-isolation-trials', '--renderer-process-limit=2'] }
  // Always today's WhatsApp Web (a saved old copy of its page cannot link new devices).
  opts.webVersionCache = { type: 'none' }
  const digits = String(phone || '').replace(/\D/g, '')
  // This client's own copy: linkByCode sets the number on it, so the library
  // stops refreshing the QR (which would cancel the code) while a code is shown.
  opts.pairWithPhoneNumber = { phoneNumber: digits, showNotification: true, intervalMs: 180000 }
  // WhatsApp open elsewhere ("Use here?"): this one stays the connected one.
  opts.takeoverOnConflict = true
  opts.takeoverTimeoutMs = 10000
  const c = s.client = new wweb.Client(opts)
  s.own = true
  s.bad = 0
  setState(key, { where: 'its own hidden window' })

  let failed = false
  async function startFailed(e) {
    if (failed) return
    failed = true
    // Replaced by a newer start (or stopped on purpose): that one's state stays.
    if (s.client !== c && (s.client || /^Stopped/.test(String(e?.message || '')))) { await release(c); return }
    if (s.client === c) s.client = null
    await release(c)
    const why = String(e?.message || e)
    if (tries > 1 && (/Target closed|detached|Session closed|Failed to launch/i.test(why) || PASSING.test(why))) {
      console.warn(`[whatsapp ${key}] tab closed while starting — trying again:`, why.slice(0, 160))
      setState(key, { status: 'off' }); s.startingAt = 0
      await new Promise(r => setTimeout(r, 2000))
      return connect(db, key, { phone }, tries - 1)
    }
    s.startingAt = 0
    console.warn(`[whatsapp ${key}] start-up failed:`, why)
    setState(key, { status: 'failed', error: 'WhatsApp did not start: Adal Keep tries again by itself.' })
  }
  // WhatsApp opens and closes a hidden PDF-viewer frame while it starts; a
  // set-up call that touches every frame then fails although WhatsApp's own
  // tab is fine — repeat it (each step is safe to repeat).
  const attach = c.attachEventListeners.bind(c)
  c.attachEventListeners = async (...a) => {
    for (let i = 1; ; i++) {
      try { return await attach(...a) } catch (e) {
        if (i < 5 && c.pupPage && !c.pupPage.isClosed() && (/Target closed|Session closed|detached/i.test(String(e?.message || e)) || PASSING.test(String(e?.message || e)))) {
          await new Promise(r => setTimeout(r, 700)); continue
        }
        await startFailed(e); throw e
      }
    }
  }
  // WhatsApp's new /login page has no connection part (WAWebSocketModel), and
  // the library stops there on "reading 'Socket'". So the sign-in is handled
  // here: its QR shows in Adal Keep and "Stay logged in" stays ticked; after the
  // scan WhatsApp loads its full app, and the library goes on from there.
  const inject = c.inject.bind(c)
  c.inject = async (...a) => {
    let last = null
    // Not linked yet: the page stays open (warm) so a code comes in a second or
    // two; every 10 minutes it is reloaded (a fresh QR), never a new browser.
    for (let end = Date.now() + 10 * 60_000; ; ) {
      if (Date.now() > end) {
        end = Date.now() + 10 * 60_000
        if (!s.pairing && c.pupPage && !c.pupPage.isClosed()) { last = null; await c.pupPage.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 }).catch(() => {}) }
      }
      if (!c.pupPage || c.pupPage.isClosed() || s.client !== c) throw new Error('Stopped while waiting for the sign-in')
      const st = await c.pupPage?.evaluate(() => {
        let up = false
        try { up = !!window.require?.('WAWebSocketModel')?.Socket } catch {}
        const stay = [...document.querySelectorAll('input[type="checkbox"]')].find(i => !i.checked)
        stay?.click()
        const canvas = document.querySelector('canvas')
        return { up, ref: document.querySelector('[data-ref]')?.getAttribute('data-ref') || '', picture: canvas?.toDataURL() || '', login: location.pathname.startsWith('/login') }
      }).catch(() => null)
      if (st?.up) {
        if (last) setState(key, { status: 'signing-in', qr: null })
        try { return await inject(...a) } catch (e) {
          if (!PASSING.test(String(e?.message || e))) throw e
          console.warn(`[whatsapp ${key}] page not ready yet, its browser stays open:`, String(e.message).slice(0, 90))
          await new Promise(r => setTimeout(r, 2000))
          continue
        }
      }
      const shown = st?.ref || st?.picture
      if (st?.login && shown && shown !== last && !s.pairing) {
        last = shown
        const { default: QR } = await import('qrcode')
        const text = !st.ref || /^https?:/.test(st.ref) ? st.ref : `https://wa.me/settings/linked_devices#${st.ref}`
        setState(key, { status: 'qr', qr: text ? await QR.toDataURL(text, { margin: 1, width: 300, errorCorrectionLevel: 'L' }) : st.picture, error: null })
      }
      await new Promise(r => setTimeout(r, 1000))
    }
  }
  c.on('qr', async (qr) => {
    if (digits || s.pairing) return
    // WhatsApp's own QR now holds a link: https://wa.me/settings/linked_devices#<code>
    // (a phone no longer takes the bare code) — show exactly what its page shows.
    let text = qr
    try {
      const ref = await c.pupPage?.evaluate(() => document.querySelector('[data-ref]')?.getAttribute('data-ref'))
      if (ref && ref.includes(qr.split(',')[0])) text = ref
    } catch {}
    if (!/^https?:/.test(text)) text = `https://wa.me/settings/linked_devices#${qr}`
    try { const QR = (await import('qrcode')).default; setState(key, { status: 'qr', qr: await QR.toDataURL(text, { margin: 1, width: 300, errorCorrectionLevel: 'L' }) }) }
    catch (e) { setState(key, { status: 'qr', qr: null, error: e.message }) }
  })
  c.on('code', (code) => setState(key, { status: 'code', code: String(code).replace(/^(.{4})(.{4})$/, '$1-$2') }))
  c.on('authenticated', () => {
    if (s.link && !s.link.linkedAt) s.link.linkedAt = Date.now()
    if (s.state.status !== 'ready') setState(key, { status: 'signing-in', qr: null, code: null })
  })
  c.on('ready', async () => {
    s.startingAt = 0
    await shim(c)
    s.pairing = false
    const timing = linkTiming(s)
    if (timing) console.log(`[whatsapp ${key}] linked by code: code in ${timing.code_s}s, linked ${timing.linked_s}s, ready ${timing.ready_s}s after the button`)
    if (s.link?.helloAt) console.log(`[whatsapp ${key}] linking steps:`, JSON.stringify(await readTrace(c.pupPage)).slice(0, 3000))
    setState(key, { status: 'ready', qr: null, code: null, error: null, ...(timing ? { timing } : {}), me: { name: c.info?.pushname || '', number: c.info?.wid?.user || '' } })
    noteOn(key, true)
    // Just signed in: this is today's fresh sign-in (it used to restart a link made a second ago).
    { const n = readNote(); writeNote({ ...n, daily: { ...(n.daily || {}), [key]: new Date().toLocaleDateString('en-CA') } }) }
    rememberNumber(key, c.info?.wid?.user)
    // Its browser died (closed, crashed): connect again now, not at the next look.
    c.pupBrowser?.once('disconnected', () => {
      if (s.client !== c) return
      s.client = null
      setState(key, { status: 'off', me: null, error: 'Connecting again…' })
      setTimeout(() => connect(dbRef, key).catch(e => console.warn('[whatsapp]', e.message)), 3000)
    })
    setTimeout(() => closeChosenSends().catch(() => {}), 10_000)
  })
  // How far a sent message went (the WhatsApp page): 1 on WhatsApp, 2 delivered, 3 read.
  c.on('message_ack', (m, ack) => { import('./waRecords.js').then(r => r.acked(dbRef, msgIdOf(m), Number(ack))).catch(() => {}) })
  c.on('auth_failure', (m) => { s.startingAt = 0; setState(key, { status: 'failed', error: `Sign-in failed: ${m}` }) })
  c.on('disconnected', (why) => {
    s.startingAt = 0
    if (s.client === c) s.client = null
    setState(key, { status: 'off', me: null, error: why === 'LOGOUT' ? 'Signed out from the phone' : `Disconnected (${why})` })
    if (why === 'LOGOUT') {
      noteOn(key, false); signedOutNotice(key)
      // Ready for the one-tap relink: a fresh page waits, so the code comes at once.
      release(c).then(() => setTimeout(() => prepare(dbRef, key), 3000))
      return
    }
    release(c)
  })
  c.initialize().catch(startFailed)
  return s.state
}

/**
 * The hidden browser opened ahead (the phone's WhatsApp page, a relink after a
 * sign-out): its page is loaded by the time a person asks for a code, so the
 * code comes in a second or two instead of the page's 30–60 s. Not linked
 * within WARM_MS it is closed again (keepConnected).
 */
const WARM_MS = 30 * 60_000
export function prepare(db, key = 'owner') {
  if (db) dbRef = db
  const s = session(key)
  s.warmUntil = Date.now() + WARM_MS
  if (s.client || ['ready', 'web'].includes(s.state.status)) return s.state
  connect(dbRef, key).catch(e => console.warn('[whatsapp]', e.message))
  return s.state
}

const secs = (a, b) => a && b ? Math.round((b - a) / 100) / 10 : null
/** How long the last link by code took, from the button (null: not linked by code). */
function linkTiming(s) {
  const l = s.link
  if (!l?.pressedAt || !l.codeAt) return null
  if (!l.readyAt) l.readyAt = Date.now()
  if (!l.linkedAt) l.linkedAt = l.readyAt
  return { code_s: secs(l.pressedAt, l.codeAt), linked_s: secs(l.pressedAt, l.linkedAt), ready_s: secs(l.pressedAt, l.readyAt), typed_s: secs(l.codeAt, l.linkedAt) }
}

/**
 * WhatsApp's own "Link with phone number" (asked on 2026-11-22): the hidden
 * browser that holds this account asks WhatsApp for the 8-character code —
 * the same code web.whatsapp.com shows — and WhatsApp on the phone shows
 * "Enter code to link new device". No new browser when one is open (that cost
 * the page's whole load every time before). Answers within ~15 s with the code
 * when it can; else the code follows in the state (status 'code').
 */
export async function linkByCode(db, key = 'owner', phone = '') {
  if (db) dbRef = db
  if (!whatsappAllowed()) throw Object.assign(new Error(OFF_HERE), { status: 403 })
  const digits = buttonsFirst() ? phoneDigits(phone) : String(phone || '').replace(/\D/g, '').replace(/^00/, '')
  if (digits.length < 9 || digits.length > 15) throw new Error('Type the WhatsApp number, e.g. 0911…, 2519… or +251 9…')
  const s = session(key)
  if (s.state.status === 'ready' && s.client) return s.state
  if (s.state.status === 'web') throw new Error('WhatsApp\'s own window is open on the PC: finish there, or close it first')
  rememberNumber(key, digits)
  const link = s.link = { phone: digits, pressedAt: Date.now(), codeAt: 0, linkedAt: 0, readyAt: 0 }
  s.pairing = true
  s.warmUntil = Date.now() + WARM_MS
  noteStep(key, `Connect pressed for ${masked(digits)}`)
  // Only the code failed last time (its page is fine): the same page, no new browser.
  const pageFine = s.linkOnly && s.client?.pupPage && !s.client.pupPage.isClosed()
  s.linkOnly = false
  if (!s.client || (s.state.status === 'failed' && !pageFine)) {
    if (s.state.status === 'failed') { const old = s.client; s.client = null; s.startingAt = 0; await release(old) }
    connect(dbRef, key).catch(e => console.warn('[whatsapp]', e.message))
  }
  setState(key, { status: 'starting', qr: null, code: null, error: null, phone: digits, timing: null, step: s.client?.pupPage ? 'Waiting for WhatsApp\'s page…' : 'Starting WhatsApp on this PC…' })
  ;(buttonsFirst() ? codeByButtons : codeLoop)(key, link).catch(e => console.warn(`[whatsapp ${key}] code:`, e.message))
  for (const until = Date.now() + 15_000; !link.codeAt && s.state.status !== 'failed' && Date.now() < until;) await sleep(250)
  return stateOf(key)
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

/** A promise, or null after ms (a page call that never answers must not hold the steps). */
const within = (p, ms) => Promise.race([p.catch(() => null), sleep(ms).then(() => null)])

/**
 * The code, WhatsApp's own way first (waLinkCode.js): its page → "Log in with phone number"
 * → the number → Next → the code. Its linking part only as a shortcut when the page is ready
 * for it. Each step is said on the page; a failure says why and the page stays for a new try.
 */
async function codeByButtons(key, link) {
  const s = session(key)
  const mine = () => s.link === link && s.state.status !== 'ready'
  const say = (step) => { if (mine()) { noteStep(key, step); setState(key, { step }) } }
  const fail = (error) => {
    if (!mine()) return
    noteStep(key, 'Failed', error)
    s.linkOnly = !!s.client?.pupPage && !s.client.pupPage.isClosed()
    s.pairing = false
    setState(key, { status: 'failed', step: null, code: null, error })
  }
  let page = null, saidPage = false
  for (const end = Date.now() + 90_000; ;) {
    if (!mine()) return
    // The browser itself did not start (connect said why): that reason stays.
    if (s.state.status === 'failed') { noteStep(key, 'Failed', s.state.error); s.pairing = false; return }
    page = s.client?.pupPage
    if (page && !page.isClosed()) {
      if (!saidPage) { say('Waiting for WhatsApp\'s page…'); saidPage = true }
      const now = await within(pageState(page), 5000)
      if (now?.phoneLink || now?.box) break
    }
    if (Date.now() > end) return fail(page ? await whyNoPage() : 'WhatsApp did not start on this PC (Adal Browser could not open it).')
    await sleep(700)
  }
  // A code from before (a cancelled try) is not this one: a fresh page first.
  if (await within(readCode(page), 3000)) {
    say('A fresh WhatsApp page for a new code…')
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 }).catch(() => {})
    for (const end = Date.now() + 60_000; mine() && Date.now() < end; await sleep(700)) { const now = await within(pageState(page), 5000); if (now?.phoneLink || now?.box) break }
  }
  if (!mine()) return
  say('WhatsApp\'s page is open')
  await within(page.evaluate(traceLinking), 3000)
  // The shortcut: a second at most, never a wait.
  const quick = await within(page.evaluate(askCode, link.phone), 8000)
  let res = quick?.code ? { code: quick.code } : null
  for (let i = 0; !res?.code && i < 2 && mine(); i++) {
    if (i) { noteStep(key, 'Once more', res?.error); await sleep(2000) }
    res = await codeFromButtons(page, link.phone, say).catch(e => ({ error: `WhatsApp's page: ${String(e?.message || e).slice(0, 120)}` }))
    if (res.refused) break
  }
  if (!mine()) return
  if (!res?.code) return fail(res?.error || 'WhatsApp did not give a code.')
  gotCode(key, link, res.code)
  say('Type the code in WhatsApp on the phone')
  await watchLink(key, link)
  if (mine() && !link.helloAt && s.state.status === 'code') fail('The code was not typed in time: press Connect for a new code.')
}

/** Tests: a fake client (its page a mock of WhatsApp's) for an account. */
export const _setClientForTests = (key, client, state = {}) => { const s = session(key); s.client = client; Object.assign(s.state, state) }

/** The X: the try stops; the page stays open (warm) for the next one. */
export function cancelLink(key = 'owner') {
  const s = session(key)
  if (s.link) noteStep(key, 'Cancelled')
  s.link = null
  s.pairing = false
  if (s.state.status !== 'ready') {
    s.linkOnly = !!s.client?.pupPage && !s.client.pupPage.isClosed()
    setState(key, { status: 'off', code: null, step: null, error: null })
  }
  return stateOf(key)
}

/** Asks WhatsApp's page for the code (its own linking part, else its buttons), then watches for the link. */
async function codeLoop(key, link) {
  const s = session(key)
  const mine = () => s.link === link && s.state.status !== 'ready'
  let noModuleSince = 0, codeTries = 0
  const end = link.pressedAt + 3 * 60_000
  while (mine() && !link.codeAt) {
    if (Date.now() > end) { setState(key, { status: 'failed', error: 'WhatsApp did not give a code: check the PC\'s internet and press again.' }); s.pairing = false; return }
    const page = s.client?.pupPage
    if (page && !page.isClosed()) {
      await page.evaluate(traceLinking).catch(() => {})
      const r = await page.evaluate(askCode, link.phone).catch(e => ({ error: String(e?.message || e) }))
      if (r?.code) { gotCode(key, link, r.code); break }
      if (r?.error && /code|ref|hello/i.test(r.error) && ++codeTries < 4) console.warn(`[whatsapp ${key}] code not given yet:`, r.error.slice(0, 120))
      // A page without WhatsApp's linking part (its /login page): its own buttons.
      noModuleSince = r && !r.module && r.qr ? (noModuleSince || Date.now()) : 0
      if (noModuleSince && Date.now() - noModuleSince > 5000) {
        const code = await codeFromPage(page, link.phone).catch(e => { console.warn(`[whatsapp ${key}] the page's own buttons:`, e.message); return '' })
        if (code) { gotCode(key, link, code); break }
        noModuleSince = 0
      }
    }
    await sleep(700)
  }
  await watchLink(key, link)
}

/** Watch for the link: WhatsApp leaves "unpaired" the moment the code is entered. */
async function watchLink(key, link) {
  const s = session(key)
  const mine = () => s.link === link && s.state.status !== 'ready'
  let refreshAt = link.codeAt + 160_000
  while (mine() && Date.now() - link.pressedAt < 15 * 60_000) {
    const page = s.client?.pupPage
    const r = page && !page.isClosed() ? await page.evaluate(() => {
      let sock = null; try { sock = window.require('WAWebSocketModel').Socket.state } catch {}
      const t = window.__adalTrace || []
      return { sock, hello: t.some(x => /handlePrimaryHello$/.test(x.what)), bad: t.find(x => / failed$| threw$|logoutAfterValidationFail|^unhandled/.test(x.what)) || null }
    }).catch(() => null) : null
    // The phone's hello reached the PC: the code was typed in WhatsApp.
    if (r?.hello && !link.helloAt) {
      link.helloAt = link.linkedAt = Date.now()
      setState(key, { status: 'signing-in', code: null })
      console.log(`[whatsapp ${key}] the code was entered (${secs(link.pressedAt, link.linkedAt)}s after the button)`)
    }
    // Back to "not linked" after the hello: WhatsApp said no (the phone shows "Couldn't link device").
    const back = link.helloAt && Date.now() - link.helloAt > 8000 && /^UNPAIRED/.test(r?.sock || '')
    if (r?.bad || back) {
      console.warn(`[whatsapp ${key}] linking failed in WhatsApp's page:`, JSON.stringify(await readTrace(page)).slice(0, 3000))
      // The page itself is fine (not linked, ready for a new code): no restart.
      setState(key, { status: 'qr', code: null, error: 'WhatsApp refused the link — press Connect for a new code.' })
      s.pairing = false
      return
    }
    // WhatsApp's code lasts a few minutes: a new one in its place while nobody typed it.
    if (!link.helloAt && Date.now() > refreshAt && r && /^UNPAIRED/.test(r.sock || '')) {
      refreshAt = Date.now() + 160_000
      const n = await page.evaluate(askCode, link.phone).catch(() => null)
      if (n?.code && mine()) setState(key, { status: 'code', code: fmtCode(n.code) })
    }
    // Its /login page (no connection part): it changes the code on its own screen; the new one shows here.
    if (buttonsFirst() && !link.helloAt && r && !r.sock && Date.now() > refreshAt - 150_000) {
      const shown = await within(readCode(page), 3000)
      if (shown && mine() && fmtCode(shown) !== s.state.code) { noteStep(key, 'WhatsApp changed the code'); setState(key, { status: 'code', code: fmtCode(shown) }) }
    }
    await sleep(1000)
  }
}
const fmtCode = (code) => String(code).replace(/[^A-Z0-9]/gi, '').toUpperCase().replace(/^(.{4})(.{4})$/, '$1-$2')
function gotCode(key, link, code) {
  link.codeAt = Date.now()
  // The library leaves the QR alone from now on (a QR refresh would cancel the code).
  const o = session(key).client?.options?.pairWithPhoneNumber
  if (o) o.phoneNumber = link.phone
  setState(key, { status: 'code', code: fmtCode(code), qr: null, error: null })
  console.log(`[whatsapp ${key}] code ready ${secs(link.pressedAt, link.codeAt)}s after the button`)
}

/**
 * In WhatsApp's page: a note of each linking step (the phone's hello, the
 * companion's answers, a sign-in or a log-out after a failed check) with its
 * error, so a "Couldn't link device" on the phone says where it broke.
 */
function traceLinking() {
  if (window.__adalTrace) return true
  const t = window.__adalTrace = []
  const note = (what, extra) => { t.push({ at: Date.now(), what, ...(extra || {}) }); if (t.length > 200) t.shift() }
  const wrap = (mod, names) => {
    let m = null; try { m = window.require(mod) } catch { return }
    for (const n of names) {
      const f = m?.[n]
      if (typeof f !== 'function' || f.__adal) continue
      const w = function (...a) {
        note(`${mod}.${n}`)
        try {
          const r = f.apply(this, a)
          if (r && typeof r.then === 'function') r.then(() => note(`${mod}.${n} ok`), e => note(`${mod}.${n} failed`, { error: String(e?.message || e).slice(0, 300), name: e?.name }))
          return r
        } catch (e) { note(`${mod}.${n} threw`, { error: String(e?.message || e).slice(0, 300), name: e?.name }); throw e }
      }
      w.__adal = true
      try { m[n] = w } catch {}
    }
  }
  wrap('WAWebAltDeviceLinkingApi', ['handlePrimaryHello', 'handlePrimaryHelloInternal', 'startAltLinkingFlow'])
  wrap('WAWebAltDeviceLinkingIq', ['sendCompanionHello', 'sendCompanionFinish'])
  wrap('WAWebHandlePairDevice', ['handlePairDevice'])
  wrap('WAWebCompanionRegUtils', ['startLogin', 'startLogout', 'logoutAfterValidationFail', 'resetCompanionReg'])
  try {
    const S = window.require('WAWebSocketModel').Socket
    S.on('change:state', (_m, v) => note('state ' + v))
  } catch {}
  window.addEventListener('unhandledrejection', (e) => note('unhandled', { error: String(e.reason?.message || e.reason).slice(0, 300) }))
  return true
}
const readTrace = (page) => page.evaluate(() => (window.__adalTrace || []).map(x => ({ ...x, at: new Date(x.at).toISOString().slice(11, 23) }))).catch(() => [])

/** In WhatsApp's page: its linking part gives the code (null: the page is not ready for it yet). */
async function askCode(num) {
  let A = null, sock = null
  try { A = window.require('WAWebAltDeviceLinkingApi') } catch {}
  try { sock = window.require('WAWebSocketModel').Socket.state } catch {}
  const qr = !!document.querySelector('[data-ref]')
  if (!A || !/^UNPAIRED/.test(sock || '')) return { module: !!A, sock, qr }
  A.setPairingType('ALT_DEVICE_LINKING')
  await A.initializeAltDeviceLinking()
  return { module: true, sock, code: await A.startAltLinkingFlow(num, true) }
}

/** The person's way on WhatsApp's page: "Link with phone number instead" → the number → Next → its code. */
async function codeFromPage(page, digits) {
  await page.evaluate(() => [...document.querySelectorAll('button,[role=button],a,span,div')]
    .find(e => !e.children.length && /link with phone number|log in with phone number/i.test(e.textContent || ''))?.click())
  const box = await page.waitForSelector('input[aria-label*="phone number" i], input[type="tel"]', { timeout: 15000 })
  await box.click({ clickCount: 3 })
  await page.keyboard.press('Backspace')
  await box.type(`+${digits}`, { delay: 25 })
  await page.evaluate(() => [...document.querySelectorAll('button,[role=button]')].find(e => /^next$/i.test((e.innerText || '').trim()))?.click())
  for (let i = 0; i < 30; i++) {
    await sleep(700)
    const code = await page.evaluate(() => {
      const el = document.querySelector('[data-link-code]')
      if (el) return el.getAttribute('data-link-code').replace(/[^A-Z0-9]/gi, '')
      const t = (document.body.innerText || '').match(/\b([A-Z0-9]{4})\s*-?\s*([A-Z0-9]{4})\b/)
      return t && /[A-Z]/.test(t[1] + t[2]) && /code/i.test(document.body.innerText) ? t[1] + t[2] : ''
    }).catch(() => '')
    if (code && code.length === 8) return code
  }
  return ''
}

/**
 * Sign in on WhatsApp's own page: a normal web.whatsapp.com tab opens in Adal
 * Keep's Brave, in front; the person scans its QR there (WhatsApp's own QR,
 * always fresh). When the tab shows the chats, Adal Keep closes it and
 * connects — already signed in, no QR of its own. Brave account only (the
 * other accounts run in a hidden window of their own).
 */
const webWatch = new Map()
export async function openWeb(db, key = 'owner') {
  if (db) dbRef = db
  const s = session(key)
  if (!whatsappAllowed()) { setState(key, { status: 'off', qr: null, code: null, error: OFF_HERE }); return s.state }
  // Said first: the 30-second check must not start its own WhatsApp on this profile.
  setState(key, { status: 'web', qr: null, code: null, error: null, where: 'a WhatsApp window on this PC' })
  if (s.client) { const old = s.client; s.client = null; await release(old) }
  freeProfile(key)
  let page, own = null
  // Shown in a window of its own for the sign-in; hidden again afterwards.
  const exe = findBrowserExecutable()
  if (!exe) throw new Error('Adal Browser is not on this PC yet')
  const { default: puppeteer } = await import('puppeteer-core').catch(() => import('puppeteer'))
  try {
    own = await puppeteer.launch({ executablePath: exe, headless: headlessHere(), defaultViewport: null,
      userDataDir: path.join(DIR, `session-${key}`), args: ['--no-first-run', '--no-default-browser-check', '--window-size=1100,800'] })
    page = (await own.pages())[0] || await own.newPage()
  } catch (e) {
    console.warn(`[whatsapp ${key}] its window did not open:`, e.message)
    setState(key, { status: 'off', error: 'WhatsApp\'s window did not open. Press again.' })
    return s.state
  }
  await page.setUserAgent(realUserAgent(exe)).catch(() => {})
  await page.goto('https://web.whatsapp.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
  await page.bringToFront().catch(() => {})
  clearInterval(webWatch.get(key))
  const started = Date.now()
  const closeIt = () => own.close().catch(() => {})
  const t = setInterval(async () => {
    try {
      if (page.isClosed() || Date.now() - started > 10 * 60 * 1000) {
        clearInterval(t); webWatch.delete(key); await closeIt()
        if (session(key).state.status === 'web') setState(key, { status: 'off', error: page.isClosed() ? 'The WhatsApp window was closed before signing in' : 'Not signed in within 10 minutes' })
        return
      }
      // Signed in: the chat list shows, or (WhatsApp renames its page's parts)
      // it has saved who is signed in and no QR is left.
      const on = await page.evaluate(() => !!document.querySelector('#pane-side, #side, [data-testid="chat-list"], [aria-label="Chat list"], [aria-label="Chats"]')
        || (!!localStorage.getItem('last-wid-md') && !document.querySelector('[data-ref], canvas'))).catch(() => false)
      if (!on) return
      clearInterval(t); webWatch.delete(key)
      await new Promise(r => setTimeout(r, 8000)) // let WhatsApp save its keys
      await closeIt()
      setState(key, { status: 'off' })
      await connect(dbRef, key)
    } catch {}
  }, 3000)
  webWatch.set(key, t)
  return s.state
}

/** Signed out from the phone: the only case that needs a new scan — say so where people look. */
async function signedOutNotice(key) {
  if (!dbRef) return
  const who = key === 'owner' ? '' : await dbRef('users').where('id', Number(key.slice(1))).first('name').then(u => u?.name ? ` (${u.name})` : '').catch(() => '')
  await dbRef('notifications').insert({
    type: 'whatsapp', title: `💬 WhatsApp${who} is no longer linked to the PC`,
    body: 'Tap to link it again: one code, typed in WhatsApp on the phone.',
    created_day: new Date().toISOString().slice(0, 10),
  }).catch(() => {})
  // The phones hear it now (also with Adal Keep swiped away), not at their next look.
  import('./fcmPush.js').then(f => f.pushToPhones(dbRef, { type: 'attention' })).catch(() => {})
}

/** Signs this person's WhatsApp out (their phone's "Linked devices" loses it). */
export async function logout(key = 'owner') {
  const s = session(key)
  const c = s.client; s.client = null
  try { if (c && s.state.status === 'ready') await c.pupPage.evaluate(() => window.require('WAWebSocketModel').Socket.logout()) } catch {}
  await release(c)
  fs.rmSync(path.join(DIR, `session-${key}`), { recursive: true, force: true })
  noteOn(key, false)
  const n = readNote()
  if (n.brave === key) writeNote({ ...n, brave: null }) // the Brave is free for the next one
  setState(key, blank())
}

/**
 * Every 30 s: the accounts that were connected stay connected. One that is off
 * connects again (no QR: it is still signed in); one stuck starting, or that
 * stopped answering while it says ready, starts again.
 */
// Every morning (from 6:00) each account signs in afresh: its hidden window
// starts again with the saved sign-in (no QR), so WhatsApp never goes stale.
const DAILY_FROM = 6
// One WhatsApp for the agency, so ONE hidden browser runs (each is ~700 MB):
// while one account is ready, the others (still signed in on disk) are not
// started — and one left running is stopped. One being linked now (QR, code,
// its own window) is never touched. With none ready, one starts at a time.
function oneAccount() {
  const n = readNote()
  const on = n.on || []
  if (on.length < 2) return on
  // Being linked by a person now (or just pressed Connect): left alone.
  // (A QR nobody scans for 5 minutes — an account its phone unlinked — is not.)
  const busy = (k) => { const st = stateOf(k), ss = session(k)
    if (st.status === 'web') return true
    const recent = ss.startingAt && Date.now() - ss.startingAt < 5 * 60_000
    return recent && (['qr', 'code', 'signing-in', 'starting'].includes(st.status) || !!st.qr || !!st.code) }
  const stop = (k, why) => {
    const s = session(k)
    if (!s.client) return
    console.log(`[whatsapp ${k}] stopped: ${why} (one hidden browser at a time)`)
    const old = s.client; s.client = null; s.startingAt = 0
    setState(k, { status: 'off', qr: null, code: null })
    release(old).catch(() => {})
  }
  const ready = [...new Set([n.brave, ...on].filter(k => k && on.includes(k)))].filter(k => stateOf(k).status === 'ready' && session(k).client)
  // The one most lately ready is the one in use (a newly linked one wins).
  const keep = ready.sort((a, b) => new Date(stateOf(b).since || 0) - new Date(stateOf(a).since || 0))[0]
  if (!keep) {
    // None ready: the one starting goes on; else the next in turn starts —
    // first the one that was in use last (then the others, one at a time).
    const going = on.find(busy)
    if (going) return [going]
    const daily = n.daily || {}
    const order = [...on].sort((a, b) => (b === n.lastReady) - (a === n.lastReady) || String(daily[b] || '').localeCompare(String(daily[a] || '')))
    const s0 = (oneAccount.turn = ((oneAccount.turn ?? -1) + 1) % order.length)
    for (const k of on) if (k !== order[s0]) stop(k, `trying ${order[s0]} instead`)
    return [order[s0]]
  }
  if (n.lastReady !== keep) writeNote({ ...readNote(), lastReady: keep })
  for (const k of on) if (k !== keep && !busy(k)) stop(k, `${keep} is the WhatsApp in use`)
  return [keep, ...on.filter(k => k !== keep && busy(k))]
}

/** The PC can reach WhatsApp: without internet nothing is restarted (WhatsApp reconnects by itself when it is back). */
async function online() {
  const { lookup } = await import('dns/promises')
  return Promise.race([lookup('web.whatsapp.com').then(() => true, () => false), new Promise(r => setTimeout(() => r(false), 8000))])
}

async function keepConnected() {
  if (!whatsappAllowed()) return
  // A page opened ahead for a link nobody made: closed again after WARM_MS.
  const on = readNote().on || []
  for (const [key, s] of sessions) {
    if (on.includes(key) || !s.client || s.state.status === 'ready' || s.state.status === 'web') continue
    if ((s.warmUntil || 0) < Date.now() && !(s.link && Date.now() - s.link.pressedAt < WARM_MS)) {
      console.log(`[whatsapp ${key}] not linked within ${WARM_MS / 60000} minutes — its page is closed`)
      const old = s.client; s.client = null; s.startingAt = 0; s.pairing = false
      setState(key, { status: 'off', qr: null, code: null })
      release(old).catch(() => {})
    }
  }
  if (!(await online())) {
    for (const key of on) if (stateOf(key).status !== 'ready') setState(key, { error: 'No internet on this PC — WhatsApp connects by itself when it is back.' })
    return
  }
  oneAccount().forEach((key, i) => setTimeout(async () => {
    const s = session(key), st = stateOf(key).status
    import('./waWatch.js').then(m => m.noteState(dbRef, key, st, { error: s.state.error || '' })).catch(() => {})   // told when it stays down (ADAL_WA_DROP_NOTICE=0 off)
    const today = new Date().toLocaleDateString('en-CA')
    const n = readNote()
    if (st === 'ready' && s.client && new Date().getHours() >= DAILY_FROM && (n.daily || {})[key] !== today && !Object.values(bulk).some(b => b?.running)) {
      writeNote({ ...n, daily: { ...(n.daily || {}), [key]: today } })
      console.log(`[whatsapp ${key}] the daily fresh sign-in`)
      const old = s.client; s.client = null; s.startingAt = 0; s.bad = 0
      setState(key, { status: 'off' })
      await release(old)
      return connect(dbRef, key).catch(e => console.warn('[whatsapp]', e.message))
    }
    const restart = async (why) => {
      console.warn(`[whatsapp ${key}] ${why} — starting it again`)
      const old = s.client; s.client = null; s.startingAt = 0; s.bad = 0
      setState(key, { status: 'off' })
      await release(old)
      connect(dbRef, key).catch(e => console.warn('[whatsapp]', e.message))
    }
    // Only a code that failed or was cancelled: its page is fine and waits for the next try.
    if ((st === 'off' || st === 'failed') && s.linkOnly && s.client?.pupPage && !s.client.pupPage.isClosed()) return
    if (st === 'off' || st === 'failed') return connect(dbRef, key).catch(e => console.warn('[whatsapp]', e.message))
    // A code just entered: WhatsApp brings the chats (minutes on a slow line) — never cut that short.
    const linking = s.link?.linkedAt && Date.now() - s.link.linkedAt < 10 * 60_000
    if (['starting', 'signing-in'].includes(st) && !linking && Date.now() - new Date(s.state.since).getTime() > 4 * 60_000) return restart('stuck starting')
    if (st !== 'ready' || !s.client) return
    const now = await Promise.race([s.client.getState().catch(() => null), new Promise(r => setTimeout(() => r(null), 20_000))])
    // WhatsApp reconnecting by itself (the line dropped, the PC woke up): given
    // 5 minutes before its browser is started again; a page not answering, 90 s.
    const own = ['TIMEOUT', 'OPENING', 'PAIRING', 'RESUMING', 'SYNCING', 'CONNECTING'].includes(now)
    s.bad = now === 'CONNECTED' ? 0 : (s.bad || 0) + (own ? 1 / 3.3 : 1)
    if (s.bad >= 3) return restart(`not answering (${now})`)
  }, i * 5_000))
}

/** At start: the accounts connected before connect again by themselves (no QR needed). */
export function startWhatsApp(db) {
  dbRef = db
  if (!whatsappAllowed()) return console.log('[whatsapp] off on this copy (test or isolated)')
  const n = readNote()
  // Before accounts.json: the one account in Adal Keep's Brave.
  if (!n.on?.length && fs.existsSync(path.join(BACKEND, 'data', 'whatsapp-on'))) { n.brave ||= 'owner'; n.on = ['owner']; writeNote(n) }
  import('./waWatch.js').then(async m => { for (const f of fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(x => /^bulk-.*\.json$/.test(x)) : []) await m.interruptedBulk(db, path.join(DIR, f)) }).catch(() => {})   // a send cut by the last restart is told once
  setTimeout(() => keepConnected().catch(e => console.warn('[whatsapp]', e.message)), 10_000)
  setInterval(() => keepConnected().catch(e => console.warn('[whatsapp]', e.message)), 30_000).unref?.()
  setInterval(() => closeChosenSends().catch(() => {}), 30 * 60_000).unref?.()
}

// ---- Agents Adal gives an agency (Adal Keep Admin): how many, and which ----
const LIMIT = 'whatsapp_agent_limit'
const numberOf = (chatId) => String(chatId || '').replace(/@.*$/, '')
const chatOf = (number) => `${String(number || '').replace(/\D/g, '')}@c.us`

/** How many agents this agency's plan allows; null: as many as it wants. */
export async function agentLimit(db) {
  const row = await db('settings').where('key', LIMIT).first().catch(() => null)
  return row?.value ? Number(row.value) : null
}
export async function setAgentLimit(db, limit) {
  const value = Number(limit) > 0 ? String(Math.floor(Number(limit))) : ''
  if (!(await db('settings').where('key', LIMIT).update({ value }))) await db('settings').insert({ key: LIMIT, value })
  return agentLimit(db)
}
/** Throws when the plan has no room for one more. */
export async function roomForAgent(db) {
  const limit = await agentLimit(db)
  if (limit === null) return
  const [{ n }] = await db('whatsapp_agents').where('active', 1).count({ n: '*' })
  if (Number(n) >= limit) throw new Error(`Your plan has ${limit} agent${limit === 1 ? '' : 's'}. Ask Adal for more.`)
}

/** Every active agent of this agency, for Adal: name, number, office and CV templates. */
export async function agentList(db) {
  const rows = await db('whatsapp_agents').where('active', 1).orderBy('name').catch(() => [])
  const names = new Map((await db('cv_templates').select('id', 'name').catch(() => [])).map(t => [t.id, t.name]))
  return rows.map(agentRow).map(a => ({
    name: a.name, number: numberOf(a.chat_id), office: a.musaned_office || '', owner: a.user_key || '',
    templates: a.template_ids.filter(id => names.has(id)).map(id => ({ id, name: names.get(id) })),
  }))
}

/** A template from another agency: the one of that name here, or a new copy. */
export async function giveTemplate(db, t) {
  const name = String(t?.name || '').trim().toUpperCase()
  if (!name || !t.html_content) throw new Error('That CV template has no content online yet.')
  // Its header picture (from Adal's collection): saved here like any CV header.
  let header_path = null
  if (t.header?.data) {
    const { SAFE_STORAGE_DIR } = await import('./docPipeline.js')
    const ext = /^(png|jpe?g|webp)$/i.test(t.header.ext || '') ? t.header.ext.toLowerCase() : 'png'
    header_path = `cv-header-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
    fs.writeFileSync(path.join(SAFE_STORAGE_DIR, header_path), Buffer.from(t.header.data, 'base64'))
  }
  const had = await db('cv_templates').where('name', name).first()
  if (had) {
    if (header_path && !had.header_path) await db('cv_templates').where('id', had.id).update({ header_path, updated_at: new Date().toISOString() })
    else if (header_path) { const { SAFE_STORAGE_DIR } = await import('./docPipeline.js'); fs.rmSync(path.join(SAFE_STORAGE_DIR, header_path), { force: true }) }
    return had.id
  }
  const at = new Date().toISOString()
  const [id] = await db('cv_templates').insert({
    ...(header_path ? { header_path } : {}),
    name, agency_name: t.agency_name || '', agency_name_ar: t.agency_name_ar || '', salary: t.salary ?? null, currency: t.currency || 'SAR',
    country: t.country || '', contract_years: t.contract_years ?? 2, html_content: t.html_content, css_content: t.css_content || '',
    placeholders: t.placeholders || '[]', source_file: 'from Adal', is_active: true, include_passport: true, passport_h1: 'Passport', passport_include_header: true, created_at: at, updated_at: at,
  })
  return id
}

/** Adal gives this agency an agent, with its CV templates. */
export async function giveAgent(db, { name, number, templates = [] }) {
  const chat_id = chatOf(number)
  if (!String(name || '').trim() || chat_id === '@c.us') throw new Error('The agent needs a name and a number')
  const had = await db('whatsapp_agents').where('chat_id', chat_id).first()
  const at = new Date().toISOString()
  // The room first: a refused agent leaves no templates behind.
  if (!had?.active) await roomForAgent(db)
  const ids = []
  for (const t of templates) ids.push(await giveTemplate(db, t))
  if (had) {
    await db('whatsapp_agents').where('id', had.id).update({ active: 1, template_ids: JSON.stringify([...new Set([...parseIds(had.template_ids), ...ids])]), updated_at: at })
  } else {
    await db('whatsapp_agents').insert({ name: String(name).trim().slice(0, 120), chat_id, template_ids: JSON.stringify(ids), active: 1, user_key: readNote().brave || 'owner', created_at: at, updated_at: at })
  }
  return agentList(db)
}

/** Adal takes an agent back: it stops being offered, its history stays. */
export async function takeAgent(db, number) {
  await db('whatsapp_agents').where('chat_id', chatOf(number)).update({ active: 0, updated_at: new Date().toISOString() })
  return agentList(db)
}

/** Everyone's connection, for Settings (who is connected on this agency). */
export const allStates = () => [...sessions.entries()].map(([key, s]) => ({ key, ...s.state, qr: undefined, code: undefined }))

/**
 * Two fixes for WhatsApp's newer pages (harmless once the library catches up):
 *  - message ids dropped the `_serialized` text the library reads everywhere
 *    (send, find, delete); their toString() is the same text — put it back;
 *  - a prepared file is a WhatsApp model whose inner links (parent,
 *    collection …) the library copies into the new message, and WhatsApp then
 *    cannot tell who sends it ("Data passed to getter must include an id") —
 *    hand over the file's plain data instead.
 */
async function shim(c) {
  await c.pupPage?.evaluate(() => {
    const K = window.require('WAWebMsgKey')
    if (K?.prototype && !('_serialized' in K.prototype)) {
      Object.defineProperty(K.prototype, '_serialized', { configurable: true, get() { return this.toString() } })
    }
    const W = window.WWebJS
    if (W?.processMediaData && !W.__plainMedia) {
      const orig = W.processMediaData
      W.processMediaData = async (...a) => {
        const r = await orig(...a)
        if (!r || typeof r.toJSON !== 'function') return r
        const plain = { ...r.toJSON() }
        for (const k of ['caption', 'clientUrl', 'deprecatedMms3Url', 'uploadhash', 'streamingSidecar', 'mediaHandle']) if (r[k] !== undefined) plain[k] = r[k]
        return plain
      }
      W.__plainMedia = true
    }
  }).catch(() => {})
}

/** A sent message's id as text ("true_<chat>_<id>_out") — WhatsApp's newer ids reach Node without it. */
export function msgIdOf(msg) {
  const id = msg?.id
  if (!id) return null
  if (typeof id === 'string') return id
  if (id._serialized) return id._serialized
  const remote = typeof id.remote === 'string' ? id.remote : id.remote?._serialized
  if (!remote || !id.id) return null
  return `${!!id.fromMe}_${remote}_${id.id}${id.self ? `_${id.self}` : ''}`
}

const ready = (key) => {
  const s = session(key)
  if (!s.client || s.state.status !== 'ready') throw new Error('Your WhatsApp is not connected — Settings → Integrations → WhatsApp')
  return s.client
}

/** The connected WhatsApp, ready to send (services/waProfile.js); throws in plain words when it is not connected. */
export async function clientFor(key) { const c = ready(key); await shim(c); return c }

/** Chats to pick an agent from (newest first) — names only, read straight from WhatsApp's list. */
export async function listChats(key) {
  const rows = await ready(key).pupPage.evaluate(() => window.require('WAWebCollections').Chat.getModelsArray().map(c => ({
    id: c.id?._serialized, server: c.id?.server,
    name: c.formattedTitle || c.name || c.contact?.name || c.contact?.pushname || c.id?.user || '',
    at: Number(c.t) || 0,
  })))
  return rows.filter(c => c.id && c.server !== 'newsletter' && c.server !== 'broadcast')
    .sort((a, b) => b.at - a.at).slice(0, 400)
    .map(c => ({ id: c.id, name: c.name, group: c.server === 'g.us', at: c.at }))
}

// ── Messages, from this PC or the phone (2026-12-01, the owner: "send, edit and delete messages from the phone") ──
// The phone reaches these through its live link to the PC (the same routes as the PC's own page). Off: ADAL_WA_MESSAGES=0.
const messagesOn = () => process.env.ADAL_WA_MESSAGES !== '0'
const needMessages = () => { if (!messagesOn()) throw Object.assign(new Error('Messages are switched off on this PC (ADAL_WA_MESSAGES=0)'), { status: 404 }) }
const chatId = (id) => { const v = String(id || ''); if (!/^[\w.+-]+@(c|g)\.us$/.test(v)) throw Object.assign(new Error('Not a chat'), { status: 400 }); return v }
const msgView = (m) => ({ id: msgIdOf(m), text: m.body || '', mine: !!m.fromMe, at: Number(m.timestamp) || 0, type: m.type || 'chat', media: !!m.hasMedia })
async function ownMessage(key, id) {
  const m = await ready(key).getMessageById(String(id || ''))
  if (!m) throw Object.assign(new Error('That message is not on this WhatsApp any more'), { status: 404 })
  if (!m.fromMe) throw Object.assign(new Error('Only your own messages can be changed'), { status: 403 })
  return m
}
/** One chat's newest messages, oldest first. */
export async function chatMessages(key, id, limit = 40) {
  needMessages()
  const chat = await ready(key).getChatById(chatId(id))
  const list = await chat.fetchMessages({ limit: Math.min(Math.max(Number(limit) || 40, 1), 200) })
  return { id: chatId(id), name: chat.name || '', messages: list.map(msgView) }
}
/** View-only ("Open until" passed, services/openClock.js): nothing is sent, by a person or by itself. */
async function notViewOnly(db = null) {
  const C = await import('./openClock.js')
  if (C.viewOnlyNow(db)) throw Object.assign(new Error(C.VIEW_ONLY_ERROR), { status: 403, view_only: true })
}
/** A text message to a chat. */
export async function sendText(key, id, text) {
  await notViewOnly()
  needMessages()
  const t = String(text ?? '').trim()
  if (!t) throw Object.assign(new Error('Type a message first'), { status: 400 })
  if (t.length > 4000) throw Object.assign(new Error('That message is too long (4,000 letters at most)'), { status: 400 })
  return msgView(await ready(key).sendMessage(chatId(id), t))
}
/** Your own message changed (WhatsApp allows it for about 15 minutes after sending). */
export async function editText(key, id, text) {
  needMessages()
  const t = String(text ?? '').trim()
  if (!t) throw Object.assign(new Error('Type the new text'), { status: 400 })
  const done = await (await ownMessage(key, id)).edit(t)
  if (!done) throw Object.assign(new Error('WhatsApp did not change it — a message can be edited only for about 15 minutes after it was sent'), { status: 409 })
  return msgView(done)
}
/** Your own message deleted — for everyone, or only on this WhatsApp. */
export async function deleteText(key, id, { everyone = true } = {}) {
  needMessages()
  await (await ownMessage(key, id)).delete(!!everyone)
  return { ok: true, everyone: !!everyone }
}

/** One number → its chat id (when the agent is not in the chat list yet). */
export async function chatForNumber(key, number) {
  const digits = String(number || '').replace(/\D/g, '')
  if (digits.length < 8) throw new Error('Type the full number with the country code (966…)')
  const id = await ready(key).getNumberId(digits)
  if (!id) throw new Error('That number is not on WhatsApp')
  return id._serialized
}

const parseIds = (v) => { try { return (JSON.parse(v || '[]') || []).map(Number).filter(Boolean) } catch { return [] } }
export const agentRow = (a) => a && ({ ...a, template_ids: parseIds(a.template_ids), active: !!a.active })
/** The agency's agents: one WhatsApp for everybody, so every agent (whoever added it). */
export function agentsOf(db) {
  return db('whatsapp_agents')
}

/** Her CV with this template: the newest one already made (file still there, made after her last change), else a new one. */
/** Her newest self video on file (field "Self Video"), or null. */
export async function selfVideo(db, profileId) {
  const f = await db('profile_fields').join('files', 'files.profile_field_id', 'profile_fields.id')
    .where('profile_fields.profile_id', profileId).where('profile_fields.name', 'like', 'Self Video%')
    .where(q => q.where('files.mimetype', 'like', 'video/%').orWhere('files.path', 'like', '%.mp4').orWhere('files.path', 'like', '%.mov').orWhere('files.path', 'like', '%.3gp').orWhere('files.path', 'like', '%.webm').orWhere('files.path', 'like', '%.mkv').orWhere('files.path', 'like', '%.m4v'))
    .orderBy('files.id', 'desc').first('files.path', 'files.original_name', 'files.size').catch(() => null)
  if (!f) return null
  const { resolveStoredPath } = await import('./cvRender.js')
  const abs = resolveStoredPath(f.path)
  if (!abs || !fs.existsSync(abs)) return null
  return { path: abs, name: f.original_name || path.basename(abs), size: fs.statSync(abs).size }
}

export async function cvFor(db, p, tid) {
  const old = await db('generated_cvs').where({ profile_id: p.id, template_id: tid }).orderBy('id', 'desc').first().catch(() => null)
  if (old?.pdf_path && new Date(old.created_at) >= new Date(p.updated_at || 0)) {
    const full = path.join(BACKEND, 'data', 'SafeStorage', path.basename(old.pdf_path))
    if (fs.existsSync(full)) {
      const slug = (s, n) => String(s || '').replace(/[^A-Za-z0-9]+/g, '_').slice(0, n)
      const t = await db('cv_templates').where('id', tid).first('name')
      return { path: full, original_name: `${slug(p.full_name || 'profile', 40)}_${slug(t?.name || 'CV', 30)}.pdf` }
    }
  }
  const t = await db('cv_templates').where('id', tid).first()
  if (!t) throw new Error(`Template ${tid} was deleted`)
  const { generateCvFile } = await import('../routes/cv.js')
  return generateCvFile(db, p, t, {}, 'whatsapp')
}

/** This WhatsApp as a way to send one file (services/waSend.js). Throws when it is not connected. */
export async function agencyTransport(key) {
  const c = ready(key)
  const { default: wweb } = await import('whatsapp-web.js')
  return {
    key, label: 'the agency\'s WhatsApp',
    async send(chatId, f) {
      await shim(c)
      const media = wweb.MessageMedia.fromFilePath(f.path)
      if (f.name) media.filename = f.name
      return msgIdOf(await c.sendMessage(chatId, media, { sendMediaAsDocument: f.asFile !== false, caption: f.caption || '' }))
    },
  }
}

/** Of these profiles, the ones in the Profiles page's Waiting tab (routes/automations.js). */
export async function waitingOnly(db, ids) {
  const { waitingIds } = await import('../routes/automations.js')
  return waitingIds(db, ids)
}

/** Who sent it and from which PC (migration 069's columns, when they are there). */
async function whoRow(db, by, from) {
  const { rowFor } = await import('./waRecords.js')
  return rowFor(db, {}, { sent_by: by || null, sent_from: from || null })
}

/**
 * Sends her CV to this person's chosen agents (none chosen → all of them),
 * each with its own template(s). Returns one line per agent and template.
 */
// ADAL_WA_FAST=0 brings the old way back. Where a CV send's time went (the code): a "person's pace" pause of 1.5-3 s after EVERY message
// (also the last one, and one per template), the PDF drawn only when its first message came (a template after a template, each
// waiting for the one before), and the file read and base64-encoded again for every agent. Now: no pause after the last message; a
// short pause (0.4-1.0 s) between different chats, the long one only between messages to the SAME chat; every template's PDF drawn
// at once at the start; the file encoded once per template. Photos and PDFs are never resized or recompressed.
export const waFast = () => process.env.ADAL_WA_FAST !== '0'

// No double sends (review 2026-12-02, ADAL_WA_NO_DOUBLE=0 off): two sends of the same CV to the same agent at the same moment (a double click,
// the phone and the PC, a bulk beside a single) both saw "not sent yet" and both sent. A send in flight is now known in this process, and
// a send that WhatsApp accepted but whose record could not be written (the database busy) is written again, then said out loud.
export const noDoubleOn = () => process.env.ADAL_WA_NO_DOUBLE !== '0'
const inFlight = new Set()
export const _inFlightForTests = inFlight
export async function recordSend(db, row, tries = 4, wait = 400) {
  let last
  for (let i = 0; i < (noDoubleOn() ? tries : 1); i++) {
    try { await db('whatsapp_sends').insert(row); return true } catch (e) { last = e; if (i < tries - 1) await new Promise(r => setTimeout(r, wait * (i + 1))) }
  }
  console.error(`[whatsapp] sent (${row.status}) but NOT recorded — profile ${row.profile_id} agent ${row.agent_id}: ${last?.message}`)
  if (!noDoubleOn()) throw last
  return false
}
/** The pause after a message, in ms: `same` = the next message goes to the same chat, `last` = nothing follows. */
export const sendPace = (fast, { same = false, last = false } = {}, rnd = Math.random) =>
  !fast ? 1500 + rnd() * 1500 : last ? 0 : same ? 1500 + rnd() * 1500 : 400 + rnd() * 600
/** Starts the work for every key at once; { key: promise }. A failure stays in its own promise (the send that needs it reports it). */
export function prerender(keys, make) {
  const m = new Map()
  for (const k of keys) { const pr = Promise.resolve().then(() => make(k)); pr.catch(() => {}); m.set(k, pr) }
  return m
}

export async function sendCV(db, key, profileId, agentIds, by = '', from = '') {
  await notViewOnly(db)
  const c = ready(key)
  await shim(c) // also after WhatsApp reloaded its page
  const { default: wweb } = await import('whatsapp-web.js')
  const p = await db('profiles').where('id', profileId).first()
  if (!p) throw new Error('Profile not found')
  if (p.chosen_at) throw new Error(`${p.full_name} is already chosen on Musaned`)
  // Only from the Waiting tab: on Musaned, nobody chose her yet (asked on 2026-11-19).
  if (!(await waitingOnly(db, [p.id])).has(p.id)) throw new Error(`${p.full_name} is not in Waiting (added to Musaned, not chosen yet): only those CVs go to agents on WhatsApp`)
  let q = agentsOf(db, key).andWhere('active', 1)
  if (agentIds?.length) q = q.whereIn('id', agentIds)
  const agents = (await q).map(agentRow)
  if (!agents.length) throw new Error('You have no WhatsApp agents yet — add them in Settings → Integrations → WhatsApp')
  const made = new Map() // one PDF per template, shared by the agents that use it
  const fast = waFast()
  const encoded = new Map()   // template id -> the media, read and encoded once
  if (fast) {
    // every template the sends below will need, drawn at the same time (the ones already sent are not drawn again)
    const sentBefore = new Set((await db('whatsapp_sends').where({ profile_id: p.id, status: 'sent' }).select('agent_id', 'template_id')).map(r => `${r.agent_id}|${r.template_id}`))
    const firstTpl = a0 => a0.template_ids.length ? a0.template_ids : [null]
    const need = new Set()
    for (const a0 of agents) for (const t0 of firstTpl(a0)) if (t0 && !sentBefore.has(`${a0.id}|${t0}`)) need.add(t0)
    for (const [t0, pr] of prerender([...need], (t) => cvFor(db, p, t))) made.set(t0, pr)
  }
  const video = await selfVideo(db, p.id)
  // She has worked abroad before: the agents want to see her, so her self video must go too.
  if (!video && /^s*have/i.test(p.work_experience || '')) throw Object.assign(new Error(`${p.full_name} has experience: upload her self video first (Self Video on her profile) — it is sent with her CV`), { status: 400 })
  const out = []
  for (const a of agents) {
    const tids = a.template_ids.length ? a.template_ids : [(await db('cv_templates').where('is_active', 1).orderBy('id').first('id'))?.id].filter(Boolean)
    if (!tids.length) { out.push({ agent: a.name, ok: false, error: 'No CV template' }); continue }
    for (const tid of tids) {
      const already = await db('whatsapp_sends').where({ profile_id: p.id, agent_id: a.id, template_id: tid, status: 'sent' }).first()
      if (already) { out.push({ agent: a.name, template_id: tid, ok: true, already: true }); continue }
      const lock = `${p.id}|${a.id}|${tid}`
      if (noDoubleOn()) {
        if (inFlight.has(lock)) { out.push({ agent: a.name, template_id: tid, ok: true, already: true, note: 'it is being sent right now' }); continue }
        inFlight.add(lock)
      }
      const row = { profile_id: p.id, agent_id: a.id, template_id: tid, chat_id: a.chat_id, user_key: key, sent_at: new Date().toISOString(), ...await whoRow(db, by, from).catch(() => ({})) }
      try {
        if (!made.has(tid)) made.set(tid, cvFor(db, p, tid))
        const f = await made.get(tid)
        let media = fast ? encoded.get(tid) : null
        if (!media) { media = wweb.MessageMedia.fromFilePath(f.path); media.filename = f.original_name; if (fast) encoded.set(tid, media) }
        const msg = await c.sendMessage(a.chat_id, media, { sendMediaAsDocument: true, caption: await (await import('./waAgentPage.js')).captionFor(db, a, `${p.full_name}${p.passport_number ? ' · ' + p.passport_number : ''}`) })
        const saved = await recordSend(db, { ...row, message_id: msgIdOf(msg), status: 'sent' })
        out.push({ agent: a.name, template_id: tid, ok: true, ...(saved ? {} : { warning: 'sent, but the record could not be saved' }) })
      } catch (e) {
        await recordSend(db, { ...row, status: 'failed', error: String(e?.message || e).slice(0, 300) }).catch(() => {})
        out.push({ agent: a.name, template_id: tid, ok: false, error: String(e?.message || e) })
      } finally { inFlight.delete(lock) }
      { const lastOne = tid === tids[tids.length - 1]; const more = fast && lastOne && !video && agents[agents.length - 1] === a; const ms = sendPace(fast, { same: !lastOne, last: more }); if (ms) await new Promise(r => setTimeout(r, ms)) }   // a person's pace
    }
    // Her self video goes with her CV, once per agent (taken back with it when she is chosen).
    // (Also when her CV went before without it.)
    const videoSent = video && await db('whatsapp_sends').where({ profile_id: p.id, agent_id: a.id, status: 'sent' }).whereNull('template_id').first().catch(() => null)
    if (video && !videoSent && out.some(o => o.agent === a.name && o.ok)) {
      const vrow = { profile_id: p.id, agent_id: a.id, template_id: null, chat_id: a.chat_id, user_key: key, sent_at: new Date().toISOString(), ...await whoRow(db, by, from) }
      try {
        const media = wweb.MessageMedia.fromFilePath(video.path)
        media.filename = video.name
        // WhatsApp plays a video up to ~16 MB; a bigger one goes as a file.
        const msg = await c.sendMessage(a.chat_id, media, { sendMediaAsDocument: video.size > 16 * 1024 * 1024, caption: `🎥 ${p.full_name}` })
        await db('whatsapp_sends').insert({ ...vrow, message_id: msgIdOf(msg), status: 'sent' })
        out.push({ agent: a.name, video: true, ok: true })
      } catch (e) {
        // (the record of a video that did not go: before, only the answer to this click knew)
        if (noDoubleOn()) await recordSend(db, { ...vrow, status: 'failed', error: `video: ${String(e?.message || e)}`.slice(0, 300) }).catch(() => {})
        out.push({ agent: a.name, video: true, ok: false, error: `video: ${String(e?.message || e)}` })
      }
      { const ms = sendPace(fast, { last: agents[agents.length - 1] === a }); if (ms) await new Promise(r => setTimeout(r, ms)) }
    }
  }
  if (by) console.log(`[whatsapp ${key}] ${p.full_name}: CV sent by ${by} to ${out.filter(o => o.ok && !o.already).length} chat(s)`)
  return out
}

/** Many profiles at once (CVs → WhatsApp), in the background; `bulk[key]` tells how far. */
export const bulk = {}
/**
 * Many CVs to many agents. A send started while one is still going waits its
 * turn (other girls to other agents, one after another — asked on 2026-11-18).
 */
export function sendMany(db, key, profileIds, agentIds, by = '', from = '') {
  ready(key)
  const job = { ids: profileIds, agents: agentIds, by, from }
  if (bulk[key]?.running) {
    const b = bulk[key]
    b.jobs.push(job)
    b.total += profileIds.length
    return b
  }
  const b = bulk[key] = { running: true, total: profileIds.length, done: 0, sent: 0, failed: 0, current: '', errors: [], jobs: [job] }
  const BULK_FILE = path.join(DIR, `bulk-${key}.json`)
  const left = () => [...(b.jobs.flatMap(j => j.ids)), ...(b.cur?.slice(b.curAt) || [])]
  const keep = () => { import('./waWatch.js').then(m => m.saveBulk(BULK_FILE, { key, remaining: left(), by, from })).catch(() => {}) }
  ;(async () => {
    while (b.jobs.length) {
      const { ids, agents, by, from } = b.jobs.shift()
      b.cur = ids; b.curAt = 0; keep()
      for (const id of ids) {
        let name = ''
        try {
          name = (await db('profiles').where('id', id).first('full_name'))?.full_name || ''
          b.current = name
          const r = await sendCV(db, key, id, agents, by, from)
          b.sent += r.filter(x => x.ok && !x.already && !x.video).length
          for (const x of r.filter(x => !x.ok)) { b.failed++; b.errors.push(`${name}: ${x.agent} — ${x.error}`) }
        } catch (e) { b.failed++; b.errors.push(`${name}: ${e.message}`) }
        b.done++; b.curAt++; keep()
      }
    }
    import('./waWatch.js').then(m => m.clearBulk(BULK_FILE)).catch(() => {})
    b.running = false; b.current = ''; b.finished_at = new Date().toISOString()
  })()
  return b
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim()
/** The agent whose Musaned office name matches the office that chose her. */
export function officeMatches(agentOffice, musanedPro) {
  const a = norm(agentOffice), b = norm(musanedPro)
  if (!a || !b) return false
  return a === b || b.includes(a) || a.includes(b)
}

/**
 * Musaned says she was chosen (by `musanedPro`): the matching agent's sends
 * become "chosen here"; the others are deleted for everyone, or answered
 * "Selected" when too old to delete — each from the WhatsApp that sent it.
 * Works later too (that WhatsApp off now → done when it is back).
 */
export async function onChosen(db, profileId, { clientOf = null } = {}) {
  db ||= dbRef
  if (!db) return
  const p = await db('profiles').where('id', profileId).first('id', 'full_name', 'musaned_pro', 'chosen_at')
  if (!p?.chosen_at) return
  const open = await db('whatsapp_sends').where({ profile_id: p.id, status: 'sent' })
  if (!open.length) return
  const agents = new Map((await db('whatsapp_agents')).map(a => [a.id, a]))
  const brave = readNote().brave || 'owner'
  const now = new Date().toISOString()
  for (const s of open) {
    const a = agents.get(s.agent_id)
    if (a && officeMatches(a.musaned_office, p.musaned_pro)) {
      await db('whatsapp_sends').where('id', s.id).update({ status: 'chosen_here', closed_at: now })
      continue
    }
    // (clientOf: a test hands its own WhatsApp.)
    const ses = clientOf ? null : sessions.get(s.user_key || brave)
    const client = clientOf ? clientOf(s.user_key || brave) : (ses?.client && ses.state.status === 'ready' ? ses.client : null)
    if (!client) continue // later, when that WhatsApp is back
    await shim(client)
    try {
      const r = await takeBack(client, s.message_id)
      if (r === 'deleted') {
        await db('whatsapp_sends').where('id', s.id).update({ status: 'withdrawn', closed_at: now, error: null })
      } else {
        // Too old to delete (or a chat that does not allow it): say so under her CV.
        const text = '🔴 SELECTED — no longer available / تم اختيارها'
        if (r === 'kept') await client.sendMessage(s.chat_id, text, { quotedMessageId: s.message_id })
        else await client.sendMessage(s.chat_id, `🔴 SELECTED — ${p.full_name} is no longer available / تم اختيارها`)
        await db('whatsapp_sends').where('id', s.id).update({ status: 'marked', closed_at: now, error: null })
      }
    } catch (e) {
      await db('whatsapp_sends').where('id', s.id).update({ error: String(e?.message || e).slice(0, 300) })
    }
  }
}

/**
 * Deletes a sent CV for everyone when WhatsApp still allows it (it knows its
 * own time limit). 'deleted' · 'kept' (still there, too old) · 'missing'.
 */
async function takeBack(client, messageId) {
  if (!messageId) return 'missing'
  return client.pupPage.evaluate(async (id) => {
    const C = window.require('WAWebCollections')
    const msg = C.Msg.get(id) || (await C.Msg.getMessagesById([id]))?.messages?.[0]
    if (!msg || msg.type === 'revoked') return msg ? 'deleted' : 'missing'
    const chat = C.Chat.get(msg.id.remote) || (await C.Chat.find(msg.id.remote))
    if (!chat || !window.require('WAWebMsgActionCapability').canSenderRevokeMsg(msg)) return 'kept'
    await window.require('WAWebCmd').Cmd.sendRevokeMsgs(chat, { list: [msg], type: 'message' }, { clearMedia: true })
    return 'deleted'
  }, messageId)
}

/** Chosen girls whose CVs are still out at other agents (a WhatsApp was off). */
export async function closeChosenSends(db) {
  db ||= dbRef
  if (!db || ![...sessions.values()].some(s => s.state.status === 'ready')) return
  const rows = await db('whatsapp_sends').join('profiles', 'profiles.id', 'whatsapp_sends.profile_id')
    .where('whatsapp_sends.status', 'sent').whereNotNull('profiles.chosen_at').distinct('profiles.id as id').catch(() => [])
  for (const r of rows) await onChosen(db, r.id).catch(e => console.warn('[whatsapp]', e.message))
}

/** Her sends, for the profile page. */
export async function sendsOf(db, profileId) {
  return db('whatsapp_sends').leftJoin('whatsapp_agents', 'whatsapp_agents.id', 'whatsapp_sends.agent_id')
    .leftJoin('cv_templates', 'cv_templates.id', 'whatsapp_sends.template_id')
    .where('whatsapp_sends.profile_id', profileId).orderBy('whatsapp_sends.id', 'desc')
    .select('whatsapp_sends.*', 'whatsapp_agents.name as agent_name', 'cv_templates.name as template_name')
}

/**
 * CVs → WhatsApp: everyone in Waiting (on Musaned, not chosen yet) who has a
 * CV, with where her CV is out now. A chosen one leaves the list.
 */
export async function available(db, key) {
  const hasDeleted = await db.schema.hasColumn('profiles', 'deleted_at')
  let q = db('profiles').whereNull('chosen_at')
  if (hasDeleted) q = q.whereNull('deleted_at')
  let rows = await q.whereExists(function () {
    this.select(db.raw(1)).from('profile_fields').join('files', 'files.profile_field_id', 'profile_fields.id')
      .whereRaw('profile_fields.profile_id = profiles.id').andWhere('profile_fields.name', 'CV')
  }).select('id', 'full_name', 'passport_number', 'updated_at').orderBy('id', 'desc')
  // Only the Waiting tab's girls (on Musaned, not chosen yet) may be sent.
  const waiting = await waitingOnly(db, rows.map(r => r.id))
  rows = rows.filter(r => waiting.has(r.id))
  const sends = await db('whatsapp_sends').leftJoin('whatsapp_agents', 'whatsapp_agents.id', 'whatsapp_sends.agent_id')
    .whereIn('whatsapp_sends.profile_id', rows.map(r => r.id)).whereIn('whatsapp_sends.status', ['sent', 'failed'])
    .select('whatsapp_sends.profile_id', 'whatsapp_sends.status', 'whatsapp_sends.sent_at', 'whatsapp_sends.user_key', 'whatsapp_agents.name as agent_name')
  const by = new Map()
  for (const s of sends) { if (!by.has(s.profile_id)) by.set(s.profile_id, []); by.get(s.profile_id).push(s) }
  const brave = readNote().brave || 'owner'
  return rows.map(r => {
    const mine = by.get(r.id) || []
    const out = mine.filter(s => s.status === 'sent')
    return {
      ...r,
      sent_to: [...new Set(out.map(s => s.agent_name).filter(Boolean))],
      sent_by_me: out.some(s => (s.user_key || brave) === key),
      failed: !out.length && mine.some(s => s.status === 'failed'),
      last_sent: out.map(s => s.sent_at).sort().pop() || null,
    }
  })
}

/**
 * A message to many (the profiles picked on the list), each from this
 * person's WhatsApp: to her own phone or to her broker's. The text can say
 * who she is and who selected her: {name}, {selected_by} (the office that
 * chose her on Musaned, or the employer), {passport}. A voice note goes too
 * when one was recorded. In the background; `notices[key]` tells how far.
 */
export const notices = {}
export const ethiopianNumber = (v) => {
  const d = String(v || '').replace(/\D/g, '')
  if (/^2519\d{8}$|^2517\d{8}$/.test(d)) return d
  if (/^0[97]\d{8}$/.test(d)) return `251${d.slice(1)}`
  if (/^[97]\d{8}$/.test(d)) return `251${d}`
  return d.length >= 11 ? d : ''
}
export const fillNotice = (text, p, broker = null) => String(text || '')
  .replace(/\{name\}/gi, p.full_name || '')
  .replace(/\{selected_by\}/gi, p.musaned_pro || p.employer_name || '—')
  .replace(/\{passport\}/gi, p.passport_number || '')
  .replace(/\{broker\}/gi, broker?.name || '')
/**
 * The agent she was chosen from: the WhatsApp agent whose CV of her was
 * chosen (else the one whose Musaned office chose her) — its chat, and her
 * CV message there to answer under.
 */
export async function chosenAgentOf(db, p) {
  const s = await db('whatsapp_sends').where({ profile_id: p.id, status: 'chosen_here' }).orderBy('id', 'desc').first().catch(() => null)
  if (s) {
    const a = await db('whatsapp_agents').where('id', s.agent_id).first().catch(() => null)
    return { chat: s.chat_id || a?.chat_id, name: a?.name || '', quote: s.message_id || null }
  }
  if (!p.musaned_pro) return null
  const a = (await db('whatsapp_agents')).find(x => officeMatches(x.musaned_office, p.musaned_pro))
  if (!a) return null
  const sent = await db('whatsapp_sends').where({ profile_id: p.id, agent_id: a.id }).whereNotNull('message_id').orderBy('id', 'desc').first().catch(() => null)
  return { chat: a.chat_id, name: a.name, quote: sent?.message_id || null }
}
const herLines = (p) => [p.full_name && `👤 ${p.full_name}`, p.passport_number && `🛂 ${p.passport_number}`].filter(Boolean).join('\n')

const noticeLog = (e) => { import('./waNoticeLog.js').then(m => m.logNotice(e)).catch(() => {}) }   // a record of each notice (ADAL_WA_NOTICE_LOG=0 off)
export function notifyMany(db, key, { profileIds = [], to = 'agent', text = '', audio = null } = {}, by = '') {
  if (notices[key]?.running) throw new Error('Still sending the last message — wait until it finishes')
  const c = ready(key)
  if (!String(text).trim() && !audio?.data) throw new Error('Write the message or record a voice note')
  const n = notices[key] = { running: true, total: profileIds.length, done: 0, sent: 0, failed: 0, current: '', errors: [] }
  ;(async () => {
    const { default: wweb } = await import('whatsapp-web.js')
    const voice = audio?.data ? new wweb.MessageMedia(audio.mime || 'audio/ogg; codecs=opus', String(audio.data).replace(/^data:[^,]+,/, ''), 'voice.ogg') : null
    const asVoice = !!voice && /ogg/i.test(audio.mime || '')
    for (const id of profileIds) {
      let name = ''
      try {
        const p = await db('profiles').where('id', id).first()
        if (!p) throw new Error('profile not found')
        name = n.current = p.full_name || `#${id}`
        const broker = p.broker_id ? await db('brokers').where('id', p.broker_id).first().catch(() => null) : null
        if (to === 'agent') {
          // Into the chat of the agent who chose her, under her CV there; her name and passport under the message.
          const ag = await chosenAgentOf(db, p)
          if (!ag?.chat) throw new Error(p.musaned_pro ? `no WhatsApp agent for ${p.musaned_pro} (Settings → WhatsApp → its Musaned office)` : 'not chosen through a WhatsApp agent yet')
          const words = [fillNotice(text, p, broker).trim(), herLines(p)].filter(Boolean).join('\n\n')
          const opts = ag.quote ? { quotedMessageId: ag.quote } : {}
          try { await c.sendMessage(ag.chat, words, opts) } catch (e) { if (!ag.quote) throw e; await c.sendMessage(ag.chat, words) }
          if (voice) await c.sendMessage(ag.chat, voice, asVoice ? { sendAudioAsVoice: true } : { sendMediaAsDocument: false })
          n.sent++
          n.done++
          noticeLog({ key, by, to, profile_id: id, name, ok: true, text })
          await new Promise(r => setTimeout(r, 1500 + Math.random() * 1500))
          continue
        }
        const number = ethiopianNumber(to === 'broker' ? (broker?.contact1 || broker?.contact2) : p.phone_number)
        if (!number) throw new Error(to === 'broker' ? 'her broker has no phone number' : 'no phone number')
        const chat = await c.getNumberId(number)
        if (!chat) throw new Error('that number is not on WhatsApp')
        const words = fillNotice(text, p, broker).trim()
        if (words) await c.sendMessage(chat._serialized, words)
        if (voice) await c.sendMessage(chat._serialized, voice, asVoice ? { sendAudioAsVoice: true } : { sendMediaAsDocument: false })
        n.sent++
        noticeLog({ key, by, to, profile_id: id, name, ok: true, text })
      } catch (e) { n.failed++; n.errors.push(`${name || '#' + id}: ${String(e?.message || e)}`); noticeLog({ key, by, to, profile_id: id, name, ok: false, error: String(e?.message || e).slice(0, 200), text }) }
      n.done++
      await new Promise(r => setTimeout(r, 1500 + Math.random() * 1500)) // a person's pace
    }
    n.running = false; n.current = ''; n.finished_at = new Date().toISOString()
    if (by) console.log(`[whatsapp ${key}] message to ${n.sent} of ${n.total} by ${by}`)
  })().catch(e => { n.running = false; n.errors.push(String(e?.message || e)) })
  return n
}
