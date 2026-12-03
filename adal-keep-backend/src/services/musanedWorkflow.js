/**
 * musanedWorkflow.js — Musaned / Tawtheeq → HR Pool → Add Candidate → Pre-check → Details.
 * v16.7 — Photo upload + Passport Issue Date diagnostic + Education retry.
 * v17.1 — diagnoseMusanedPage + viewport crash fix + pre-check try/catch + wired diagnostics.
 * v17.3 — Personal photo: DB-resolved path + modal-aware upload (CONFIRM) + deep disk search.
 * v17.4 — Details: DB fallback for agencyEmail; warn when employeeName missing.
 * v18   — Peer tab detection/reuse (reuse a Musaned tab, never navigate away a
 *         tab on the other portal ⇒ no re-login), paste-style fills instead of
 *         char-by-char typing, and fair-share bandwidth across lane tabs.
 * v19   — Works only in the tab its run owns (worker.js opens it). It never
 *         adopts another tab, so two runs at once cannot meet in one tab.
 */

import fs from 'fs'
import path from 'path'
import os from 'os'
import { fileURLToPath } from 'url'
import {
  reviewMusanedScreen, reviewStageComplete, reviewPreCheckReady,
} from './jev/musanedDecisions.js'
import { pasteText, pasteAndCommit } from './domPaste.js'
import { pasteOn, setAll, waitSign, waitOn, lastKey, noPanel, FIRST_OPTION_IS, LABEL_IN_PAGE, INPUT_IN_PAGE } from './pasteAll.js'
import { isPeerUrl, expectFile, disarmFile, signInTurn, borrowSignIn, toEnglish, typeCodeInto, pressCodeButton, codeBoxUp } from './tabManager.js'
import { newRunTab } from './browser.js'
import { settle, pollFor } from './fastSteps.js'
import { instantOn, screenOf, waitScreen, stillThere } from './instantScreen.js'
import { musanedMissing, personalPhotoFile } from './musanedPreflight.js'

const MUSANED_ROOT    = 'https://tawtheeq.musaned.com.sa/'
const DASHBOARD_URL   = 'https://tawtheeq.musaned.com.sa/dashboard'
const KEYCLOAK_HOST   = 'accounts.wahid.sa'
const STEP_LOG_PREFIX = '[musaned]'
const DEBUG_DIR       = path.join(os.homedir(), '.adal-lmis-debug')
if (!fs.existsSync(DEBUG_DIR)) fs.mkdirSync(DEBUG_DIR, { recursive: true })

const HERE_DIR      = path.dirname(fileURLToPath(import.meta.url))
const PHOTO_MODAL_SELS = '.p-dialog, [role="dialog"], .modal, .p-overlaypanel'
const PHOTO_MODAL_SRC  = 'personal\\s+photo\\s+upload'
const DROPZONE_SRC     = 'click\\s+or\\s+drag\\s+a\\s+personal\\s+photo'

const DEFAULT_TIMEOUT_MS     = 180000
const NAV_TIMEOUT_MS         = 90000
// Musaned's first page: its shell is ~40 KB; 60 s is far more than any line needs. One try, never a second (2026-11-23: 2 × 180 s = a run failed after 307 s).
const FIRST_LOAD_MS          = 60000
const UPLOAD_PROCESS_MS      = 120000
const MODAL_CLOSED_SETTLE_MS = 2000

function formatMusanedDate(dateStr) {
  if (!dateStr) return ''
  const s = String(dateStr).trim()
  if (/^[A-Za-z]+\s+\d{1,2},\s+\d{4}$/.test(s)) return s
  const d = new Date(s)
  if (isNaN(d.getTime())) return s
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
}
function cleanPhone(phone) { return phone ? String(phone).replace(/^(\+?251|0)/, '').replace(/\D/g, '') : '' }
/** Relative phone on Musaned: with Ethiopia's 251 in front. */
export const relativeNumber = (phone) => { const d = cleanPhone(phone); return d ? `251${d}` : '' }
function log(ctx, msg, level = 'info') {
  // Cooperative cancellation — the cancel endpoint flips this run's flag, and
  // the next step log unwinds the workflow so the agent stops immediately.
  if (ctx && typeof ctx.isCancelled === 'function' && ctx.isCancelled()) {
    const e = new Error('Cancelled by user')
    e.cancelled = true
    throw e
  }
  const line = `${STEP_LOG_PREFIX} run=${ctx.runId} profile=${ctx.profileId} :: ${msg}`
  console.log(line)
  if (ctx.onLog) ctx.onLog(level, msg)
}
async function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }
import { fast as fastOn } from './fastSteps.js'
import { timed } from './stepTimes.js'
// One line per step in robots.log (ADAL_STEP_TIMES=0: off): services/stepTimes.js. The functions below are hoisted, so this can sit up here.
export const stepOpenMusaned = timed('Musaned', 'stepOpenMusaned', stepOpenMusaned$raw)
export const stepFillMusanedLogin = timed('Musaned', 'stepFillMusanedLogin', stepFillMusanedLogin$raw)
export const stepClickAgencyCard = timed('Musaned', 'stepClickAgencyCard', stepClickAgencyCard$raw)
export const stepClickGoToDashboard = timed('Musaned', 'stepClickGoToDashboard', stepClickGoToDashboard$raw)
export const stepClickHrPool = timed('Musaned', 'stepClickHrPool', stepClickHrPool$raw)
export const stepClickAddNewCandidate = timed('Musaned', 'stepClickAddNewCandidate', stepClickAddNewCandidate$raw)
export const stepFillCandidatePreCheck = timed('Musaned', 'stepFillCandidatePreCheck', stepFillCandidatePreCheck$raw)
export const stepFillCandidateDetails = timed('Musaned', 'stepFillCandidateDetails', stepFillCandidateDetails$raw)
const cardToDashboard = timed('Musaned', 'cardToDashboard', cardToDashboard$raw)
export const runMusanedWorkflow = timed('Musaned', 'runMusanedWorkflow', runMusanedWorkflow$raw)
/** Musaned's page after a load / sign-in click is ready: Keycloak's sign-in, or its own picker / dashboard. */
const musanedSettled = async (page) => page.url().includes(KEYCLOAK_HOST) || (async () => { const s = await snapshotState(page); return !!(s?.hasAgencyPicker || s?.hasDashboardNav || s?.hasGoToDashboard) })()
const hrPoolLinkThere = (page) => page.evaluate(() => [...document.querySelectorAll('a, button, [role="button"], [role="menuitem"]')].some(e => /\/hr-pool/i.test(e.getAttribute('href') || '') || /^hr\s*pool$/i.test((e.textContent || '').trim())))
const addCandidateThere = (page) => page.evaluate(() => [...document.querySelectorAll('button, a, [role="button"]')].some(el => /add\s+new\s+candidate/i.test((el.textContent || '').trim())))
function applyGlobalTimeouts(page, ctx) {
  try {
    page.setDefaultTimeout(DEFAULT_TIMEOUT_MS)
    page.setDefaultNavigationTimeout(NAV_TIMEOUT_MS)
  } catch (e) { log(ctx, `timeout set failed: ${e.message}`, 'warn') }
}

/**
 * Musaned's Bootstrap sets `:root{scroll-behavior:smooth}`, so scrollIntoView()
 * animates. Coordinates measured right after it are where the element WAS,
 * and the mouse click lands on something else (this is why the "Upload
 * personal photo" click never opened its window). Make scrolling instant in
 * this tab, now and on every page Musaned/Keycloak loads.
 */
export async function disableSmoothScroll(page, ctx) {
  const inject = () => {
    const add = () => {
      if (document.getElementById('adal-no-smooth-scroll')) return
      const s = document.createElement('style')
      s.id = 'adal-no-smooth-scroll'
      s.textContent = 'html,:root,body{scroll-behavior:auto !important}'
      ;(document.head || document.documentElement).appendChild(s)
    }
    if (document.documentElement) add()
    else document.addEventListener('DOMContentLoaded', add)
  }
  try {
    // Each call given 5 s: a tab whose CDP is slow (a Companion's) must not hold the run for the 180-s protocol timeout.
    const within = (p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('no answer in 5 s')), 5000))])
    if (!page.__adalNoSmoothScroll) {
      await within(page.evaluateOnNewDocument(inject))
      page.__adalNoSmoothScroll = true
    }
    await within(page.evaluate(inject))
  } catch (e) { log(ctx, `smooth-scroll override failed: ${e.message}`, 'warn') }
}

async function clickRealistic(page, label, ctx, opts = {}) {
  const handle = await page.evaluateHandle((want) => {
    const re = new RegExp(`^${want}$`, 'i')
    const btns = Array.from(document.querySelectorAll(
      'button, [role="button"], input[type="submit"], input[type="button"]'
    )).filter(b => !b.disabled && re.test((b.textContent || b.value || '').trim()))
    if (!btns.length) return null
    btns.sort((a, b) => {
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect()
      return (rb.width * rb.height) - (ra.width * ra.height)
    })
    return btns[0]
  }, label)
  const el = handle.asElement()
  if (!el) return { clicked: false, reason: 'not-in-dom' }
  try { await el.evaluate(b => b.scrollIntoView({ block: 'center', inline: 'center' })) } catch {}
  await sleep(opts.settleMs ?? 40)
  const rect = await el.evaluate(b => {
    const r = b.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }
  }).catch(() => null)
  if (!rect || rect.w < 5 || rect.h < 5) return { clicked: false, reason: 'zero-size' }
  await page.mouse.move(rect.x, rect.y, { steps: 6 })
  await sleep(40)
  await page.mouse.down(); await sleep(40); await page.mouse.up()
  return { clicked: true }
}

async function scrollModalToBottom(page, ctx) {
  const result = await page.evaluate(() => {
    const scrollEl = (el) => { if (el.scrollHeight - el.clientHeight > 5) el.scrollTop = el.scrollHeight }
    try { window.scrollTo(0, document.body.scrollHeight) } catch {}
    try {
      document.documentElement.scrollTop = document.documentElement.scrollHeight
      document.body.scrollTop = document.body.scrollHeight
    } catch {}
    try {
      document.querySelectorAll('[class*="modal" i], [role="dialog"], main, [class*="content" i], [class*="drawer" i], [style*="overflow"]')
        .forEach(el => { if (el.scrollHeight > el.clientHeight + 5) scrollEl(el) })
    } catch {}
    try {
      let el = document.body
      while (el) { if (el.scrollHeight > el.clientHeight + 10) scrollEl(el); el = el.parentElement }
    } catch {}
    const btn = Array.from(document.querySelectorAll('button, [role="button"], a'))
      .find(el => {
        if (el.disabled) return false
        const t = (el.textContent || el.value || '').trim().toLowerCase()
        return t === 'continue' || t === 'متابعة' || t === 'التالي'
      })
    if (btn) { try { btn.scrollIntoView({ block: 'center', inline: 'center' }) } catch {} }
    const r = btn ? btn.getBoundingClientRect() : null
    return { ok: true, btnFound: !!btn, fullyVisible: r ? (r.top >= 0 && r.bottom <= window.innerHeight && r.width >= 5 && r.height >= 5) : false }
  }).catch(e => ({ ok: false, reason: e.message }))
  if (!result.ok) { log(ctx, `scrollModalToBottom failed: ${result.reason}`, 'warn'); return result }
  log(ctx, `scrolled; CONTINUE btn=${result.btnFound} fullyVisible=${result.fullyVisible}`)
  await sleep(250)
  return result
}

async function dumpPageState(page, ctx, stepName) {
  try {
    const url = page.url()
    log(ctx, `FAIL at "${stepName}" — URL: ${url}`, 'error')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const shotPath = path.join(DEBUG_DIR, `fail-musaned-${ctx.profileId}-${stepName}-${stamp}.png`)
    try { await page.screenshot({ path: shotPath }); log(ctx, `screenshot: ${shotPath}`, 'error') } catch {}
  } catch (e) { console.error('[musaned] dumpPageState failed:', e.message) }
}

/**
 * diagnostic dump — captures everything we can see on the page.
 * Saves HTML + full-page screenshot to ~/.adal-lmis-debug/.
 */
async function diagnoseMusanedPage(page, ctx, tag) {
  try {
    const url = page.url()
    const title = await page.title().catch(() => '')
    log(ctx, `═══ DIAGNOSE[${tag}] ═══`)
    log(ctx, `  URL: ${url}`)
    log(ctx, `  title: ${title}`)

    const snap = await page.evaluate(() => {
      const vis = (el) => {
        if (!el) return false
        const r = el.getBoundingClientRect()
        if (r.width < 2 || r.height < 2) return false
        const cs = getComputedStyle(el)
        return cs.display !== 'none' && cs.visibility !== 'hidden'
      }
      const rect = (el) => {
        const r = el.getBoundingClientRect()
        return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }
      }
      const txt = (el) => (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60)

      const buttons = Array.from(document.querySelectorAll(
        'button, [role="button"], input[type="submit"], input[type="button"]'
      )).filter(vis).map(b => ({ text: txt(b), disabled: !!b.disabled, rect: rect(b) }))

      const inputs = Array.from(document.querySelectorAll('input, textarea'))
        .filter(i => i.type !== 'hidden')
        .filter(vis)
        .map(i => ({
          type: i.type || 'text',
          id: i.id || '',
          name: i.name || '',
          formctl: i.getAttribute('formcontrolname') || '',
          ph: i.placeholder || '',
          val: (i.value || '').slice(0, 40),
          ro: !!i.readOnly,
          disabled: !!i.disabled,
          rect: rect(i),
        }))

      const labels = Array.from(document.querySelectorAll('label')).filter(vis)
        .map(l => ({ for: l.getAttribute('for') || '', text: txt(l) }))

      const components = {}
      for (const sel of [
        '.ant-form-item', 'app-calendar', 'p-autocomplete', 'p-datepicker',
        'app-form-control-errors', '.p-dialog', '[role="dialog"]',
        '.p-autocomplete-panel', '.p-datepicker-panel',
      ]) components[sel] = document.querySelectorAll(sel).length

      const bodyText = (document.body?.innerText || '').slice(0, 800)
      return { buttons, inputs, labels, components, bodyText }
    })

    log(ctx, `  components: ${JSON.stringify(snap.components)}`)
    log(ctx, `  buttons (${snap.buttons.length}):`)
    for (const b of snap.buttons.slice(0, 15)) {
      log(ctx, `    "${b.text}"${b.disabled ? ' [disabled]' : ''} @ ${b.rect.x},${b.rect.y} ${b.rect.w}x${b.rect.h}`)
    }
    log(ctx, `  inputs (${snap.inputs.length}):`)
    for (const i of snap.inputs.slice(0, 20)) {
      log(ctx, `    type=${i.type} id="${i.id}" formctl="${i.formctl}" ph="${i.ph}" val="${i.val}"${i.ro ? ' [ro]' : ''}${i.disabled ? ' [dis]' : ''} @ ${i.rect.x},${i.rect.y}`)
    }
    log(ctx, `  labels (${snap.labels.length}): ${snap.labels.slice(0, 20).map(l => `"${l.text}"→${l.for || '-'}`).join(', ')}`)
    log(ctx, `  body text: ${snap.bodyText.replace(/\n/g, ' | ').slice(0, 400)}`)

    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const htmlPath = path.join(DEBUG_DIR, `diag-${tag}-${ctx.profileId}-${stamp}.html`)
    const shotPath = path.join(DEBUG_DIR, `diag-${tag}-${ctx.profileId}-${stamp}.png`)
    try {
      const html = await page.content()
      fs.writeFileSync(htmlPath, html)
      log(ctx, `  HTML saved: ${htmlPath}`)
    } catch {}
    try {
      await page.screenshot({ path: shotPath, fullPage: true })
      log(ctx, `  screenshot saved: ${shotPath}`)
    } catch {}
    log(ctx, `═══ END DIAGNOSE[${tag}] ═══`)
  } catch (e) {
    log(ctx, `diagnoseMusanedPage failed: ${e.message}`, 'warn')
  }
}

async function fillField(page, input, value, label, ctx) {
  await input.evaluate((el, val) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    setter.call(el, val)
    el.dispatchEvent(new Event('input',  { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    el.dispatchEvent(new Event('blur',   { bubbles: true }))
  }, value)
  let actual = await input.evaluate(el => el.value)
  if (actual === value) { log(ctx, `✓ ${label} filled`); return { ok: true } }
  // Paste-like fill (single input event) instead of slow char-by-char typing.
  actual = await pasteText(page, input, value)
  return { ok: actual === value }
}

export async function snapshotState(page) {
  return await page.evaluate(({ keycloakHost }) => {
    const url = location.href
    const body = (document.body?.innerText || '')
    return {
      url, onKeycloak: url.includes(keycloakHost), bodySnippet: body.slice(0, 500),
      hasLoginError: /invalid\s+(username|password)|incorrect\s+username|account\s+is\s+disabled/i.test(body),
      hasCaptcha: !!document.querySelector('.g-recaptcha, iframe[src*="recaptcha"], [class*="captcha"]'),
      hasOtp: !!document.querySelector('input[name="otp"], input[autocomplete="one-time-code"], input[name="totp"]'),
      hasPassword: !!document.querySelector('input[type="password"]'),
      hasUsername: !!document.querySelector('#username, input[name="username"], input[autocomplete="username"], input[type="email"]'),
      hasDashboardNav: /organizations|hr\s*pool|employment\s*requests|worker\s+transfer|latest\s+(requests|candidates)/i.test(body),
      hasGoToDashboard: /go\s+to\s+dashboard/i.test(body),
      hasAgencyPicker: /please\s+select\s+the\s+establishment/i.test(body) ||
        (/welcome\s+back/i.test(body) && /foreign\s+employment\s+agency|superuser/i.test(body)),
      hasHrPoolPage: /hr\s*pool|candidates/i.test(body) && /add\s+new\s+candidate/i.test(body),
    }
  }, { keycloakHost: KEYCLOAK_HOST }).catch(() => null)
}
function fallbackClassify(s) {
  if (!s) return null
  if (s.hasLoginError)   return { screen: 'login-error',   source: 'fallback' }
  if (s.hasCaptcha)      return { screen: 'captcha',       source: 'fallback' }
  if (s.hasOtp)          return { screen: 'otp',           source: 'fallback' }
  if (s.hasAgencyPicker) return { screen: 'agency-picker', source: 'fallback' }
  if (s.hasHrPoolPage)   return { screen: 'dashboard',     source: 'fallback' }
  if (s.hasDashboardNav) return { screen: 'dashboard',     source: 'fallback' }
  if (s.hasGoToDashboard) return { screen: 'landing',      source: 'fallback' }
  if (s.hasPassword && s.hasUsername) return { screen: 'login-form', source: 'fallback' }
  return null
}
async function classifyScreen(page, ctx) {
  // What the page itself says, at once; JEV only for what is not clear (services/instantScreen.js).
  if (instantOn()) try { return await screenOf(page, { snapshot: snapshotState, review: ctx?.reviewScreen || reviewMusanedScreen, fallback: fallbackClassify, log: (m) => log(ctx, m) }) } catch {}
  const state = await snapshotState(page)
  if (!state) return { screen: 'unknown', source: 'snapshot-failed' }
  let review = null
  try { review = await (ctx?.reviewScreen || reviewMusanedScreen)(state) }
  catch (e) { log(ctx, `Jev threw: ${e.message}`, 'warn') }
  if (!review || !review.screen || review.screen === 'unknown') {
    const fb = fallbackClassify(state)
    if (fb) { log(ctx, `screen -> ${fb.screen} (${fb.source})`); return fb }
  }
  log(ctx, `screen -> ${review.screen} (${review.source})`)
  return review
}

const bodyLength = (page) => page.evaluate(() => (document.body?.innerText || '').trim().length).catch(() => -1)
async function waitForText(page, ms) {
  const until = Date.now() + ms
  while (Date.now() < until) { if (await bodyLength(page) > 0) return true; await sleep(400) }
  return false
}
/** Nothing drawn on the page after a few seconds (a page that does not answer is not blank). */
export async function blankPage(page, ms = 5000) {
  if (await bodyLength(page) !== 0) return false
  return !(await waitForText(page, ms)) && await bodyLength(page) === 0
}

/** Why Musaned's first page did not come, in words a person can act on. */
export function unreachable(e) {
  const m = String(e?.message || e || '')
  if (/detached|Target closed|Session closed|timed out.*Runtime|Runtime\.\w+ timed out|Protocol error/i.test(m)) return `Could not reach tawtheeq.musaned.com.sa: the robot's browser tab stopped answering (${m.slice(0, 80)})`
  if (/Navigation timeout|timeout/i.test(m)) return `Could not reach tawtheeq.musaned.com.sa: no answer in ${FIRST_LOAD_MS / 1000} s (the internet or Musaned is slow now)`
  if (/ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_ADDRESS_UNREACHABLE/.test(m)) return `Could not reach tawtheeq.musaned.com.sa: this PC is not on the internet (${(m.match(/ERR_[A-Z_]+/) || [''])[0]})`
  return `Could not reach tawtheeq.musaned.com.sa (${m.slice(0, 100) || 'no answer'})`
}

/**
 * Is this tab on a wahid.sa sign-in page this run did not just load itself (a run put back in line, 2026-11-24:
 * name and password filled on a page about 30 min old that said "Your login attempt timed out"), or one that says
 * it timed out? Never the code page, nor a form whose box the person has ticked (unless it says it timed out).
 */
async function staleSignIn(page) {
  if (!page.url().includes(KEYCLOAK_HOST)) return false
  const { SIGN_IN_ERROR, signInErrorKind, robotCheck } = await import('./robotCheck.js')
  const within = (p, d) => Promise.race([p.catch(() => d), new Promise(r => setTimeout(() => r(d), 5000))])
  if (signInErrorKind(await within(page.evaluate(SIGN_IN_ERROR), '')) === 'expired') return true
  if (Date.now() - (page.__adalRootAt || 0) < 60000) return false
  if (!(await within(page.evaluate(() => !!document.querySelector('input[type="password"]')), true)) || await within(codeBoxUp(page), false)) return false
  return !(await within(robotCheck(page), { ticked: false })).ticked
}

/** A Musaned page on a line that loses connections (services/steadyLoad.js): only for opening a page. */
const openPage = async (page, ctx, url, totalMs = FIRST_LOAD_MS) => (await import('./steadyLoad.js')).steadyGoto(page, url, { totalMs, isCancelled: ctx?.isCancelled, log: (m) => log(ctx, m) })

/**
 * The sign-in is coming back to Musaned (its app is loading after the code or the tick): waited for, never loaded
 * over (2026-11-25, Main: a run started in a tab at …/#state=… and opened Musaned's front page over it). Past 60 s
 * with nothing drawn it is opened again, once.
 */
async function settleSignIn(page, ctx, ms = 90000) {
  const { inCallback } = await import('./steadyLoad.js')
  let review = await classifyScreen(page, ctx), again = false
  const t0 = Date.now()
  while (review.screen === 'unknown' && Date.now() - t0 < ms) {
    stillThere(page)
    if (ctx?.isCancelled?.()) { const e = new Error('Cancelled by user'); e.cancelled = true; throw e }
    if (!again && Date.now() - t0 > 60000 && !inCallback(page.url()) && await blankPage(page, 1000)) {
      again = true
      log(ctx, 'Musaned did not draw its page in 60 s after the sign-in — opening it again once', 'warn')
      await openPage(page, ctx, MUSANED_ROOT).catch(() => {})
    }
    await sleep(1000)
    review = await classifyScreen(page, ctx)
  }
  if (Date.now() - t0 > 3000) log(ctx, `Musaned came after ${Math.round((Date.now() - t0) / 1000)} s: ${review.screen}`)
  return review
}

async function stepOpenMusaned$raw(page, ctx) {
  if ((await import('./steadyLoad.js')).inCallback(page.url())) {
    log(ctx, 'the sign-in is just coming back to Musaned — waiting for its page')
    const r = await settleSignIn(page, ctx)
    if (['agency-picker', 'dashboard', 'landing'].includes(r.screen)) return { ok: true, finalUrl: page.url(), onKeycloak: false }
  }
  // Peer-aware: if this tab is ALREADY on a Musaned host we do NOT navigate to
  // the root — that would wipe an in-progress form and/or force a re-login.
  // We just inspect the current screen and continue.
  // (A tab left on Musaned's own /login page is not a signed-in page: it loads Musaned fresh — a second run
  // that took such a tab sat at the agency picker until a person clicked, 2026-11-24.)
  const alreadyOnMusaned = isPeerUrl(page.url(), 'musaned') && !/^\/login\b/.test((() => { try { return new URL(page.url()).pathname } catch { return '' } })())
  if (alreadyOnMusaned) {
    await sleep(500)
    const preState = await snapshotState(page)
    const onKeycloak = page.url().includes(KEYCLOAK_HOST)
    if (!onKeycloak && (preState?.hasAgencyPicker || preState?.hasDashboardNav || preState?.hasGoToDashboard)) {
      log(ctx, '✓ already on Musaned (peer tab) — skipping root navigation')
      return { ok: true, finalUrl: page.url(), onKeycloak: false }
    }
    if (onKeycloak) {
      if (!(await staleSignIn(page))) return { ok: true, finalUrl: page.url(), onKeycloak: true }
      log(ctx, 'this tab shows an older sign-in page (Musaned\'s sign-in expires in 2–3 min) — loading Musaned\'s sign-in fresh')
      try { await openPage(page, ctx, MUSANED_ROOT) }
      catch (e) { throw new Error(unreachable(e)) }
      page.__adalRootAt = Date.now()
      await settle(1500, () => musanedSettled(page))   // (was a fixed 1.5 s)
      const st = await snapshotState(page)
      if (!page.url().includes(KEYCLOAK_HOST) && (st?.hasAgencyPicker || st?.hasDashboardNav || st?.hasGoToDashboard)) return { ok: true, finalUrl: page.url(), onKeycloak: false }
    } else
    // A blank Musaned page (its app never drew: 2026-11-23, Main) has no form to lose: it
    // loads again. Left as it was, the run paused for a sign-in that was not there, went on,
    // and paused again, for ever.
    if (await blankPage(page)) {
      log(ctx, 'Musaned page is blank — loading it again')
      try { await openPage(page, ctx, MUSANED_ROOT) }
      catch (e) { throw new Error(unreachable(e)) }
      await waitForText(page, 8000)
    }
    // On a Musaned host but unclassified — fall through to the login-click loop
    // below WITHOUT re-navigating away.
  } else {
    try { await openPage(page, ctx, MUSANED_ROOT) }
    catch (e) { throw new Error(unreachable(e)) }
    page.__adalRootAt = Date.now()
    await settle(1500, () => musanedSettled(page))   // (was a fixed 1.5 s)
    const preState = await snapshotState(page)
    if (preState?.hasAgencyPicker || preState?.hasDashboardNav || preState?.hasGoToDashboard) {
      return { ok: true, finalUrl: page.url(), onKeycloak: false }
    }
  }
  const deadline = Date.now() + 20000
  let clickedLogin = false
  while (Date.now() < deadline) {
    if (page.url().includes(KEYCLOAK_HOST)) break
    clickedLogin = await page.evaluate(() => {
      const target = Array.from(document.querySelectorAll('a, button, [role="button"]'))
        .find(el => /^(login|sign\s*in|دخول)$/.test((el.textContent || '').trim().toLowerCase()))
      if (!target) return false
      const r = target.getBoundingClientRect()
      if (r.width < 5 || r.height < 5) return false
      try { target.scrollIntoView({ block: 'center' }); target.click(); return true } catch { return false }
    })
    if (clickedLogin) break
    await sleep(pollFor(500))
  }
  if (clickedLogin) await settle(1500, () => musanedSettled(page))   // (was a fixed 1.5 s; the loop below decides)
  const redirectDeadline = Date.now() + 15000
  while (Date.now() < redirectDeadline) {
    if (page.url().includes(KEYCLOAK_HOST)) break
    const s = await snapshotState(page)
    if (s?.hasAgencyPicker || s?.hasDashboardNav || s?.hasGoToDashboard) break
    await sleep(pollFor(500))
  }
  const finalUrl = page.url()
  if (!finalUrl || finalUrl === 'about:blank') throw new Error('Tab landed on about:blank')
  return { ok: true, finalUrl, onKeycloak: finalUrl.includes(KEYCLOAK_HOST) }
}

async function stepFillMusanedLogin$raw(page, ctx) {
  const username = String(ctx.musaned_username || '').trim()
  const password = String(ctx.musaned_password || '')
  if (!username || !password) return { filled: false }
  const userInput = await page.waitForSelector(
    '#username, input[name="username"], input[autocomplete="username"], input[type="email"]',
    { timeout: 20000 }
  ).catch(() => null)
  if (!userInput) return { filled: false }
  const hasCaptcha = (await snapshotState(page))?.hasCaptcha || false
  await fillField(page, userInput, username, 'username', ctx)
  const passInput = await page.$('#password, input[name="password"], input[type="password"]')
  if (!passInput) return { filled: false }
  await fillField(page, passInput, password, 'password', ctx)
  const remembered = await page.evaluate(() => {
    const b = document.querySelector('#rememberMe, input[name="rememberMe"]')
    if (b && !b.checked) { b.click(); return true }
    return false
  }).catch(() => false)
  if (remembered) log(ctx, '✓ "Remember me" ticked')
  if (hasCaptcha) return { filled: true, captcha: true }
  const submitted = await page.evaluate(() => {
    const byId = document.querySelector('#kc-login'); if (byId) { byId.click(); return 'kc-login' }
    const sb = document.querySelector('button[type="submit"], input[type="submit"]'); if (sb) { sb.click(); return 'submit' }
    return null
  })
  if (!submitted) { await passInput.press('Enter'); return { filled: true, via: 'enter' } }
  return { filled: true, via: submitted }
}

/**
 * Musaned's "Welcome back … select the establishment" page says who is signed in
 * before anything is pressed. Only a card naming another saved account counts as
 * wrong: an account's name here need not be spelled as on Musaned ("Zad").
 */
export async function wrongAgencyCard(page, ctx) {
  if (!ctx.db) return ''
  const text = String(await page.evaluate(() => document.body.innerText).catch(() => '')).toLowerCase()
  const words = (a) => [a.name, a.username].map(v => String(v || '').trim().toLowerCase()).filter(v => v.length >= 3)
  if ([ctx.musaned_name, ctx.musaned_username].flatMap(v => words({ name: v })).some(w => text.includes(w))) return ''
  const others = await ctx.db('musaned_accounts').select('id', 'name', 'username').catch(() => [])
  return others.find(a => a.id !== ctx.account_id && words(a).some(w => text.includes(w)))?.name || ''
}

/** Runs in the page: where this account's agency card is. must: only while the list of agencies is shown. */
const CARD_IN_PAGE = (hint, must) => {
  if (must && !/please\s+select\s+the\s+establishment/i.test(document.body?.innerText || '')) return { ok: false }
  const collectAll = (root) => {
    const out = []
    const walk = (n) => { if (!n?.querySelectorAll) return; for (const el of n.querySelectorAll('*')) { out.push(el); if (el.shadowRoot) walk(el.shadowRoot) } }
    walk(root); return out
  }
  const all = collectAll(document)
  const txt = (el) => el.textContent || ''
  let candidates = all.filter(el => /FOREIGN\s+EMPLOYMENT\s+AGENCY/i.test(txt(el)) && /\bdetails\b/i.test(txt(el)))
  if (!candidates.length) candidates = all.filter(el => /FOREIGN\s+EMPLOYMENT\s+AGENCY/i.test(txt(el)))
  // Several agencies under one sign-in: this account's own.
  const own = hint ? candidates.filter(el => txt(el).toUpperCase().includes(hint)) : []
  if (own.length) candidates = own
  // By the name alone: only what comes after the words, and never while the list is still loading (2026-11-25, Main:
  // the spinner turned, the agency's name stood in the page's header, and that was clicked).
  if (!candidates.length && hint) {
    const seen = (el) => el.getClientRects().length > 0
    const busy = all.some(el => /spinner|loader|loading|skeleton/i.test(String(el.className?.baseVal ?? el.className ?? '')) && seen(el))
    const words = all.filter(el => /please\s+select\s+the\s+establishment/i.test(txt(el)) && !/^(SCRIPT|STYLE)$/.test(el.tagName)).pop()
    if (!busy) candidates = all.filter(el => txt(el).toUpperCase().includes(hint) && (!words || (words.compareDocumentPosition(el) & 4 && !words.contains(el))))
  }
  if (candidates.length) {
    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect()
      return (ra.width * ra.height) - (rb.width * rb.height)
    })
    let clickable = candidates[0]
    for (let d = 0; d < 8 && clickable; d++) {
      const r = clickable.getBoundingClientRect()
      if (r.width >= 300 && r.width <= 1400 && r.height >= 60 && r.height <= 500) break
      clickable = clickable.parentElement
    }
    if (!clickable) clickable = candidates[0]
    try { clickable.scrollIntoView({ block: 'center' }) } catch {}
    const r = clickable.getBoundingClientRect()
    if (r.width >= 100 && r.height >= 30) return { ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  return { ok: false }
}
/** Clicks it when it is there. */
async function clickCard(page, ctx, must = false) {
  const found = await page.evaluate(CARD_IN_PAGE, String(ctx.musaned_name || ctx.musaned_username || '').trim().toUpperCase(), must)
  if (!found.ok) return false
  await page.mouse.move(found.x, found.y)
  await sleep(100); await page.mouse.down(); await sleep(60); await page.mouse.up()
  return true
}

async function stepClickAgencyCard$raw(page, ctx) {
  const other = await wrongAgencyCard(page, ctx)
  if (other) {
    if (ctx.accountSwitched) throw new Error(`Musaned stays signed in as ${other}`)
    ctx.accountSwitched = true
    log(ctx, `Musaned offers ${other}'s agency: logging out, to sign in as this run's account`, 'warn')
    // "Not you? Log Out" is on this page. (Its sign-out is ours: allowed in this tab — tabManager.)
    page.__adalMayLogOut = true
    const pressed = await page.evaluate(`(() => { const b = (${logoutItem})(); b?.click(); return !!b })()`).catch(() => false)
    if (pressed) await page.waitForFunction(() => !!document.querySelector('input[type="password"]'), { timeout: 15000 }).catch(() => {})
    else await logOutInNewTab(page, ctx)
    throw Object.assign(new Error('signing in again as this run\'s account'), { signInAgain: true })
  }
  // Musaned's list of agencies ("Please select the establishment") can spin for a long time (2026-11-24: three
  // runs failed after 20 s with its spinner still turning): 45 s, then Musaned loaded fresh once, 45 s more.
  let deadline = Date.now() + 45000, fresh = false
  let clicked = false
  while (!clicked) {
    if (Date.now() >= deadline) {
      if (fresh) break
      fresh = true
      log(ctx, '⏳ Musaned\'s list of agencies is still loading after 45 s — loading Musaned again once', 'warn')
      await openPage(page, ctx, MUSANED_ROOT).catch(() => {})
      deadline = Date.now() + 45000
      continue
    }
    if (await clickCard(page, ctx)) { clicked = true; break }
    await sleep(700)
  }
  if (!clicked) throw new Error('Agency card not found: Musaned\'s list of agencies kept loading for 90 s (loaded again once). Nothing was filled. Try again when Musaned answers.')
  return { ok: true }
}

async function stepClickGoToDashboard$raw(page, ctx) {
  const clicked = await page.evaluate(() => {
    const target = Array.from(document.querySelectorAll('button, a, [role="button"]'))
      .find(el => /^go\s+to\s+dashboard$/i.test((el.textContent || '').trim()))
    if (!target) return false
    const r = target.getBoundingClientRect()
    if (r.width < 5 || r.height < 5) return false
    try { target.scrollIntoView({ block: 'center' }); target.click(); return true } catch { return false }
  })
  if (!clicked) {
    try { await openPage(page, ctx, DASHBOARD_URL, NAV_TIMEOUT_MS); await settle(2000, () => hrPoolLinkThere(page)); return { ok: true, via: 'direct-nav' } }   // (was a fixed 2 s; the next step looks for the link itself)
    catch (e) { return { ok: false, error: e.message } }
  }
  await settle(2500, () => hrPoolLinkThere(page))   // (was a fixed 2.5 s; the next step looks for the link itself)
  return { ok: true }
}

async function stepClickHrPool$raw(page, ctx) {
  const deadline = Date.now() + 20000
  let clicked = false
  while (Date.now() < deadline && !clicked) {
    clicked = await page.evaluate(() => {
      const byHref = Array.from(document.querySelectorAll('a')).find(a => /\/hr-pool/i.test(a.getAttribute('href') || ''))
      if (byHref) { const r = byHref.getBoundingClientRect(); if (r.width > 5 && r.height > 5) { try { byHref.scrollIntoView({ block: 'center' }); byHref.click(); return true } catch {} } }
      const byText = Array.from(document.querySelectorAll('a, button, [role="button"], [role="menuitem"]'))
        .find(el => /^hr\s*pool$/i.test((el.textContent || '').trim()))
      if (byText) { const r = byText.getBoundingClientRect(); if (r.width > 5 && r.height > 5) { try { byText.scrollIntoView({ block: 'center' }); byText.click(); return true } catch {} } }
      return false
    })
    if (!clicked) await sleep(pollFor(500))
  }
  if (!clicked) {
    // Its menu is folded away: the page itself still opens.
    log(ctx, 'HR Pool is not on the screen — going to its page', 'warn')
    // (Not from Chrome's error page: chrome-error://…/hr-pool, 2026-11-25.)
    await openPage(page, ctx, new URL('/hr-pool', /^https?:/.test(page.url()) && isPeerUrl(page.url(), 'musaned') && !page.url().includes(KEYCLOAK_HOST) ? page.url() : MUSANED_ROOT).href)
  }
  const navDeadline = Date.now() + 20000
  while (Date.now() < navDeadline) {
    const ok = await page.evaluate(() => {
      const url = location.href, body = document.body?.innerText || ''
      return /\/hr-pool/i.test(url) || (/candidates/i.test(body) && /add\s+new\s+candidate/i.test(body))
    })
    if (ok) { await settle(1000, () => addCandidateThere(page)); return { ok: true } }   // (was a fixed 1 s; the next step looks for the button itself)
    await sleep(pollFor(400))
  }
  return { ok: true }
}

async function stepClickAddNewCandidate$raw(page, ctx) {
  // A tab already on an Add Candidate form (this run's own, filled before Adal Keep restarted — 2026-11-24, run
  // 402 failed there: "ADD NEW CANDIDATE not found"): back to the HR Pool list, then Add New Candidate as always.
  if (/\/hr-pool\/candidates\/add/i.test(page.url())) {
    log(ctx, '↩ this tab is still on an Add Candidate form from before Adal Keep restarted — back to the HR Pool list to add her again')
    await openPage(page, ctx, new URL('/hr-pool', page.url()).href).catch(() => {})
    await page.waitForFunction(() => [...document.querySelectorAll('button, a, [role="button"]')].some(el => /add\s+new\s+candidate/i.test(el.textContent || '')), { timeout: 45000 }).catch(() => {})
  }
  const deadline = Date.now() + 20000
  let clicked = false
  while (Date.now() < deadline && !clicked) {
    clicked = await page.evaluate(() => {
      const target = Array.from(document.querySelectorAll('button, a, [role="button"]'))
        .find(el => /add\s+new\s+candidate/i.test((el.textContent || '').trim()))
      if (!target) return false
      const r = target.getBoundingClientRect()
      if (r.width < 5 || r.height < 5) return false
      try { target.scrollIntoView({ block: 'center' }); target.click(); return true } catch { return false }
    })
    if (!clicked) await sleep(pollFor(500))
  }
  if (!clicked) throw new Error('ADD NEW CANDIDATE not found')
  // (was a fixed 1.5 s) The pre-check that follows needs the ID Number box: ready when it shows.
  await settle(1500, () => page.evaluate(() => [...document.querySelectorAll('input')].some(el => /id\s*number/i.test(el.placeholder || '') && el.offsetParent !== null)))
  return { ok: true }
}

export const PRECHECK_BANNER = 'Upload her passport picture here, then press CONTINUE — the robot goes on by itself'
/** A big plain line on top of the page (clicks go through it to the page below; put back if the page drew it away). */
export async function showPrecheckBanner(page) {
  await page.evaluate((text) => {
    if (document.getElementById('adal-precheck-banner')) return
    const d = document.createElement('div')
    d.id = 'adal-precheck-banner'
    d.textContent = text
    d.setAttribute('style', 'position:fixed;left:0;right:0;top:0;z-index:2147483647;pointer-events:none;background:#b45309;color:#fff;font:700 22px/1.35 system-ui,sans-serif;padding:14px 18px;text-align:center;box-shadow:0 2px 10px rgba(0,0,0,.35)')
    document.documentElement.appendChild(d)
  }, PRECHECK_BANNER).catch(() => {})
}

async function stepFillCandidatePreCheck$raw(page, ctx) {
  log(ctx, 'pre-check starting')
  try {
    const profile = ctx.profile || {}
    const passportNumber = String(profile.passport_number || '').trim()
    const passportPath =
      ctx.passportImagePath || ctx.passportImage_path ||
      ctx.passportPath || ctx.passport_path ||
      profile.passport_path || profile.passportPath || null
    if (!passportNumber) throw new Error('passport_number is empty')
    if (!passportPath || !fs.existsSync(passportPath)) throw new Error('passport file missing')
    applyGlobalTimeouts(page, ctx)
    const idOk = await page.evaluate((val) => {
      const input = Array.from(document.querySelectorAll('input')).find(el => /id\s*number/i.test(el.placeholder || ''))
      if (!input) return false
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
      setter.call(input, val)
      input.dispatchEvent(new Event('input',  { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
      input.dispatchEvent(new Event('blur',   { bubbles: true }))
      input.focus()
      return input.value === val
    }, passportNumber)
    if (!idOk) throw new Error('ID Number could not be filled')
    await sleep(300)

    let fileInput = (await page.evaluateHandle(() => {
      const modals = Array.from(document.querySelectorAll('*')).filter(el => {
        const r = el.getBoundingClientRect()
        if (r.width < 250 || r.height < 150 || r.width > 1500 || r.height > 1500) return false
        return /candidate\s+pre-check/i.test(el.textContent || '')
      })
      if (!modals.length) return null
      modals.sort((a, b) => {
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect()
        return ra.width * ra.height - rb.width * rb.height
      })
      return modals[0].querySelector('input[type="file"]')
    })).asElement()
    if (!fileInput) fileInput = await page.$('input[type="file"]')
    if (!fileInput) throw new Error('Passport file input missing')
    await fileInput.uploadFile(passportPath)

    try {
      await page.waitForFunction(() => {
        const spinners = document.querySelectorAll('.p-progress-spinner, [class*="loading" i], [class*="spinner" i]')
        if (Array.from(spinners).some(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 })) return false
        const preview = document.querySelector('img[src^="blob:"], img[src^="data:"]')
        if (preview) return true
        const filled = Array.from(document.querySelectorAll('input')).filter(inp => {
          const r = inp.getBoundingClientRect()
          return r.width > 0 && r.height > 0 && !inp.disabled && inp.type !== 'file' && inp.value && inp.value.trim().length > 2
        })
        if (filled.length >= 4) return true
        const isCont = (el) => {
          const t = (el.textContent || el.value || '').trim().toLowerCase()
          return t === 'continue' || t === 'متابعة' || t === 'التالي'
        }
        return Array.from(document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]'))
          .filter(isCont).some(b => !b.disabled && b.getBoundingClientRect().width >= 5)
      }, { timeout: UPLOAD_PROCESS_MS, polling: 500 })
    } catch (e) { log(ctx, `⚠ no upload signals — proceeding. (${e.message})`, 'warn') }

    await scrollModalToBottom(page, ctx)
    await sleep(400)
    const isModalClosed = async () => !(await page.evaluate(() => /candidate\s+pre-check/i.test(document.body?.innerText || '')))
    const domClicked = await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button, [role="button"], a, input[type="button"], input[type="submit"]'))
        .find(el => {
          if (el.disabled) return false
          const t = (el.textContent || el.value || '').trim().toLowerCase()
          return t === 'continue' || t === 'متابعة' || t === 'التالي' || t.includes('continue')
        })
      if (!btn) return false
      try { btn.scrollIntoView({ block: 'center', inline: 'center' }) } catch {}
      try { btn.click(); return true } catch { return false }
    })
    if (domClicked) { await sleep(MODAL_CLOSED_SETTLE_MS); if (await isModalClosed()) return { ok: true } }
    const res = await clickRealistic(page, 'continue', ctx)
    if (res.clicked) { await sleep(MODAL_CLOSED_SETTLE_MS); if (await isModalClosed()) return { ok: true } }
    // ── viewport-safe fallback (was: page.viewport(), which is null under puppeteer.connect) ──
    const vp = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
      .catch(() => ({ width: 1920, height: 1080 }))
    await page.mouse.move(vp.width - 150, vp.height - 120)
    await page.mouse.down(); await sleep(40); await page.mouse.up()
    await sleep(MODAL_CLOSED_SETTLE_MS)
    return { ok: true }
  } catch (e) {
    log(ctx, `pre-check threw: ${e.message}`, 'error')
    await diagnoseMusanedPage(page, ctx, 'pre-check-error')
    return { ok: false, error: e.message }
  }
}

/**
 * Musaned says she is registered already:
 *   - "This candidate has already been added to your list" (red message):
 *     she is in this agency's HR Pool → { kind: 'ours' }
 *   - "<NAME> already exists! Kindly contact EPRO to delete this candidate"
 *     with the EPRO's name, email and number → { kind: 'other', epro… }
 * Returns null when neither shows within `ms`.
 */
/**
 * Musaned's "already registered" messages can flash for a second (a toast)
 * and vanish. This watcher, put in the run's tab from the start, keeps the
 * first one it sees in window.__adalAlready, so it is never missed.
 */
// It looks when the page changes (it used to read the whole page's text 4 times a second in every page and frame,
// for as long as the tab lived), at most 4 times a second, and lets go once it saw the message or after 15 min.
export const WATCH_ALREADY = () => {
  if (window !== window.top) return
  if (typeof window.__adalAlreadyWatch === 'number') clearInterval(window.__adalAlreadyWatch)   // an older Adal Keep's
  window.__adalAlreadyWatch?.stop?.()
  const SAID = /already\s*exists|already\s*been\s*added/i
  let timer = null, last = 0
  const look = () => {
    timer = null; last = Date.now()
    if (window.__adalAlready) return stop()
    // textContent first: reading innerText makes the browser lay the page out again.
    if (!SAID.test(document.body?.textContent || '')) return
    const t = document.body?.innerText || ''
    const other = /already\s+exists!?[\s\S]{0,120}contact\s+EPRO/i.test(t)
    const ours = /already\s+been\s+added\s+to\s+(your|our)\s+list/i.test(t)
    if (!other && !ours) return
    // The message's own box (dialog / toast), for the profile notes.
    const needle = other ? /already\s+exists/i : /already\s+been\s+added/i
    let box = [...document.querySelectorAll('[role="dialog"], [role="alert"], .p-dialog, .p-toast-message, .modal, .mat-dialog-container, .swal2-popup, .p-confirm-dialog')]
      .find(e => needle.test(e.innerText || ''))
    const text = (box?.innerText || t.split('\n').filter(l => needle.test(l)).join(' ')).replace(/\s+\n/g, '\n').trim().slice(0, 600)
    window.__adalAlready = { kind: other ? 'other' : 'ours', text, at: Date.now() }
    stop()
  }
  const obs = new MutationObserver(() => { if (!timer) timer = setTimeout(look, Math.max(0, 250 - (Date.now() - last))) })
  const stop = () => { obs.disconnect(); clearTimeout(timer); clearTimeout(end); window.__adalAlreadyWatch = null }
  const end = setTimeout(() => stop(), 15 * 60000)
  window.__adalAlreadyWatch = { stop }
  obs.observe(document.documentElement || document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] })
  look()
}

export async function watchAlreadyRegistered(page) {
  if (!page.__adalAlreadyArmed) { page.__adalAlreadyArmed = true; await page.evaluateOnNewDocument(WATCH_ALREADY).catch(() => {}) }
  // A fresh look for this candidate: forget anything seen before.
  await page.evaluate(() => { window.__adalAlready = null }).catch(() => {})
  await page.evaluate(WATCH_ALREADY).catch(() => {})
}

/** Reads the details of "… already exists — contact EPRO" (the agency that has her). */
function parseOther(t) {
  const after = (label) => {
    const m = String(t).match(new RegExp(`${label}\\s*:?\\s*\\n*\\s*([^\\n]+)`, 'i'))
    return m ? m[1].trim() : ''
  }
  return {
    kind: 'other',
    who: (String(t).match(/([^\n]+?)\s+already\s+exists!?/i) || [])[1]?.trim() || '',
    epro: after('EPRO\\s*Name') || after('Agency\\s*Name') || after('Office\\s*Name'),
    email: after('EPRO\\s*E-?mail') || after('E-?mail'),
    phone: after('EPRO\\s*Contact\\s*Number') || after('Contact\\s*Number') || after('Phone'),
    text: String(t).slice(0, 600),
  }
}

export async function readAlreadyRegistered(page, ms = 8000) {
  const end = Date.now() + ms
  do {
    const r = await page.evaluate(() => {
      const t = document.body?.innerText || ''
      if (/already\s+exists!?[\s\S]{0,120}contact\s+EPRO/i.test(t)) return { kind: 'other', text: t }
      if (/already\s+been\s+added\s+to\s+(your|our)\s+list/i.test(t)) return { kind: 'ours' }
      // Seen earlier and gone again (a toast).
      return window.__adalAlready || null
    }).catch(() => null)
    if (r) return r.kind === 'other' ? parseOther(r.text) : r
    if (Date.now() >= end) break
    await sleep(500)
  } while (true)
  return null
}

/**
 * The Add Candidate form did not open and Musaned said nothing we could
 * read: look for her passport in our HR Pool list. Found = she is in our list.
 */
async function findInOurList(page, ctx, passport) {
  if (!passport) return false
  try {
    log(ctx, `🔎 looking for passport ${passport} in our HR Pool list`)
    // Fast: the page is ready when its filter shows (the line below waits for it), not when the whole site is quiet (Musaned keeps requests open: 25 s).
    await page.goto('https://tawtheeq.musaned.com.sa/hr-pool', { waitUntil: fastOn() ? 'domcontentloaded' : 'networkidle2', timeout: 60000 }).catch(() => {})
    await page.waitForFunction(() => [...document.querySelectorAll('app-filter-search')].some(f => /Passport Number/i.test(f.textContent || '')), { timeout: 30000 })
    const filter = (await page.evaluateHandle(() => [...document.querySelectorAll('app-filter-search')].find(f => /Passport Number/i.test(f.textContent || '')))).asElement()
    await filter.evaluate(f => f.querySelector('button.app-filter-header, .app-filter-header')?.click())
    await settle(700, () => filter.evaluate(f => !!f.querySelector('textarea, input')))   // (was a fixed 0.7 s)
    const input = await filter.$('textarea, input')
    if (!input) return false
    await input.evaluate(i => { i.focus(); i.value = '' })
    await lastKey(page, input, passport, { delay: 40 })
    await input.press('Enter')
    // Fast: her row showing is the answer (found); nothing showing yet falls back to the old waits (quiet network + 1.2 s) before "not found".
    const rowOf = () => page.evaluate((pp) => [...document.querySelectorAll('button, a')]
      .filter(b => /^\s*VIEW\s*$/i.test(b.innerText || ''))
      .some(b => { let c = b; for (let i = 0; i < 8 && c && !/PASSPORT NUMBER/i.test(c.innerText || ''); i++) c = c.parentElement; return !!c && (c.innerText || '').toUpperCase().includes(pp) }), passport)
    // Her row showing ends the wait at once; the quiet network (the old wait) ends it as before when it never shows — "not found" costs what it did.
    const idle = page.waitForNetworkIdle({ idleTime: 800, timeout: 20000 }).then(() => 'idle', () => 'idle')
    const first = fastOn() ? await Promise.race([settle(20000, rowOf, { poll: 200 }).then(ok => (ok ? 'row' : 'idle')), idle]) : (await idle)
    if (first !== 'row') await sleep(1200)
    return await page.evaluate((pp) => [...document.querySelectorAll('button, a')]
      .filter(b => /^\s*VIEW\s*$/i.test(b.innerText || ''))
      .some(b => { let c = b; for (let i = 0; i < 8 && c && !/PASSPORT NUMBER/i.test(c.innerText || ''); i++) c = c.parentElement; return !!c && (c.innerText || '').toUpperCase().includes(pp) }), passport)
  } catch (e) {
    log(ctx, `HR Pool search did not finish: ${e.message}`, 'warn')
    return false
  }
}

/** The Add Candidate form (its title / fields) is on screen. */
function addFormOpen(page) {
  return page.evaluate(() => /add\s+candidate/i.test(document.title || '') ||
    [...document.querySelectorAll('label')].some(l => /personal photo|marital status|religion/i.test(l.textContent || ''))).catch(() => false)
}

/** Writes it into her profile, closes Musaned's message and ends the run. */
async function stopAlreadyRegistered(page, ctx, r, secs) {
  if (r.kind === 'ours') {
    const text = `Musaned: already registered in our list (HR Pool)${r.found ? ' — her passport is in our HR Pool list' : ' — "This candidate has already been added to your list"'}. Not added again; Musaned marked done.`
    log(ctx, `ℹ️ ${text}`)
    await ctx.noteProfile?.(text, ctx.profile?.musaned_stage ? {} : { musaned_stage: 'IN OUR LIST' })
    await ctx.notify(`ℹ️ ${ctx.profileName}: already on Musaned`, 'She is already in our Musaned list (HR Pool). Nothing was added again.')
    await page.evaluate(() => document.querySelectorAll('.p-toast-icon-close, [class*="toast"] button').forEach(b => b.click())).catch(() => {})
    // She is on Musaned already: this step is done.
    return { ok: true, done: true, note: 'already registered on Musaned (our list) — Musaned done', seconds: secs }
  }
  const agency = r.epro || 'another agency'
  const where = [r.epro && `EPRO: ${r.epro}`, r.email && `email ${r.email}`, r.phone && `phone ${r.phone}`].filter(Boolean).join(', ')
  const said = r.text ? ` Musaned says: "${String(r.text).replace(/\s+/g, ' ').trim().slice(0, 400)}"` : ''
  const text = `Musaned: ${r.who || 'she'} is registered by ${agency}${where ? ` (${where})` : ''}. Ask that agency to delete her before adding her here.${said}`
  log(ctx, `⚠ ${text}`, 'warn')
  // (2026-11-27, owner: "already registered must update the profile" — run 1795786953074001 failed and her profile
  // showed nothing.) Her Musaned stage names that agency (the badge on her profile), the contacts and the date go in
  // her notes, and the Musaned step is finished with that reason, not failed: nothing starts it again by itself
  // (firstStage: a Musaned stage; taskGate). Off: ADAL_REGISTERED_ELSEWHERE=0 (failed, as before).
  const elsewhere = process.env.ADAL_REGISTERED_ELSEWHERE !== '0'
  const stage = elsewhere ? `REGISTERED BY ${String(agency).toUpperCase()}`.slice(0, 120) : 'REGISTERED BY ANOTHER AGENCY'
  const noted = await ctx.noteProfile?.(text, { musaned_stage: stage })
  if (noted === false) log(ctx, 'her profile could not be written now — the note is in this run\'s log', 'warn')
  // A ringing notice, and a task to follow up with that agency.
  await ctx.notify(`⚠️ ${ctx.profileName}: registered on Musaned by ${agency}`, text, 'warn')
  await ctx.addTask?.(`Ask ${agency} to delete ${ctx.profileName} on Musaned`, `${where || 'EPRO contact not shown'} — then run "Make Musaned" again.`)
  await page.evaluate(() => [...document.querySelectorAll('button')].find(b => /^\s*OK\s*$/i.test(b.innerText || ''))?.click()).catch(() => {})
  if (elsewhere) return { ok: true, done: true, reason: `Registered on Musaned by ${agency}${where ? ` (${where})` : ''} — not added here`, note: text, seconds: secs }
  return { ok: false, step: 'pre-check', error: `Musaned: she already exists — registered by ${agency}${where ? ` (${where})` : ''}`, seconds: secs }
}

// ============================================================================
// v16.7 HELPERS
// ============================================================================

async function findInputForLabel(page, labelText) {
  const labelEl = (await page.evaluateHandle(LABEL_IN_PAGE, labelText)).asElement()
  if (!labelEl) return { input: null, labelEl: null, reason: 'label-not-found' }
  const input = (await labelEl.evaluateHandle(INPUT_IN_PAGE)).asElement()
  return { input, labelEl, reason: input ? null : 'input-not-found' }
}

/** All plain text fields of one part in one step; only what did not keep its value is filled alone, as before. */
export async function setFieldsByLabel(page, fields, ctx) {
  const t0 = Date.now()
  const got = await setAll(page, Object.entries(fields).map(([name, value]) => ({ name, value })))
  const ok = Object.keys(got).filter(n => got[n] === 'ok')
  if (ok.length) log(ctx, `✓ ${ok.map(n => `${n} = "${fields[n]}"`).join(' · ')} (pasted together, ${Date.now() - t0} ms)`)
  for (const [name, value] of Object.entries(fields)) if (got[name] !== 'ok') await setFieldByLabel(page, name, value, ctx)
}

async function ensureInView(page, input) {
  const inView = await input.evaluate((n) => {
    const r = n.getBoundingClientRect()
    return r.top >= 60 && r.bottom <= window.innerHeight - 60 && r.width > 0 && r.height > 0
  }).catch(() => false)
  if (!inView) {
    try { await input.evaluate(n => n.scrollIntoView({ block: 'center', behavior: 'instant' })) } catch {}
    await waitOn(input, n => { const r = n.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight && r.width > 0 }, null, 350)
  }
}

async function ensureFocus(page, input, ctx, label) {
  await ensureInView(page, input)

  try {
    await input.click({ delay: 20 })
    await waitOn(input, n => document.activeElement === n, null, 250)
    const ok = await input.evaluate(n => document.activeElement === n)
    if (ok) return { focused: true, method: 'click' }
  } catch (e) { log(ctx, `  ${label}: click() failed: ${e.message}`, 'warn') }

  try {
    await input.evaluate(n => { n.focus(); n.click() })
    await waitOn(input, n => document.activeElement === n, null, 250)
    const ok = await input.evaluate(n => document.activeElement === n)
    if (ok) return { focused: true, method: 'js-focus' }
  } catch {}

  try {
    const box = await input.evaluate(n => {
      const r = n.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    if (box && box.x > 0 && box.y > 0) {
      await page.mouse.click(box.x, box.y, { delay: 30 })
      await waitOn(input, n => document.activeElement === n, null, 250)
      const ok = await input.evaluate(n => document.activeElement === n)
      if (ok) return { focused: true, method: 'mouse' }
    }
  } catch {}

  const active = await page.evaluate(() => {
    const a = document.activeElement
    if (!a) return null
    return { tag: a.tagName, id: a.id || '', cls: (a.className || '').toString().slice(0, 80), ph: a.placeholder || '' }
  })
  return { focused: false, active }
}

async function setFieldByLabel(page, labelText, value, ctx) {
  if (value === undefined || value === null || value === '') {
    log(ctx, `⚠ ${labelText}: no value — skipped`, 'warn')
    return false
  }
  const v = String(value)
  const { input, reason } = await findInputForLabel(page, labelText)
  if (!input) { log(ctx, `✗ ${labelText}: ${reason}`, 'error'); return false }

  // 1. Focus the field, then paste + commit (ArrowDown → Enter) like a human
  //    so an autocomplete/typeahead actually "saves" the pasted value instead
  //    of reverting it when the field loses focus.
  const f = await ensureFocus(page, input, ctx, labelText)
  if (f.focused) {
    const after = await pasteAndCommit(page, input, v)
    if (after === v) { log(ctx, `✓ ${labelText} = "${v}" (paste+↓⏎/${f.method})`); return true }
  }

  // 2. Fallback: native prototype setter + input/change/blur events.
  const r1 = await input.evaluate((node, val) => {
    const proto = node.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(proto.prototype, 'value').set
    setter.call(node, val)
    node.dispatchEvent(new Event('input',  { bubbles: true }))
    node.dispatchEvent(new Event('change', { bubbles: true }))
    try { node.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: val })) } catch {}
    return { ok: node.value === val, actual: node.value }
  }, v).catch(e => ({ ok: false, error: e.message }))
  if (r1.ok) { log(ctx, `✓ ${labelText} = "${v}" (setter)`); return true }

  const after = await input.evaluate(n => n.value).catch(() => '')
  log(ctx, `✗ ${labelText}: value="${after}"`, 'error')
  return false
}

async function clickRadioByLabel(page, labelText, optionText, ctx) {
  if (!optionText) { log(ctx, `⚠ ${labelText}: no value — skipped`, 'warn'); return false }
  log(ctx, `clicking radio ${labelText} → "${optionText}"`)
  const r = await page.evaluate((lbl, opt) => {
    const norm = (s) => (s || '').toLowerCase().replace(/\s+/g, ' ').trim()
    const wanted = norm(opt)
    const groupTarget = norm(lbl)
    const radios = Array.from(document.querySelectorAll('input[type="radio"]'))
    const groupLabel = Array.from(document.querySelectorAll('label, div, span'))
      .find(el => norm(el.textContent) === groupTarget) ||
      Array.from(document.querySelectorAll('label, div, span'))
      .find(el => norm(el.textContent).startsWith(groupTarget))
    const candidates = []
    for (const radio of radios) {
      let ownText = ''
      if (radio.id) { const o = document.querySelector(`label[for="${radio.id}"]`); if (o) ownText = o.textContent || '' }
      if (!ownText) { const w = radio.closest('label'); if (w) ownText = w.textContent || '' }
      if (norm(ownText) === wanted) {
        let dist = Infinity
        if (groupLabel) {
          const gr = groupLabel.getBoundingClientRect(), rr = radio.getBoundingClientRect()
          dist = Math.hypot(gr.left - rr.left, gr.top - rr.top)
        }
        candidates.push({ radio, dist, ownText })
      }
    }
    if (!candidates.length) return { ok: false, reason: 'no-matching-radio' }
    candidates.sort((a, b) => a.dist - b.dist)
    const winner = candidates[0].radio
    if (winner.checked) return { ok: true, already: true }
    winner.click()
    return { ok: true, clicked: true, id: winner.id, text: candidates[0].ownText.trim() }
  }, labelText, optionText)
  if (r.already) { log(ctx, `✓ ${labelText} already "${optionText}"`); return true }
  if (!r.ok) { log(ctx, `✗ ${labelText}: ${r.reason}`, 'warn'); return false }
  await waitSign(page, (id) => !!id && !!document.getElementById(id)?.checked, r.id, 200)
  log(ctx, `✓ ${labelText} = "${optionText}" (id=${r.id})`)
  return true
}

async function closeAnyPanel(page) {
  await page.evaluate(() => {
    document.querySelectorAll('.p-autocomplete-panel, .p-datepicker-panel, .p-select-overlay, .p-dropdown-panel')
      .forEach(p => { try { p.style.display = 'none' } catch {} })
  }).catch(() => {})
  await page.keyboard.press('Escape').catch(() => {})
  await noPanel(page, 250)
}

async function countSkillChips(page) {
  return await page.evaluate(() => {
    const selectors = [
      '.p-autocomplete-token', '.p-chip', '.p-multiselect-token',
      '.p-multiselect-chip', '.p-autocomplete-multiple-container .p-autocomplete-token',
    ]
    for (const sel of selectors) {
      const n = document.querySelectorAll(sel).length
      if (n > 0) return { count: n, selector: sel }
    }
    return { count: 0, selector: 'none' }
  }).catch(() => ({ count: 0, selector: 'error' }))
}

/**
 * v16.7 — Dropdown: type + ArrowDown + Enter, then fallback to real mouse
 * click on the highlighted panel item.
 */
/**
 * Chips of a multi-choice autocomplete (Education level is one): the chosen
 * values show as chips and the typing box empties again, so "the box is
 * empty" does not mean nothing was chosen. Returns null for a single-choice field.
 */
async function chosenChips(page, labelText) {
  return page.evaluate((w) => {
    const norm = (x) => (x || '').toLowerCase().replace(/\*/g, '').replace(/\s+/g, ' ').trim()
    const label = Array.from(document.querySelectorAll('label')).find(l => norm(l.textContent) === norm(w))
    const forId = label?.getAttribute('for')
    const host = (forId && (document.getElementById(forId) || document.querySelector(`[formcontrolname="${forId}"]`))) ||
      label?.parentElement?.querySelector('p-autocomplete')
    if (!host?.querySelector('.p-autocomplete-input-multiple, .p-autocomplete-multiple-container')) return null
    return Array.from(host.querySelectorAll('.p-autocomplete-chip-item, .p-autocomplete-token, li.p-autocomplete-chip'))
      .map(ch => (ch.querySelector('.p-chip-label, .p-autocomplete-token-label') || ch).textContent.trim()).filter(Boolean)
  }, labelText).catch(() => null)
}

/** Remove repeated chips of the same value (left by earlier tries). */
async function removeDuplicateChips(page, labelText, optionText) {
  return page.evaluate((w, opt) => {
    const norm = (x) => (x || '').toLowerCase().replace(/\*/g, '').replace(/\s+/g, ' ').trim()
    const label = Array.from(document.querySelectorAll('label')).find(l => norm(l.textContent) === norm(w))
    const forId = label?.getAttribute('for')
    const host = (forId && (document.getElementById(forId) || document.querySelector(`[formcontrolname="${forId}"]`))) ||
      label?.parentElement?.querySelector('p-autocomplete')
    const same = Array.from(host?.querySelectorAll('.p-autocomplete-chip-item, .p-autocomplete-token, li.p-autocomplete-chip') || [])
      .filter(ch => norm((ch.querySelector('.p-chip-label, .p-autocomplete-token-label') || ch).textContent) === norm(opt))
    let removed = 0
    for (const ch of same.slice(1)) {
      const x = ch.querySelector('.p-chip-remove-icon, .p-autocomplete-chip-icon, .p-autocomplete-token-icon, [data-pc-section="removeicon"], svg')
      if (x) { x.dispatchEvent(new MouseEvent('click', { bubbles: true })); removed++ }
    }
    return removed
  }, labelText, optionText).catch(() => 0)
}

async function typeAndCommitDropdown(page, labelText, optionText, ctx) {
  if (!optionText) { log(ctx, `⚠ ${labelText}: no value — skipped`, 'warn'); return false }
  log(ctx, `typing dropdown ${labelText} → "${optionText}"`)

  await closeAnyPanel(page)

  // Multi-choice: already chosen → done (choosing again would add it twice).
  const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim()
  const chipsBefore = await chosenChips(page, labelText)
  if (chipsBefore) {
    const have = chipsBefore.filter(c => norm(c) === norm(optionText)).length
    if (have > 1) log(ctx, `  ${labelText}: "${optionText}" was chosen ${have} times — removed ${await removeDuplicateChips(page, labelText, optionText)} extra`)
    if (have >= 1) { log(ctx, `✓ ${labelText} = "${optionText}" (already chosen)`); return true }
  }

  const { input, reason } = await findInputForLabel(page, labelText)
  if (!input) { log(ctx, `✗ ${labelText}: ${reason}`, 'warn'); return false }

  const f = await ensureFocus(page, input, ctx, labelText)
  if (!f.focused) {
    log(ctx, `✗ ${labelText}: could not focus — active=${JSON.stringify(f.active)}`, 'warn')
    return false
  }

  try { await input.click({ clickCount: 3, delay: 20 }) } catch {}
  await page.keyboard.press('Backspace').catch(() => {})
  await waitOn(input, n => !n.value, null, 200)

  // Paste-like typing (one input event) → the autocomplete panel filters once.
  try { await pasteText(page, input, String(optionText)) } catch (e) {
    log(ctx, `  ${labelText}: paste failed: ${e.message}`, 'warn')
  }
  // Its list is there with the wanted choice first (it searches 0.3 s after the last letter).
  await waitSign(page, FIRST_OPTION_IS, String(optionText), 800, { min: 350 })

  let v = await input.evaluate(n => n.value).catch(() => '')
  log(ctx, `  ${labelText}: typed value = "${v}" (focus via ${f.method})`)
  if (!v || !v.trim()) { log(ctx, `✗ ${labelText}: typing didn't land`, 'warn'); return false }

  // Get panel item coordinates
  const panelInfo = await page.evaluate((opt) => {
    const noSpace = (s) => (s || '').replace(/\s+/g, '').toLowerCase()
    const spaced  = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase()
    const items = Array.from(document.querySelectorAll(
      '.p-autocomplete-item, .p-autocomplete-option, .p-select-option, [role="option"]'
    ))
    if (!items.length) return { ok: false, reason: 'no-items' }
    let m = items.find(o => spaced(o.textContent) === spaced(opt))
    if (!m) m = items.find(o => noSpace(o.textContent) === noSpace(opt))
    if (!m) m = items.find(o => noSpace(o.textContent).includes(noSpace(opt)))
    if (!m) m = items.find(o => (o.textContent || '').trim().length > 0)
    if (!m) return { ok: false, reason: 'no-match' }
    m.scrollIntoView?.({ block: 'nearest' })
    const r = m.getBoundingClientRect()
    return {
      ok: true,
      x: r.left + r.width / 2, y: r.top + r.height / 2,
      text: (m.textContent || '').trim(),
      all: items.map(i => (i.textContent || '').trim()).slice(0, 20),
    }
  }, optionText)

  if (!panelInfo.ok) {
    log(ctx, `  ${labelText}: no panel — Enter to commit`)
    await page.keyboard.press('Enter').catch(() => {})
    await sleep(400)
  } else {
    // Attempt 1: ArrowDown + Enter (PrimeNG's official selection)
    await page.keyboard.press('ArrowDown').catch(() => {})
    await waitOn(input, n => !!n.getAttribute('aria-activedescendant') || !!document.querySelector('.p-autocomplete-option.p-focus, .p-autocomplete-item.p-highlight, .p-autocomplete-option[data-p-focused="true"], [role="option"].p-focus'), null, 200)
    await page.keyboard.press('Enter').catch(() => {})
    await noPanel(page, 500)

    v = await input.evaluate(n => n.value).catch(() => '')
    const chipped = chipsBefore && (await chosenChips(page, labelText) || []).some(c => norm(c) === norm(optionText))
    if (!chipped && (!v || !v.trim() || chipsBefore)) {
      // Attempt 2: real mouse click at the panel item's coordinates
      log(ctx, `  ${labelText}: ArrowDown+Enter didn't stick, trying mouse click on "${panelInfo.text}"`)
      await page.mouse.click(panelInfo.x, panelInfo.y, { delay: 30 })
      await sleep(500)
      v = await input.evaluate(n => n.value).catch(() => '')
    }
  }

  await closeAnyPanel(page)

  if (chipsBefore) {
    const now = (await chosenChips(page, labelText)) || []
    const n = now.filter(c => norm(c) === norm(optionText)).length
    if (n > 1) await removeDuplicateChips(page, labelText, optionText)
    if (n >= 1) { log(ctx, `✓ ${labelText} = "${optionText}" (chosen)`); return true }
    log(ctx, `✗ ${labelText}: "${optionText}" was not chosen — chips: ${JSON.stringify(now)}`, 'warn')
    return false
  }

  v = await input.evaluate(n => n.value).catch(() => '')
  if (v && v.trim()) {
    log(ctx, `✓ ${labelText} = "${v}"`)
    return true
  }
  log(ctx, `✗ ${labelText}: input empty after commit${panelInfo.all ? ' — items: ' + JSON.stringify(panelInfo.all) : ''}`, 'warn')
  return false
}

/** Focus a labelled field and press Enter in it (commits the value, like a person does). */
async function enterInField(page, labelText, ctx) {
  const { input, reason } = await findInputForLabel(page, labelText)
  if (!input) { log(ctx, `⚠ Enter: ${labelText} — ${reason}`, 'warn'); return false }
  await ensureFocus(page, input, ctx, labelText)
  await page.keyboard.press('Enter').catch(() => {})
  await sleep(300)
  log(ctx, `✓ Enter pressed in ${labelText}`)
  return true
}

/** Labels inside the "Work Experience" section of the form. */
async function workExperienceLabels(page) {
  return await page.evaluate(() => {
    const h = Array.from(document.querySelectorAll('h5, h4, .app-section-title'))
      .find(e => /work\s+experience/i.test(e.textContent || ''))
    if (!h) return []
    const out = []
    let n = h.nextElementSibling
    for (let i = 0; n && i < 6 && !/^H[45]$/.test(n.tagName); i++, n = n.nextElementSibling) {
      n.querySelectorAll('label').forEach(l => out.push((l.textContent || '').replace(/\*/g, '').trim()))
    }
    return out.filter(Boolean)
  }).catch(() => [])
}

/**
 * "Have experience" makes Musaned ask where, and for how long. The exact
 * fields were not on the pages saved so far, so look in the Work Experience
 * section for labels about a country and about years, fill what is there,
 * and log what was found. Returns the labels it filled: { country, years }.
 */
async function fillExperienceDetails(page, { country, years }, ctx) {
  await sleep(800)
  const labels = await workExperienceLabels(page)
  log(ctx, `  Work Experience fields: ${JSON.stringify(labels)}`)
  const used = { country: null, years: null }

  const countryLabel = labels.find(l => /countr|where|destination/i.test(l))
  if (country) {
    if (countryLabel) { await typeAndCommitDropdown(page, countryLabel, country, ctx); used.country = countryLabel }
    else log(ctx, `⚠ experience country "${country}": no country field on the form — please pick it by hand`, 'warn')
  }

  const yearsLabel = labels.find(l => /year/i.test(l))
  if (years) {
    if (yearsLabel) {
      await setFieldByLabel(page, yearsLabel, String(years), ctx)
      const v = (await readFieldValues(page, [yearsLabel]))[yearsLabel]
      if (!v) await typeAndCommitDropdown(page, yearsLabel, String(years), ctx) // it is a dropdown
      used.years = yearsLabel
    } else {
      log(ctx, `⚠ years of experience "${years}": no years field on the form — please fill it by hand`, 'warn')
    }
  }
  return used
}

/**
 * Current value of labelled form fields: '' when empty, null when the label
 * is not on the page (so it is not reported as missing).
 */
async function readFieldValues(page, labels) {
  return await page.evaluate((wanted) => {
    const norm = (x) => (x || '').toLowerCase().replace(/\*/g, '').replace(/\s+/g, ' ').trim()
    const out = {}
    for (const w of wanted) {
      const label = Array.from(document.querySelectorAll('label')).find(l => norm(l.textContent) === norm(w))
      if (!label) { out[w] = null; continue }
      const forId = label.getAttribute('for')
      let el = forId ? (document.getElementById(forId) || document.querySelector(`[formcontrolname="${forId}"]`)) : null
      for (let c = label.parentElement, i = 0; !el && c && i < 3; i++, c = c.parentElement) {
        el = c.querySelector('input:not([type="radio"]):not([type="checkbox"]), textarea, .p-select, .p-dropdown')
      }
      if (!el) { out[w] = ''; continue }
      const inp = el.matches('input, textarea') ? el : el.querySelector('.p-autocomplete-input, .p-datepicker-input, input, textarea')
      if (inp && String(inp.value || '').trim()) { out[w] = String(inp.value).trim(); continue }
      // Multi-choice field: the chosen values are chips, the input stays empty.
      const host = el.closest?.('p-autocomplete') || el.querySelector?.('p-autocomplete') || el
      const chips = Array.from(host.querySelectorAll?.('.p-autocomplete-chip-item, .p-autocomplete-token, li.p-autocomplete-chip') || [])
        .map(ch => (ch.querySelector('.p-chip-label, .p-autocomplete-token-label') || ch).textContent.trim()).filter(Boolean)
      if (chips.length) { out[w] = chips.join(', '); continue }
      const shown = el.querySelector('.p-select-label, .p-dropdown-label')
      out[w] = shown && !shown.classList.contains('p-placeholder') ? shown.textContent.trim() : ''
    }
    return out
  }, labels).catch(() => ({}))
}

/** Text of the checked option in a radio group ('' when none is checked). */
async function checkedRadio(page, labelText) {
  return await page.evaluate((w) => {
    const norm = (x) => (x || '').toLowerCase().replace(/\*/g, '').replace(/\s+/g, ' ').trim()
    const label = Array.from(document.querySelectorAll('label')).find(l => norm(l.textContent) === norm(w))
    for (let c = label?.parentElement, i = 0; c && i < 4; i++, c = c.parentElement) {
      const r = c.querySelector('input[type="radio"]:checked')
      if (r) {
        const l = r.id ? document.querySelector(`label[for="${r.id}"]`) : null
        return (l?.textContent || r.value || 'checked').trim()
      }
      if (c.querySelectorAll('input[type="radio"]').length) return ''
    }
    return ''
  }, labelText).catch(() => '')
}

/** The skills saved as chips in the Skills field. */
async function skillChipTexts(page) {
  return await page.evaluate(() => {
    const norm = (x) => (x || '').toLowerCase().replace(/\*/g, '').replace(/\s+/g, ' ').trim()
    const label = Array.from(document.querySelectorAll('label')).find(l => norm(l.textContent) === 'skills')
    for (let c = label?.parentElement, i = 0; c && i < 4; i++, c = c.parentElement) {
      const chips = c.querySelectorAll('.p-autocomplete-token, .p-chip, .p-multiselect-token, .p-multiselect-chip')
      if (chips.length) {
        return Array.from(chips).map(ch =>
          (ch.querySelector('.p-autocomplete-token-label, .p-chip-label, .p-multiselect-token-label') || ch).textContent.trim())
      }
    }
    return []
  }).catch(() => [])
}

/**
 * Musaned loads some options slowly (Job), and the fill is fast, so a field
 * can end up empty. Re-read everything at the end and refill what is
 * missing, waiting longer each pass. Returns the labels still empty.
 */
async function verifyAndRefill(page, want, ctx) {
  const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim()
  const findMissing = async () => {
    const labels = [...Object.keys(want.dropdowns), ...Object.keys(want.texts), ...Object.keys(want.dates)]
    const vals = await readFieldValues(page, labels)
    const missing = []
    for (const [kind, map] of [['dropdown', want.dropdowns], ['text', want.texts], ['date', want.dates]]) {
      for (const [label, value] of Object.entries(map)) {
        if (value && vals[label] === '') missing.push({ kind, label, value })
      }
    }
    for (const [label, value] of Object.entries(want.radios)) {
      if (value && !(await checkedRadio(page, label))) missing.push({ kind: 'radio', label, value })
    }
    const chips = (await skillChipTexts(page)).map(norm)
    const skills = want.skills.filter(sk => !chips.some(c => c.includes(norm(sk)) || norm(sk).includes(c)))
    return { missing, skills }
  }

  for (let pass = 1; pass <= 3; pass++) {
    const { missing, skills } = await findMissing()
    if (!missing.length && !skills.length) {
      log(ctx, `✓ final check: every field is filled (pass ${pass})`)
      return []
    }
    log(ctx, `final check pass ${pass}: refilling ${[...missing.map(m => m.label), ...skills.map(sk => `skill "${sk}"`)].join(', ')}`, 'warn')
    await sleep(1500 * pass) // give slow option lists time to load
    for (const m of missing) {
      if (m.kind === 'dropdown') await typeAndCommitDropdown(page, m.label, m.value, ctx)
      else if (m.kind === 'text') await setFieldByLabel(page, m.label, m.value, ctx)
      else if (m.kind === 'date') await fillDateByLabel(page, m.label, m.value, ctx)
      else await clickRadioByLabel(page, m.label, m.value, ctx)
      await sleep(500)
    }
    if (skills.length) await fillSkillsByTyping(page, skills, ctx)
  }
  const { missing, skills } = await findMissing()
  const left = [...missing.map(m => m.label), ...skills.map(sk => `skill "${sk}"`)]
  if (left.length) log(ctx, `✗ final check: still empty after 3 passes — ${left.join(', ')}`, 'error')
  else log(ctx, '✓ final check: every field is filled')
  return left
}

/** A new chip is there (the fixed wait of before at most). */
async function moreChips(page, had, max) {
  if (!pasteOn()) return sleep(max)
  for (const end = Date.now() + max; Date.now() < end;) { if ((await countSkillChips(page)).count > had) return; await sleep(40) }
}

async function fillSkillsByTyping(page, skills, ctx) {
  await closeAnyPanel(page)
  await noPanel(page, 300)

  const { input, reason } = await findInputForLabel(page, 'Skills')
  if (!input) { log(ctx, `Skills: ${reason}`, 'warn'); return false }

  const f = await ensureFocus(page, input, ctx, 'Skills')
  if (!f.focused) {
    log(ctx, `✗ Skills: could not focus — active=${JSON.stringify(f.active)}`, 'warn')
    return false
  }

  const before = await countSkillChips(page)
  log(ctx, `Skills: starting chip count = ${before.count} (selector: ${before.selector})`)

  for (let idx = 0; idx < skills.length; idx++) {
    const skill = skills[idx]

    // Close any panel from the previous iteration, re-focus
    if (idx > 0) {
      await closeAnyPanel(page)
      await noPanel(page, 300)
    }
    const still = await input.evaluate(n => document.activeElement === n).catch(() => false)
    if (!still) {
      const f2 = await ensureFocus(page, input, ctx, 'Skills')
      if (!f2.focused) { log(ctx, `✗ Skills: lost focus before "${skill}"`, 'warn'); break }
    }

    // Paste-like typing (one input event) → faster panel filtering per skill.
    try { await pasteText(page, input, String(skill)) } catch {}
    const first = await waitSign(page, FIRST_OPTION_IS, String(skill), 900, { min: 350 })

    // Wait for panel items
    const itemsAppeared = await page.waitForFunction(() => {
      const items = document.querySelectorAll(
        '.p-autocomplete-item, .p-autocomplete-option, .p-multiselect-item, [role="option"]'
      )
      return items.length > 0
    }, { timeout: 2500 }).then(() => true).catch(() => false)

    if (!itemsAppeared) {
      log(ctx, `✗ skill: "${skill}" — no panel items`, 'warn')
      continue
    }
    if (!first) await sleep(300)

    const c0 = await countSkillChips(page)

    // Method A: mouse click the first non-empty matching option
    const optBox = await page.evaluate((s) => {
      const noSpace = (x) => (x || '').replace(/\s+/g, '').toLowerCase()
      const items = Array.from(document.querySelectorAll(
        '.p-autocomplete-item, .p-autocomplete-option, .p-multiselect-item, [role="option"]'
      ))
      let m = items.find(o => noSpace(o.textContent) === noSpace(s))
      if (!m) m = items.find(o => noSpace(o.textContent).includes(noSpace(s)))
      if (!m) m = items.find(o => (o.textContent || '').trim().length > 0)
      if (!m) return null
      m.scrollIntoView?.({ block: 'nearest' })
      const r = m.getBoundingClientRect()
      if (r.width < 3 || r.height < 3) return null
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: (m.textContent || '').trim() }
    }, skill)

    // Tab after the skill saves it as a new chip. Enter or a click on the
    // option REPLACED the previous skill (chips stayed at 2 for 6 skills),
    // so they are only a fallback when Tab added nothing.
    await page.keyboard.press('Tab').catch(() => {})
    await moreChips(page, c0.count, 600)
    let c1 = await countSkillChips(page)
    if (c1.count <= c0.count) {
      log(ctx, `  skill "${skill}": Tab added nothing — highlighting the match and pressing Tab again`)
      const f4 = await ensureFocus(page, input, ctx, 'Skills')
      if (f4.focused) {
        try { await pasteText(page, input, String(skill)) } catch {}
        await sleep(900)
        await page.keyboard.press('ArrowDown').catch(() => {})
        await sleep(200)
        await page.keyboard.press('Tab').catch(() => {})
        await moreChips(page, c0.count, 600)
        c1 = await countSkillChips(page)
      }
    }
    if (c1.count <= c0.count && optBox) {
      await page.mouse.click(optBox.x, optBox.y, { delay: 30 })
      await sleep(500)
      await page.keyboard.press('Tab').catch(() => {})
      await sleep(400)
      c1 = await countSkillChips(page)
    }

    log(ctx, c1.count > c0.count
      ? `✓ skill: "${skill}" (chips ${c0.count} → ${c1.count})`
      : `✗ skill: "${skill}" NOT added (chips still ${c1.count})`,
      c1.count > c0.count ? 'info' : 'warn')

    const f3 = await ensureFocus(page, input, ctx, 'Skills')
    if (!f3.focused) { log(ctx, `✗ Skills: could not re-focus after "${skill}"`, 'warn'); break }
  }

  const after = await countSkillChips(page)
  log(ctx, `Skills: final chip count = ${after.count}`)
  await closeAnyPanel(page)
  return after.count > before.count
}

/**
 * v16.7 — Date with DIAGNOSTIC when typing fails.
 * Logs the label HTML, every candidate input, and which one we picked.
 */
/**
 * Musaned's passport dates are ng-bootstrap calendars (<app-calendar> with a
 * read-only input[ngbDatepicker]). Text put into that input shows, but the
 * form never gets the date — Save stays blocked. So the date is picked the
 * way a person does: open the calendar, choose year and month, click the day.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function dateParts(value) {
  const s = String(value || '').trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return { y: +m[1], m: +m[2], d: +m[3] }
  const t = new Date(s)
  return isNaN(t) ? null : { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() }
}

async function isNgbCalendar(page, labelText) {
  return page.evaluate((w) => {
    const norm = (x) => (x || '').toLowerCase().replace(/\*/g, '').replace(/\s+/g, ' ').trim()
    const label = Array.from(document.querySelectorAll('label')).find(l => norm(l.textContent) === norm(w))
    const forId = label?.getAttribute('for')
    const host = (forId && document.querySelector(`app-calendar[formcontrolname="${forId}"]`)) || label?.parentElement?.querySelector('app-calendar')
    if (!host) return null
    const inp = host.querySelector('input')
    return { ngb: !!inp?.hasAttribute('ngbdatepicker'), disabled: !!inp?.disabled, value: inp?.value || '' }
  }, labelText).catch(() => null)
}

async function fillNgbDate(page, labelText, dateValue, ctx) {
  const want = dateParts(dateValue)
  if (!want) { log(ctx, `✗ ${labelText}: cannot read the date "${dateValue}"`, 'warn'); return false }
  let cal = await isNgbCalendar(page, labelText)
  // Expiry opens a moment after the issue date is picked: give it 3 s.
  for (let i = 0; cal?.disabled && i < 6; i++) { await sleep(500); cal = await isNgbCalendar(page, labelText) }
  if (cal?.disabled) { log(ctx, `  ${labelText}: Musaned keeps this date locked (it fills it itself) — left as it is`); return true }

  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.keyboard.press('Escape').catch(() => {})
    // Open the calendar (its icon, else the input).
    const opened = await page.evaluate((w) => {
      const norm = (x) => (x || '').toLowerCase().replace(/\*/g, '').replace(/\s+/g, ' ').trim()
      const label = Array.from(document.querySelectorAll('label')).find(l => norm(l.textContent) === norm(w))
      const forId = label?.getAttribute('for')
      const host = (forId && document.querySelector(`app-calendar[formcontrolname="${forId}"]`)) || label?.parentElement?.querySelector('app-calendar')
      if (!host) return false
      host.scrollIntoView({ block: 'center' })
      const icon = host.querySelector('em, i, .fa-calendar, button')
      ;(icon || host.querySelector('input'))?.click()
      return true
    }, labelText).catch(() => false)
    if (!opened) { log(ctx, `✗ ${labelText}: calendar not found`, 'warn'); return false }
    const shown = await page.waitForSelector('ngb-datepicker', { visible: true, timeout: 4000 }).then(() => true, () => false)
    if (!shown) {
      // the icon did nothing: try the input itself
      await page.evaluate((w) => {
        const norm = (x) => (x || '').toLowerCase().replace(/\*/g, '').replace(/\s+/g, ' ').trim()
        const label = Array.from(document.querySelectorAll('label')).find(l => norm(l.textContent) === norm(w))
        const forId = label?.getAttribute('for')
        document.querySelector(`app-calendar[formcontrolname="${forId}"] input`)?.click()
      }, labelText).catch(() => {})
      if (!(await page.waitForSelector('ngb-datepicker', { visible: true, timeout: 3000 }).then(() => true, () => false))) {
        log(ctx, `  ${labelText}: the calendar did not open (try ${attempt}/3)`, 'warn'); continue
      }
    }

    // Year and month: the calendar's own selects (else its arrows).
    const nav = await page.evaluate(async ({ y, m }) => {
      const dp = document.querySelector('ngb-datepicker')
      const sleep = (ms) => new Promise(r => setTimeout(r, ms))
      const sels = Array.from(dp.querySelectorAll('select'))
      const yearSel = sels.find(s => /year/i.test(s.title || s.getAttribute('aria-label') || '')) || sels[1]
      const monthSel = sels.find(s => /month/i.test(s.title || s.getAttribute('aria-label') || '')) || sels[0]
      const choose = (sel, v) => {
        const opt = Array.from(sel.options).find(o => Number(o.value) === v || o.textContent.trim() === String(v))
        if (!opt) return false
        sel.value = opt.value
        sel.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      }
      if (yearSel && monthSel) {
        const okY = choose(yearSel, y); await sleep(150)
        const okM = choose(monthSel, m); await sleep(250)
        return { how: 'selects', okY, okM }
      }
      // Arrows: step until the shown month is the wanted one.
      const months = ['january','february','march','april','may','june','july','august','september','october','november','december']
      for (let i = 0; i < 1500; i++) {
        const title = (dp.querySelector('.ngb-dp-month-name, .ngb-dp-navigation-select, .ngb-dp-header')?.textContent || '').toLowerCase()
        const ty = Number((title.match(/(19|20)\d{2}/) || [])[0]); const tm = months.findIndex(x => title.includes(x)) + 1
        if (ty === y && tm === m) return { how: 'arrows', okY: true, okM: true }
        const back = ty > y || (ty === y && tm > m)
        const btn = dp.querySelector(back ? '.ngb-dp-arrow:not(.right) button, [aria-label*="Previous" i]' : '.ngb-dp-arrow.right button, [aria-label*="Next" i]')
        if (!btn || !ty || !tm) return { how: 'arrows', okY: false, okM: false }
        btn.click(); await sleep(20)
      }
      return { how: 'arrows', okY: false, okM: false }
    }, want).catch(e => ({ how: 'error ' + e.message }))

    // The day: by its label ("Friday, March 6, 2026"), else by its number in this month.
    const clicked = await page.evaluate(({ y, m, d, monthName }) => {
      const dp = document.querySelector('ngb-datepicker')
      const days = Array.from(dp.querySelectorAll('.ngb-dp-day, [ngbdatepickerdayview]'))
      const usable = (el) => !el.classList.contains('disabled') && !el.classList.contains('hidden') &&
        !el.querySelector('.text-muted, .outside') && el.getAttribute('aria-disabled') !== 'true'
      let t = days.find(el => (el.getAttribute('aria-label') || '').includes(`${monthName} ${d}, ${y}`))
      if (!t) t = days.find(el => usable(el) && (el.textContent || '').trim() === String(d))
      if (!t) return false
      ;(t.querySelector('[ngbdatepickerdayview], .btn-light, div') || t).click()
      t.click()
      return true
    }, { ...want, monthName: MONTHS[want.m - 1] }).catch(() => false)
    await sleep(500)

    const after = await isNgbCalendar(page, labelText)
    if (clicked && after?.value) {
      log(ctx, `✓ ${labelText} = "${after.value}" (picked in the calendar: ${nav.how})`)
      await page.keyboard.press('Escape').catch(() => {})
      return true
    }
    log(ctx, `  ${labelText}: calendar pick did not stick (try ${attempt}/3, ${nav.how}, year ${nav.okY}, month ${nav.okM}, day ${clicked})`, 'warn')
  }
  log(ctx, `✗ ${labelText}: could not be picked — please choose it in the calendar by hand`, 'warn')
  return false
}

async function fillDateByLabel(page, labelText, dateValue, ctx) {
  // ng-bootstrap calendar (passport dates): pick it, never type into it.
  if ((await isNgbCalendar(page, labelText))?.ngb) return fillNgbDate(page, labelText, dateValue, ctx)

  if (!dateValue) { log(ctx, `⚠ ${labelText}: no value — skipped`, 'warn'); return false }
  log(ctx, `filling date ${labelText} → "${dateValue}"`)

  await closeAnyPanel(page)

  const { input, reason } = await findInputForLabel(page, labelText)
  if (!input) { log(ctx, `✗ ${labelText}: ${reason}`, 'warn'); return false }

  await ensureInView(page, input)

  // ─── Method 1: temporarily lift readOnly + native setter
  const ro = await input.evaluate(n => n.readOnly).catch(() => false)
  if (ro) {
    log(ctx, `  ${labelText}: input is readOnly — trying native setter with readonly lifted`)
    const r1 = await input.evaluate((node, val) => {
      const prevRo = node.readOnly
      const prevDisabled = node.disabled
      try {
        node.readOnly = false
        node.disabled = false
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(node, val)
        node.dispatchEvent(new Event('input',  { bubbles: true }))
        node.dispatchEvent(new Event('change', { bubbles: true }))
        node.dispatchEvent(new Event('blur',   { bubbles: true }))
        return { ok: node.value === val, actual: node.value }
      } finally {
        node.readOnly = prevRo
        node.disabled = prevDisabled
      }
    }, String(dateValue)).catch(e => ({ ok: false, error: e.message }))

    if (r1.ok) {
      log(ctx, `✓ ${labelText} = "${r1.actual}" (readonly-lifted)`)
      await sleep(400)
      return true
    }
    log(ctx, `  ${labelText}: readonly-lift didn't stick (${r1.error || r1.actual})`, 'warn')
  }

  // ─── Method 2: click calendar icon → panel opens → inner typeable input
  log(ctx, `  ${labelText}: opening calendar via icon`)
  const iconBox = await input.evaluate((node) => {
    const wrapper = node.closest('app-calendar, p-calendar, p-datepicker, .p-calendar, .p-datepicker, .p-inputwrapper, .app-calendar') || node.parentElement
    if (!wrapper) return null
    const icon = wrapper.querySelector('.p-datepicker-trigger, .p-datepicker-dropdown, .p-calendar-trigger, .p-input-icon-right i, i.fa-calendar, i.pi-calendar, button')
    if (!icon) return null
    const r = icon.getBoundingClientRect()
    if (r.width < 3 || r.height < 3) return null
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }).catch(() => null)

  if (iconBox) {
    await page.mouse.click(iconBox.x, iconBox.y, { delay: 30 })
    await sleep(800)

    // Panel usually renders a typeable input
    const panelInput = await page.evaluateHandle(() => {
      const sels = [
        '.p-datepicker-panel input.p-inputtext',
        '.p-datepicker-panel input',
        '.p-datepicker .p-datepicker-input',
        '[role="dialog"] .p-datepicker-input',
        '.p-overlaypanel input',
        'p-datepicker input:not([readonly])',
        '.p-datepicker-input:not([readonly])',
      ]
      for (const sel of sels) {
        const els = document.querySelectorAll(sel)
        for (const el of els) {
          if (el.tagName === 'INPUT' && !el.readOnly && !el.disabled) return el
        }
      }
      return null
    })
    const pInput = panelInput.asElement()
    if (pInput) {
      await pInput.click({ clickCount: 3, delay: 30 })
      await sleep(200)
      await page.keyboard.press('Backspace').catch(() => {})
      await pasteText(page, pInput, String(dateValue))
      await sleep(600)
      await page.keyboard.press('Enter').catch(() => {})
      await sleep(500)

      const v = await input.evaluate(n => n.value).catch(() => '')
      if (v && v.trim()) {
        log(ctx, `✓ ${labelText} = "${v}" (via panel input)`)
        return true
      }
    }

    // ─── Method 3: navigate to correct day cell
    // Parse target date
    const parsed = (() => {
      const s = String(dateValue).trim()
      const m = s.match(/^([A-Za-z]+)\s+(\d{1,2}),\s+(\d{4})$/)
      if (m) {
        const months = ['January','February','March','April','May','June','July','August','September','October','November','December']
        const mo = months.indexOf(m[1])
        if (mo >= 0) return { year: parseInt(m[3], 10), month: mo + 1, day: parseInt(m[2], 10) }
      }
      const d = new Date(s)
      if (!isNaN(d.getTime())) return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() }
      return null
    })()

    if (parsed) {
      // Try clicking the day cell text in the visible month grid
      const dayClicked = await page.evaluate(({ y, m, d }) => {
        // Navigate using the header month/year selects if available
        const headerSelects = document.querySelectorAll(
          '.p-datepicker-panel select, .p-datepicker select'
        )
        // PrimeNG datepicker has month panel + year panel triggered by header text
        const dayCells = Array.from(document.querySelectorAll(
          '.p-datepicker-panel td, .p-datepicker td, .p-datepicker-panel .p-datepicker-day, [role="gridcell"]'
        ))
        // Check if the header shows our target month/year
        const headerText = (document.querySelector('.p-datepicker-title, .p-datepicker-header')?.textContent || '').toLowerCase()
        const monthNames = ['january','february','march','april','may','june','july','august','september','october','november','december']
        const wantMonth = monthNames[m - 1]
        const wantYear = String(y)
        const headerMatches = headerText.includes(wantMonth) && headerText.includes(wantYear)
        if (!headerMatches) return { ok: false, reason: 'header-mismatch', header: headerText }

        const target = dayCells.find(td => {
          const t = (td.textContent || '').trim()
          return t === String(d) && !td.classList.contains('p-disabled') && !td.classList.contains('p-datepicker-other-month')
        })
        if (!target) return { ok: false, reason: 'day-not-found' }
        target.click()
        return { ok: true }
      }, parsed)

      if (dayClicked.ok) {
        await sleep(500)
        const v = await input.evaluate(n => n.value).catch(() => '')
        if (v && v.trim()) {
          log(ctx, `✓ ${labelText} = "${v}" (via day cell)`)
          return true
        }
      } else {
        log(ctx, `  ${labelText}: could not click day — ${dayClicked.reason}${dayClicked.header ? ' (header="' + dayClicked.header + '")' : ''}`, 'warn')
      }
    }
  } else {
    log(ctx, `  ${labelText}: no calendar icon found`, 'warn')
  }

  log(ctx, `✗ ${labelText}: all methods failed`, 'warn')
  return false
}

// ============================================================================
// PERSONAL PHOTO — DB resolve + modal upload (v17.3)
// ============================================================================

let _dbPromise = null
function getDb() {
  if (!_dbPromise) {
    _dbPromise = (async () => {
      try {
        const mod = await import('../config/database.js')
        const db = mod.default || mod.knex || mod.db || null
        return (db && typeof db === 'function') ? db : null
      } catch { return null }
    })()
  }
  return _dbPromise
}

/** Recursive basename search (files first, then dirs). */
function findFileDeep(name, dir, depth = 0, maxDepth = 5) {
  if (depth > maxDepth) return null
  let entries = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return null }
  for (const e of entries) {
    if (e.isFile() && e.name.toLowerCase() === name.toLowerCase()) return path.join(dir, e.name)
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const hit = findFileDeep(name, path.join(dir, e.name), depth + 1, maxDepth)
    if (hit) return hit
  }
  return null
}

/**
 * Resolve the personal photo:
 *  1) absolute paths passed via ctx / profile columns
 *  2) DB: profile_fields('Photo') → files (newest, image/*, ≤5MB)
 */
async function resolvePersonalPhotoPath(ctx) {
  // Only a real file from the profile's Photo field. No guessing on disk and
  // no ctx.photoPath: both used to pick the face cut from the PASSPORT
  // ("<name>_photo.jpg"), which Musaned then showed as the personal photo.
  const pid = ctx.profileId ?? ctx.profile?.id ?? null
  if (pid == null) return { path: null, source: 'no-profile-id' }
  const db = await getDb()
  if (!db) return { path: null, source: 'no-db' }
  try {
    const r = await personalPhotoFile(db, pid)
    if (r.path) return { path: r.path, source: `db:Photo (file #${r.id})` }
    return { path: null, source: r.passportCropOnly ? 'passport-crop-only' : 'db-miss', passportCropOnly: r.passportCropOnly }
  } catch (e) {
    log(ctx, `photo DB resolve failed: ${e.message}`, 'warn')
    return { path: null, source: 'db-error' }
  }
}

/**
 * Put `window.__adalPhotoModal()` into the page: it returns the open
 * "Personal Photo Upload" window, or null. It first tries the usual dialog
 * containers, then any visible box holding the window's title or dropzone
 * text together with a file input or a Confirm/Cancel button — so it still
 * works if Musaned renders the window without Bootstrap's modal classes.
 */
async function installPhotoModalFinder(page) {
  await page.evaluate((sels, titleSrc, dzSrc) => {
    window.__adalPhotoModal = () => {
      const re = new RegExp(`${titleSrc}|${dzSrc}`, 'i')
      const vis = (e) => {
        const r = e.getBoundingClientRect()
        const cs = getComputedStyle(e)
        return r.width > 100 && r.height > 50 && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0'
      }
      for (const d of document.querySelectorAll(sels)) {
        if (re.test(d.textContent || '') && vis(d)) return d
      }
      const hits = Array.from(document.querySelectorAll('body *'))
        .filter(e => e.children.length < 6 && re.test(e.textContent || ''))
      for (const h of hits) {
        let n = h
        for (let i = 0; i < 8 && n && n !== document.body; i++, n = n.parentElement) {
          const hasControls = n.querySelector('input[type="file"]') ||
            Array.from(n.querySelectorAll('button')).some(b => /^(confirm|cancel)$/i.test((b.textContent || '').trim()))
          if (hasControls && vis(n)) return n
        }
      }
      return null
    }
  }, PHOTO_MODAL_SELS, PHOTO_MODAL_SRC, DROPZONE_SRC).catch(() => {})
}

function photoModalHandles(page) {
  return page.evaluateHandle((sels, reSrc) => {
    const re = new RegExp(reSrc, 'i')
    const dlgs = (window.__adalPhotoModal ? [window.__adalPhotoModal()].filter(Boolean) : Array.from(document.querySelectorAll(sels)).filter(d => re.test(d.textContent || '')))
    return dlgs[0] || null
  }, PHOTO_MODAL_SELS, PHOTO_MODAL_SRC)
}

async function photoModalOpen(page) {
  return await page.evaluate((sels, reSrc) => {
    const re = new RegExp(reSrc, 'i')
    if (window.__adalPhotoModal) return !!window.__adalPhotoModal()
    return Array.from(document.querySelectorAll(sels))
      .some(d => re.test(d.textContent || '') && d.getBoundingClientRect().width > 100)
  }, PHOTO_MODAL_SELS, PHOTO_MODAL_SRC).catch(() => false)
}

async function cancelPhotoModal(page) {
  await page.evaluate((sels, reSrc) => {
    const re = new RegExp(reSrc, 'i')
    const dlgs = (window.__adalPhotoModal ? [window.__adalPhotoModal()].filter(Boolean) : Array.from(document.querySelectorAll(sels)).filter(d => re.test(d.textContent || '')))
    for (const d of dlgs) {
      const b = Array.from(d.querySelectorAll('button, a, [role="button"]'))
        .find(x => /^cancel$/i.test((x.textContent || '').trim()))
      if (b) { b.click(); return }
      const x = d.querySelector('.p-dialog-header-close, .p-dialog-header-icon, button[aria-label="Close"], .close')
      if (x) x.click()
    }
  }, PHOTO_MODAL_SELS, PHOTO_MODAL_SRC).catch(() => {})
  await sleep(600)
}

/**
 * v17.3 — Personal photo upload.
 * Flow: click "Upload personal photo" → WAIT for the "Personal Photo Upload"
 * modal → put the file into the modal's hidden <input type=file> (or click the
 * dropzone and intercept the native chooser) → click CONFIRM → wait for close.
 */
export async function uploadPersonalPhoto(page, ctx) {
  const resolved = await resolvePersonalPhotoPath(ctx)
  const photoPath = resolved.path
  log(ctx, `personal photo: resolved = ${photoPath || 'NONE'} (source: ${resolved.source})`)
  if (!photoPath) { log(ctx, '⚠ no personal photo resolved — skipping', 'warn'); return { ok: false, reason: 'no-photo-path' } }
  if (!fs.existsSync(photoPath)) { log(ctx, '⚠ resolved photo missing on disk', 'warn'); return { ok: false, reason: 'file-missing' } }

  // The run tab catches file dialogs (tabManager): while this is armed, any
  // dialog the page opens gets the photo and the system window never shows.
  let chooserAccepted = false
  expectFile(page, photoPath, 120000).then(ok => {
    if (ok) { chooserAccepted = true; log(ctx, '✓ photo handed to the page\'s file dialog') }
  })

  // ── 1) click the "Upload personal photo" link ───────────────────────
  await installPhotoModalFinder(page)
  const target = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('a, button, [role="button"]'))
    const matches = all.filter(e => /upload\s+personal\s+photo/i.test((e.textContent || '').trim()) && e.children.length <= 2)
    if (!matches.length) return null
    matches.sort((a, b) => (a.tagName === 'A' ? 0 : 1) - (b.tagName === 'A' ? 0 : 1))
    const el = matches[0]
    document.querySelectorAll('[data-adal-photo-btn]').forEach(e => e.removeAttribute('data-adal-photo-btn'))
    el.setAttribute('data-adal-photo-btn', '1')
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
    return { tag: el.tagName }
  })
  if (!target) {
    disarmFile(page)
    log(ctx, '✗ "Upload personal photo" not found', 'warn')
    return { ok: false, reason: 'not-found' }
  }
  // Measure AFTER the scroll has settled, and make sure the point really is
  // on the button (not under the chat bubble, a banner, or a stale position).
  await sleep(500)
  const pt = await page.evaluate(() => {
    const el = document.querySelector('[data-adal-photo-btn]')
    if (!el) return null
    const r = el.getBoundingClientRect()
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    const hit = document.elementFromPoint(x, y)
    return { x, y, onTarget: !!hit && (hit === el || el.contains(hit)) }
  })
  const domClick = () => page.evaluate(() => {
    const el = document.querySelector('[data-adal-photo-btn]')
    if (el) el.click()
    return !!el
  }).catch(() => false)

  if (pt && pt.onTarget) {
    log(ctx, `clicking <${target.tag}> Upload personal photo at ${Math.round(pt.x)},${Math.round(pt.y)}`)
    await page.mouse.move(pt.x, pt.y, { steps: 6 }); await sleep(80)
    await page.mouse.down(); await sleep(50); await page.mouse.up()
  } else {
    log(ctx, `"Upload personal photo" is covered or off-screen — clicking it directly`)
    await domClick()
  }

  // ── 2) wait for the modal (or a direct chooser) ─────────────────────
  const waitForModal = async (ms) => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      if (chooserAccepted) return false
      if (await photoModalOpen(page)) return true
      await sleep(250)
    }
    return false
  }
  let open = await waitForModal(6000)
  if (!open && !chooserAccepted) {
    log(ctx, 'photo window not open yet — clicking "Upload personal photo" again (direct click)')
    await domClick()
    open = await waitForModal(12000)
  }
  if (chooserAccepted && !open) {
    disarmFile(page)
    log(ctx, '✓ photo accepted via native chooser (no modal)')
    await sleep(2500)
    return { ok: true, via: 'filechooser-direct' }
  }
  if (!open) {
    disarmFile(page)
    log(ctx, '✗ Personal Photo Upload modal did not appear', 'warn')
    await diagnoseMusanedPage(page, ctx, 'photo-modal-missing')
    return { ok: false, reason: 'modal-did-not-open' }
  }
  log(ctx, '✓ Personal Photo Upload modal is open')
  await sleep(600)

  // ── 3) place the file inside the modal ──────────────────────────────
  let uploaded = false
  let viaInput = false
  const modalInput = (await page.evaluateHandle((sels, reSrc) => {
    const re = new RegExp(reSrc, 'i')
    const dlgs = (window.__adalPhotoModal ? [window.__adalPhotoModal()].filter(Boolean) : Array.from(document.querySelectorAll(sels)).filter(d => re.test(d.textContent || '')))
    for (const d of dlgs) { const inp = d.querySelector('input[type="file"]'); if (inp) return inp }
    return null
  }, PHOTO_MODAL_SELS, PHOTO_MODAL_SRC)).asElement()

  if (modalInput) {
    try {
      await modalInput.uploadFile(photoPath)
      uploaded = true; viaInput = true
      log(ctx, '✓ photo set on modal file input')
    } catch (e) { log(ctx, `✗ modal input upload failed: ${e.message}`, 'warn') }
  }
  if (!uploaded) {
    log(ctx, 'no file input in modal — clicking dropzone (chooser listener armed)')
    const dz = await page.evaluate((sels, reSrc, dzSrc) => {
      const re = new RegExp(reSrc, 'i'), dzRe = new RegExp(dzSrc, 'i')
      const dlgs = (window.__adalPhotoModal ? [window.__adalPhotoModal()].filter(Boolean) : Array.from(document.querySelectorAll(sels)).filter(d => re.test(d.textContent || '')))
      for (const d of dlgs) {
        const el = Array.from(d.querySelectorAll('div, span, a, button, label, p'))
          .filter(e => dzRe.test(e.textContent || ''))
          .sort((a, b) => (a.textContent || '').length - (b.textContent || '').length)[0]
        if (el) { const r = el.getBoundingClientRect(); if (r.width > 10) return { x: r.left + r.width / 2, y: r.top + r.height / 2 } }
      }
      return null
    }, PHOTO_MODAL_SELS, PHOTO_MODAL_SRC, DROPZONE_SRC)
    if (dz) {
      await page.mouse.move(dz.x, dz.y, { steps: 5 }); await sleep(60)
      await page.mouse.down(); await sleep(40); await page.mouse.up()
      const t1 = Date.now()
      while (Date.now() - t1 < 5000 && !chooserAccepted) await sleep(200)
      uploaded = chooserAccepted
    }
  }
  await sleep(1500) // let preview render / CONFIRM enable
  if (!uploaded) {
    log(ctx, '✗ could not place photo into modal — cancelling', 'warn')
    disarmFile(page)
    await cancelPhotoModal(page)
    return { ok: false, reason: 'upload-failed' }
  }

  // ── 4) click CONFIRM and wait for the modal to close ────────────────
  let confirmed = false
  for (let attempt = 0; attempt < 3 && !confirmed; attempt++) {
    const btn = await page.evaluate((sels, reSrc) => {
      const re = new RegExp(reSrc, 'i')
      const dlgs = (window.__adalPhotoModal ? [window.__adalPhotoModal()].filter(Boolean) : Array.from(document.querySelectorAll(sels)).filter(d => re.test(d.textContent || '')))
      for (const d of dlgs) {
        const b = Array.from(d.querySelectorAll('button, [role="button"]'))
          .find(x => /^confirm$/i.test((x.textContent || '').trim()))
        if (!b) continue
        if (b.disabled) return { disabled: true }
        const r = b.getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      }
      return null
    }, PHOTO_MODAL_SELS, PHOTO_MODAL_SRC)
    if (!btn) break
    if (btn.disabled) { log(ctx, '  CONFIRM disabled — waiting'); await sleep(1200); continue }
    await page.mouse.move(btn.x, btn.y, { steps: 5 }); await sleep(60)
    await page.mouse.down(); await sleep(40); await page.mouse.up()
    log(ctx, '✓ clicked CONFIRM')
    const t2 = Date.now()
    while (Date.now() - t2 < 8000) { if (!(await photoModalOpen(page))) break; await sleep(250) }
    confirmed = !(await photoModalOpen(page))
    if (!confirmed) await sleep(800)
  }
  disarmFile(page)

  if (!confirmed) {
    log(ctx, '⚠ modal still open after CONFIRM — cancelling', 'warn')
    await diagnoseMusanedPage(page, ctx, 'photo-confirm-stuck')
    await cancelPhotoModal(page)
    return { ok: false, reason: 'confirm-failed' }
  }
  log(ctx, '✓ personal photo uploaded & confirmed')
  await sleep(2000)
  return { ok: true, via: viaInput ? 'modal-input' : 'dropzone-chooser' }
}

async function clickAcknowledge(page, ctx) {
  const result = await page.evaluate(() => {
    const cb = document.getElementById('confirmCheck') ||
      Array.from(document.querySelectorAll('input[type="checkbox"]'))
        .find(c => /i\s+acknowledge\s+that\s+the\s+candidate/i.test(
          c.closest('div, label')?.textContent || ''))
    if (!cb) return { ok: false, reason: 'not-found' }
    if (cb.checked) return { ok: true, already: true }
    cb.click()
    return { ok: true, clicked: true }
  })
  if (result.already) { log(ctx, '✓ acknowledge already checked'); return true }
  if (!result.ok) { log(ctx, `acknowledge: ${result.reason}`, 'warn'); return false }
  await sleep(300)
  const verified = await page.evaluate(() => document.getElementById('confirmCheck')?.checked ?? null)
  log(ctx, verified ? '✓ acknowledge checked' : '⚠ acknowledge unclear', verified ? 'info' : 'warn')
  return !!verified
}

// ============================================================================
// STEP 6.5 — Details (v16.7)
// ============================================================================

async function stepFillCandidateDetails$raw(page, ctx) {
  log(ctx, '=== stepFillCandidateDetails v16.7 starting ===')
  await diagnoseMusanedPage(page, ctx, 'details-entry')
  const startUrl = page.url()

  await page.evaluate(() => {
    window.__MUSANED_BLOCK_SAVE__ = true
    if (window.__MUSANED_SAVE_BLOCKER_INSTALLED__) return
    window.__MUSANED_SAVE_BLOCKER_INSTALLED__ = true
    const isSaveButton = (el) => {
      for (let i = 0; i < 6 && el; i++) {
        if (el.tagName === 'BUTTON' || el.getAttribute?.('role') === 'button' ||
            (el.tagName === 'INPUT' && (el.type === 'submit' || el.type === 'button'))) {
          const t = (el.textContent || el.value || '').trim().toLowerCase()
          if (t === 'save' || t === 'حفظ') return true
        }
        el = el.parentElement
      }
      return false
    }
    const block = (e) => {
      if (!window.__MUSANED_BLOCK_SAVE__) return
      if (isSaveButton(e.target)) {
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation()
        return false
      }
    }
    for (const ev of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']) {
      document.addEventListener(ev, block, true)
    }
    document.addEventListener('keydown', (e) => {
      if (!window.__MUSANED_BLOCK_SAVE__) return
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const tag = (document.activeElement?.tagName || '').toUpperCase()
        if (tag === 'TEXTAREA') return
        if (document.activeElement?.closest?.(
          '.p-datepicker, .p-calendar, .p-autocomplete, .p-select, .p-dropdown'
        )) return
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation()
      }
    }, true)
  })

  try {
    try {
      await page.waitForFunction(
        () => /add\s+candidate/i.test(document.body?.innerText || '') &&
              !!document.querySelector('input[placeholder="Relative name"]'),
        { timeout: 30000, polling: 300 }
      )
    } catch { log(ctx, '⚠ form not detected — proceeding', 'warn') }
    await sleep(800)

    const profile = ctx.profile || {}
    const maritalStatusRaw = String(profile.marital_status || '').trim()
    const religionRaw      = String(profile.religion || '').trim()
    const mobileRaw        = String(profile.phone_number || '').trim()
    let   agencyEmail      = String(ctx.agencyEmail || ctx.agency_email || '').trim()
    let   employeeName     = String(ctx.employeeName || ctx.employee_name ||
      ctx.activeEmployee?.name || ctx.user?.name || '').trim()

    // PATCH 3 — DB fallback for agencyEmail
    if (!agencyEmail) {
      try {
        const db = await getDb()
        if (db) {
          const row = await db('settings').whereIn('key', ['agency_email', 'agencyEmail', 'email']).first().catch(() => null)
          if (row) agencyEmail = String(row.value ?? row.setting_value ?? '').trim()
        }
      } catch {}
      if (!agencyEmail) log(ctx, '⚠ agencyEmail missing — pass ctx.agencyEmail or store settings.agency_email', 'warn')
    }

    // PATCH 4 — DB fallback for employeeName: the machine's active operator
    // (device-login bound employee). "Relative name" is filled with this.
    if (!employeeName) {
      try {
        const db = await getDb()
        if (db) {
          const { getActiveEmployee } = await import('./activeEmployee.js')
          const active = await getActiveEmployee(db)
          if (active?.name) employeeName = active.name
        }
      } catch {}
      if (!employeeName) log(ctx, '⚠ employeeName missing — pass ctx.employeeName (active employee) when triggering the workflow', 'warn')
    }

    const relativePhoneRaw = String(profile.emergency_phone || profile.phone_number || '').trim()
    const mobileNumber  = cleanPhone(mobileRaw)
    const relativePhone = relativeNumber(relativePhoneRaw)
    const maritalStatus = maritalStatusRaw
      ? (maritalStatusRaw.toUpperCase() === 'MARRIED' ? 'Married' : 'Single') : ''
    const religion = religionRaw
      ? (/muslim|islam/i.test(religionRaw) ? 'Muslim' : 'Non Muslim') : ''

    const jobTitle        = 'House Maid'
    const education       = 'Preparatory School'
    const languages       = 'None'
    // Number Of Children comes from the profile (was hardcoded to '0').
    const rawChildren = profile.children_count ?? profile.childrenCount ?? ctx.children_count
    const childrenCount = (rawChildren !== undefined && rawChildren !== null && String(rawChildren).trim() !== '')
      ? String(rawChildren).trim()
      : '0'
    // Work experience from the profile (default 'No experience').
    const experience      = profile.work_experience === 'Have experience' ? 'Have experience' : 'No experience'
    // Beirut is a city: Musaned's country list has Lebanon.
    const experienceCountry = experience === 'Have experience' ? String(profile.experience_country || '').trim().replace(/^beirut$/i, 'Lebanon') : ''
    const experienceYears   = experience === 'Have experience' && Number(profile.experience_years) > 0
      ? String(Number(profile.experience_years)) : ''
    const city            = 'Addis Ababa'
    const address         = 'Kolfe Keraniyo'
    const relativeAddress = 'Addis Ababa'
    const DEFAULT_SKILLS = [
      'Babysitting', 'Hard worker', 'Nanny',
      'Washing & ironing clothes', 'Dusting & cleaning', 'Washing kitchen dishes',
    ]
    const skills = Array.isArray(ctx.defaultSkills) && ctx.defaultSkills.length ? ctx.defaultSkills : DEFAULT_SKILLS
    // Ethiopian passports are issued in Addis Ababa (not the birth place).
    const passportIssuePlace = 'Addis Ababa'
    const passportIssueDate  = formatMusanedDate(profile.passport_issue_date)
    const passportExpiryDate = formatMusanedDate(profile.passport_expiry_date)

    log(ctx, `resolved: marital="${maritalStatus}" religion="${religion}" mobile="${mobileNumber}" ` +
      `issueDate="${passportIssueDate}" expiryDate="${passportExpiryDate}"`)

    // ─── Personal photo first ────────────────────────────────────────
    const photo = await uploadPersonalPhoto(page, ctx)
    if (!photo?.ok) {
      // Never report the form ready without the photo.
      throw new Error(`Personal photo was not uploaded to Musaned (${photo?.reason || 'unknown'})`)
    }
    await sleep(500)

    // ─── Radios ──────────────────────────────────────────────────────
    await clickRadioByLabel(page, 'Marital Status', maritalStatus, ctx)
    await clickRadioByLabel(page, 'Religion', religion, ctx)

    // ─── Dropdowns ───────────────────────────────────────────────────
    await typeAndCommitDropdown(page, 'Job', jobTitle, ctx)
    await noPanel(page, 400)
    await typeAndCommitDropdown(page, 'Education level', education, ctx)
    await noPanel(page, 400)
    await typeAndCommitDropdown(page, 'Languages', languages, ctx)
    await noPanel(page, 400)
    await typeAndCommitDropdown(page, 'Experience', experience, ctx)
    await noPanel(page, 400)
    let experienceFields = { country: null, years: null }
    if (experience === 'Have experience') {
      experienceFields = await fillExperienceDetails(page, { country: experienceCountry, years: experienceYears }, ctx)
    }

    // ─── Skills ──────────────────────────────────────────────────────
    await fillSkillsByTyping(page, skills, ctx)
    await sleep(500)

    // ─── Text fields ─────────────────────────────────────────────────
    await setFieldsByLabel(page, { 'Mobile Number': mobileNumber, 'E-Mail': agencyEmail, ...(pasteOn() && passportIssuePlace ? { 'Passport Issue Place': passportIssuePlace } : {}) }, ctx)
    await setFieldByLabel(page, 'Number Of Children', childrenCount, ctx)   // (a number box of its own kind)
    await enterInField(page, 'Number Of Children', ctx)

    // ─── Passport ────────────────────────────────────────────────────
    if (passportIssuePlace && !pasteOn()) await setFieldByLabel(page, 'Passport Issue Place', passportIssuePlace, ctx)
    if (passportIssueDate) {
      await fillDateByLabel(page, 'Passport Issue Date', passportIssueDate, ctx)
    }
    if (passportExpiryDate) await fillDateByLabel(page, 'Passport Expiry Date', passportExpiryDate, ctx)

    // ─── Address + Relative ──────────────────────────────────────────
    await setFieldsByLabel(page, {
      'City': city, 'Address': address, 'Relative name': employeeName, 'Relative kinship': 'cousin',
      'Relative phone': relativePhone, 'Relative address': relativeAddress,
    }, ctx)

    await clickAcknowledge(page, ctx)

    // ─── FINAL CHECK: re-read the form, refill whatever is still empty ──
    const want = {
      radios: { 'Marital Status': maritalStatus, 'Religion': religion },
      dropdowns: {
        'Job': jobTitle, 'Education level': education, 'Languages': languages, 'Experience': experience,
        ...(experienceFields.country ? { [experienceFields.country]: experienceCountry } : {}),
      },
      texts: {
        'Mobile Number': mobileNumber, 'E-Mail': agencyEmail, 'Number Of Children': childrenCount,
        'Passport Issue Place': passportIssuePlace,
        'City': city, 'Address': address,
        'Relative name': employeeName, 'Relative kinship': 'cousin',
        'Relative phone': relativePhone, 'Relative address': relativeAddress,
        ...(experienceFields.years ? { [experienceFields.years]: experienceYears } : {}),
      },
      dates: { 'Passport Issue Date': passportIssueDate },
      skills,
    }
    const stillEmpty = await verifyAndRefill(page, want, ctx)

    // ─── FINAL DUMP ──────────────────────────────────────────────────
    const dump = await page.evaluate(() => {
      const out = []
      const RADIO_GROUPS = ['marital status', 'religion']
      const norm = (s) => (s || '').toLowerCase().replace(/\s+/g, ' ').trim()
      const wanted = [
        'Marital Status', 'Religion', 'Job', 'Education level', 'Languages',
        'Experience', 'ID Number', 'Mobile Number', 'E-Mail', 'Number Of Children',
        'Passport Issue Place', 'Passport Issue Date', 'Passport Expiry Date',
        'City', 'Address',
        'Relative name', 'Relative kinship', 'Relative phone', 'Relative address',
      ]
      for (const w of wanted) {
        const label = Array.from(document.querySelectorAll('label'))
          .find(l => norm(l.textContent).replace(/\s*\*\s*$/, '').trim() === norm(w))
        if (!label) { out.push(`${w} = <label not found>`); continue }

        if (RADIO_GROUPS.includes(norm(w))) {
          let container = label.parentElement
          for (let i = 0; i < 6 && container; i++) {
            const checked = container.querySelector('input[type="radio"]:checked')
            if (checked) {
              const lbl = checked.id ? document.querySelector(`label[for="${checked.id}"]`) : null
              out.push(`${w} = [radio] "${(lbl?.textContent || checked.value || '').trim()}"`)
              break
            }
            container = container.parentElement
          }
          if (container) continue
          out.push(`${w} = <radio not found>`); continue
        }

        const forId = label.getAttribute('for')
        const el = forId ? document.getElementById(forId) : null
        if (el && el.tagName === 'INPUT') { out.push(`${w} = "${el.value}"`); continue }
        if (el) {
          const inner = el.querySelector('.p-autocomplete-input, .p-datepicker-input, input')
          if (inner) { out.push(`${w} = "${inner.value}"`); continue }
        }
        if (forId) {
          const byCtl = document.querySelector(`[formcontrolname="${forId}"]`)
          if (byCtl) {
            const inner = byCtl.tagName === 'INPUT' ? byCtl : byCtl.querySelector('input')
            if (inner) { out.push(`${w} = "${inner.value}"`); continue }
          }
        }
        const sib = label.nextElementSibling
        if (sib) {
          const inner = sib.querySelector?.('input') || (sib.tagName === 'INPUT' ? sib : null)
          if (inner) { out.push(`${w} = "${inner.value}"`); continue }
        }
        const needle = w.replace(/\s+/g, '').toLowerCase()
        const byPh = Array.from(document.querySelectorAll('input')).find(i =>
          (i.placeholder || '').replace(/\s+/g, '').toLowerCase().includes(needle))
        if (byPh) { out.push(`${w} = "${byPh.value}" (via placeholder)`); continue }
        out.push(`${w} = <unknown>`)
      }
      return out
    }).catch(() => [])
    log(ctx, '── FINAL FORM STATE ──\n' + dump.map(l => '  ' + l).join('\n'))

    const endUrl = page.url()
    if (endUrl !== startUrl) log(ctx, `⚠ URL CHANGED`, 'error')
    else log(ctx, '✓ URL unchanged — no accidental submission')

    await diagnoseMusanedPage(page, ctx, 'details-final')
    // One sound only: the notification below rings (no extra beep in the tab).
    await ctx.notify(
      `🔔 ${ctx.profileName}: Candidate form ready for manual SAVE`,
      stillEmpty.length
        ? `Please fill by hand before SAVE: ${stillEmpty.join(', ')}. Everything else is filled and acknowledged.`
        : `All fields filled and checked, acknowledge ticked. Review and click SAVE.`,
      'info', { confirm: true }
    )
    log(ctx, '✅ done — WAITING for manual SAVE.')
    return { ok: true, note: 'awaiting manual SAVE' }
  } finally {
    await page.evaluate(() => { window.__MUSANED_BLOCK_SAVE__ = false }).catch(() => {})
    log(ctx, '✓ SAVE blocker disabled')
  }
}

export async function stepSubmitCandidateForm(page, ctx) { return { ok: true } }

/**
 * After a person presses Save Musaned shows SAVED on the right for a moment,
 * so the page keeps note of it. The worker asks (savedOnPage) and closes the run.
 */
export async function watchForSaved(page) {
  await page.evaluate(() => {
    if (window.__adalSavedWatch) return
    window.__adalSavedWatch = true
    const said = (t) => /\bsaved\b|saved successfully|added successfully|تم الحفظ/i.test(t || '')
    const look = (n) => {
      const e = n.nodeType === 1 ? n : n.parentElement
      if (!e || e.closest('form') || e.closest('button')) return
      const t = e.textContent || ''
      if (t.length < 200 && said(t)) { window.__adalSaved = true; obs.disconnect() }
    }
    // Each changed part once, however many changes it had; off once Musaned said it.
    const obs = new MutationObserver(ms => { const seen = new Set(); for (const m of ms) { seen.add(m.target); m.addedNodes.forEach(n => seen.add(n)) } seen.forEach(look) })
    obs.observe(document.body, { childList: true, subtree: true, characterData: true })
  }).catch(() => {})
}
export const savedOnPage = (page) => page.evaluate(() => !!window.__adalSaved).catch(() => false)

// ============================================================================
// RUNNER
// ============================================================================

/**
 * One browser holds one Musaned sign-in. A run for another account waits for
 * the earlier runs to finish (the earliest run goes first, so two never wait
 * for each other), then signs in as its own account.
 */
async function waitForOtherAccounts(ctx, page = null) {
  if (!ctx.db || !ctx.account_id) return
  // Each Musaned account has a browser space of its own now (tabManager
  // spaceForAccount): another account's run is in another space — no waiting.
  // Only when this run's space could not be made (it is in the browser's own
  // space but is not its main account) does it wait as before.
  try {
    const { spaceForAccount } = await import('./tabManager.js')
    const own = page && page.browserContext() !== page.browser().defaultBrowserContext()
    const shouldOwn = page && await spaceForAccount(ctx.db, page.browser(), 'musaned', ctx.account_id).then(s => !!s).catch(() => false)
    if (own || !shouldOwn) return
  } catch {}
  for (let told = false; ;) {
    if (ctx.isCancelled?.()) { const e = new Error('Cancelled by user'); e.cancelled = true; throw e }
    const other = await ctx.db('automation_queue').where('status', 'running').where('workflow_id', 'like', 'musaned%')
      .where('id', '<', ctx.runId).whereNot('account_id', ctx.account_id).first('id').catch(() => null)
    if (!other) return
    if (!told) { told = true; log(ctx, `⏳ run #${other.id} is working on another Musaned account — waiting for it`) }
    await sleep(3000)
  }
}

// Runs in the page: the menu's Logout, when it shows. The innermost one: a link
// inside a list item is what really signs out, the item around it does nothing.
const logoutItem = () => [...document.querySelectorAll('a, button, li, .dropdown-item, [role="menuitem"]')]
  .filter(e => e.offsetParent !== null).reverse().find(e => /^\s*(log\s*out|sign\s*out|تسجيل الخروج|خروج)\s*$/i.test(e.innerText || ''))

// Runs in the page: the middle of the top-right menu's button, to press like a person.
const menuButton = () => {
  const kinds = '[data-bs-toggle], [data-toggle], .dropdown-toggle, button, a, img, svg'
  // Never anything in the menu itself: its links are small and top-right too, and one is Logout.
  const small = (e) => {
    const b = e.getBoundingClientRect()
    return b.width >= 12 && b.width <= 90 && b.height >= 12 && b.height <= 90 && b.top < 160 && b.left > innerWidth * 0.6 &&
      !e.closest('.dropdown-item, .dropdown-menu') && !/log\s*out|خروج/i.test(e.innerText || '')
  }
  const named = document.querySelector('.dropdown-item.fw-bold')?.closest('.dropdown, .nav-item, li')
  const el = [...(named?.querySelectorAll(kinds) || [])].find(small) || [...document.querySelectorAll(kinds)].filter(small)
    .sort((x, y) => y.getBoundingClientRect().right - x.getBoundingClientRect().right)[0]
  if (!el) return null
  const b = el.getBoundingClientRect()
  return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
}

/** Opens Musaned's top-right menu: where its button was (true if it stood open), null when it does not open. */
async function openUserMenu(page) {
  for (let i = 0; i < 16; i++) {
    if (await page.evaluate(`!!(${logoutItem})()`).catch(() => false)) return true
    const at = await page.evaluate(`(${menuButton})()`).catch(() => null)
    if (at) {
      await page.mouse.click(at.x, at.y).catch(() => {})
      await sleep(400)
      if (await page.evaluate(`!!(${logoutItem})()`).catch(() => false)) return at
    }
    await sleep(500)
  }
  return null
}

/** Who Musaned says is signed in: the name at the top of its menu, '' when it cannot be read. */
async function signedInUser(page) {
  const button = await openUserMenu(page)
  if (!button) return ''
  const who = await page.evaluate(`(() => {
    const bold = document.querySelector('.dropdown-item.fw-bold')?.textContent?.trim()
    if (bold) return bold
    let box = (${logoutItem})()
    while (box && (box.innerText || '').trim().split('\\n').filter(Boolean).length < 2) box = box.parentElement
    return (box?.innerText || '').trim().split('\\n')[0].trim()
  })()`).catch(() => '')
  // Closed from the same spot it was opened from.
  if (button.x) await page.mouse.click(button.x, button.y).catch(() => {})
  return String(who || '').toLowerCase()
}

/** Presses Logout in the menu and waits for Musaned to let go. */
async function pressLogout(page) {
  if (!(await openUserMenu(page))) return false
  await page.evaluate(`(${logoutItem})().click()`).catch(() => {})
  for (let i = 0; i < 30; i++) {
    await sleep(500)
    await page.evaluate(() => [...document.querySelectorAll('button')].filter(b => b.offsetParent !== null)
      .find(b => /^\s*(yes|ok|confirm|logout|نعم|موافق)\s*$/i.test(b.innerText || ''))?.click()).catch(() => {})
    const out = await page.evaluate(() => !!document.querySelector('input[type="password"]')).catch(() => false)
    if (out || !page.url().includes('tawtheeq.musaned.com.sa/dashboard') && !page.url().includes('tawtheeq.musaned.com.sa/hr-pool')) return true
  }
  return false
}

/**
 * Signs out of the wrong account the way a person does: in a new tab, so no
 * page of a run is touched, Musaned → top-right menu → Logout. Clearing its
 * cookies is what is left when the menu does not do it.
 */
async function logOutInNewTab(page, ctx) {
  let left = false
  // In the same browser space as the run (another space is another account).
  const tab = await page.browserContext().newPage().catch(() => newRunTab(page.browser()))
  try {
    if (!(await import('./browser.js').then(B => B.visiblePage(tab)).catch(() => true))) await tab.setViewport({ width: 1366, height: 900 }).catch(() => {})   // (never in a window a person sees)
    await tab.goto(DASHBOARD_URL, { waitUntil: 'domcontentloaded', timeout: 45000 })
    left = await pressLogout(tab)
  } catch (e) { log(ctx, `the new tab could not log out: ${e.message}`, 'warn') }
  finally { await tab.close().catch(() => {}) }
  if (left) log(ctx, '✓ logged out of the other account')
  else { log(ctx, 'Logout did not work: clearing the sign-in instead', 'warn'); await leaveMusaned(page) }
}

/** Leaves Musaned in the whole browser: cookies and page storage of the two sites. */
async function leaveMusaned(page) {
  const cdp = await page.target().createCDPSession()
  try {
    // (This tab's own space only: Network.* is the tab's, Storage.* would be the whole browser's.)
    const { cookies } = await cdp.send('Network.getAllCookies')
    for (const c of cookies.filter(c => /(^|\.)(musaned\.com\.sa|wahid\.sa)$/i.test(c.domain.replace(/^\./, '')))) {
      await cdp.send('Network.deleteCookies', { name: c.name, domain: c.domain, path: c.path })
    }
    // (Storage.* reaches the browser's own space: never from an account's own space,
    // where it would sign the main account out instead.)
    const ownSpace = page.browserContext() !== page.browser().defaultBrowserContext()
    if (!ownSpace) for (const origin of ['https://tawtheeq.musaned.com.sa', 'https://accounts.wahid.sa']) {
      await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage,indexeddb,service_workers,cache_storage' })
    }
  } finally { cdp.detach().catch(() => {}) }
  await page.evaluate(() => { try { sessionStorage.clear() } catch {} }).catch(() => {})
}

/** Musaned is signed in as this run's account, or it signs in again as it. */
/** Musaned shows the account its own way (the agency's full name, other spaces,
 *  an e-mail …): the same account when one name holds the other. */
export function sameAccount(who, want) {
  const norm = (v) => String(v || '').toLowerCase().replace(/@.*$/, '').replace(/[^\p{L}\p{N}]+/gu, '')
  const w = norm(who)
  if (!w) return false
  return want.map(norm).filter(Boolean).some(x => x === w || (Math.min(x.length, w.length) >= 4 && (x.includes(w) || w.includes(x))))
}

async function checkAccount(page, ctx) {
  const want = [ctx.musaned_username, ctx.musaned_name].map(v => String(v || '').trim().toLowerCase()).filter(Boolean)
  if (!want.length) return true
  const who = await signedInUser(page)
  if (!who) {
    if (ctx.workflowId === 'musaned_delete') throw new Error('Musaned does not show who is signed in: nothing was deleted')
    log(ctx, 'Musaned does not show who is signed in', 'warn')
    return true
  }
  if (sameAccount(who, want)) { log(ctx, `✓ signed in as ${who}`); return true }
  if (ctx.accountSwitched) throw new Error(`Musaned stays signed in as ${who}, not ${want[0]}`)
  ctx.accountSwitched = true
  log(ctx, `Musaned is signed in as ${who}: logging out in a new tab, to sign in as ${want[0]}`, 'warn')
  await logOutInNewTab(page, ctx)
  return false
}

async function runMusanedWorkflow$raw(page, ctx) {
  await waitForOtherAccounts(ctx, page)
  // Musaned runs take turns signing in; a run uses a Musaned tab that is
  // already signed in (the person's or another run's) instead of signing in
  // again. The turn is let go as soon as this run is signed in.
  let waiting = true
  const note = setTimeout(() => { if (waiting) log(ctx, '⏳ another run is signing in to Musaned — waiting for it, then using its sign-in') }, 1000)
  // (Per account: each account signs in in its own browser space.)
  ctx.releaseSignIn = await signInTurn(`musaned:${ctx.account_id || ''}`)
  waiting = false; clearTimeout(note)
  try {
    if (await borrowSignIn(page, 'musaned')) log(ctx, '🔗 Musaned is already signed in in another tab — using that sign-in')
    try { return await musanedRun(page, ctx) } catch (e) {
      if (!e?.signInAgain) throw e
      return await musanedRun(page, { ...ctx, musanedStage: 'start' })
    }
  } finally { ctx.releaseSignIn() }
}

async function musanedRun(page, ctx) {
  const t0 = Date.now()
  const stage = ctx.musanedStage || 'start'
  log(ctx, `starting musaned workflow (stage=${stage})`)

  // Preflight: Musaned is not opened for a profile missing these items.
  // (Checking whether she was chosen only needs her passport number.)
  const importCv = ctx.workflowId === 'musaned_cv_import'
  const deleting = ctx.workflowId === 'musaned_delete'
  const epro = ctx.workflowId === 'musaned_epro_approve'
  const checkOnly = ctx.workflowId === 'musaned_check_chosen' || importCv || deleting || epro
  const photoResolved = checkOnly ? { path: true } : await resolvePersonalPhotoPath(ctx).catch(() => ({ path: null }))
  if (!checkOnly) {
    if (!String(ctx.profile?.marital_status || '').trim()) await ctx.askField?.('marital_status', `${ctx.profileName}: marital status?`, ['Single', 'Married', 'Divorced', 'Widowed'])
    if (!String(ctx.profile?.religion || '').trim()) await ctx.askField?.('religion', `${ctx.profileName}: religion?`, ['Muslim', 'Christian'])
  }
  const missing = checkOnly ? (ctx.profile?.passport_number ? [] : ['passport number']) : musanedMissing(ctx.profile || {}, photoResolved.path ? true : (photoResolved.passportCropOnly ? 'passport-crop' : false))
  if (missing.length) {
    const msg = 'Musaned not started. Profile is missing: ' + missing.join(', ')
    log(ctx, msg, 'error')
    await ctx.notify(`❌ ${ctx.profileName}: Musaned not started`, msg)
    return { ok: false, step: 'preflight', error: msg, seconds: Math.round((Date.now() - t0) / 1000) }
  }
  applyGlobalTimeouts(page, ctx)
  await disableSmoothScroll(page, ctx)

  // `page` is the tab this run owns (worker.js opened it). Every step below
  // works in it and nowhere else, so a second run never lands in this tab.

  try {
    // An old sign-in page: from the start, where it is loaded fresh and filled (stepOpenMusaned).
    if ((stage === 'awaiting-musaned-captcha' || stage === 'awaiting-musaned-otp') && !(await staleSignIn(page))) {
      let review = await classifyScreen(page, ctx)
      if (review.screen === 'unknown') review = await settleSignIn(page, ctx)
      if (review.screen === 'captcha') {
        const w = await waitForPersonCaptcha(page, ctx)
        if (w === 'timeout') return { ok: true, pauseReason: 'awaiting-musaned-captcha', seconds: Math.round((Date.now() - t0) / 1000) }
        review = await classifyScreen(page, ctx)
      }
      if (review.screen === 'agency-picker') {
        const after = await cardToDashboard(page, ctx)
        if (after !== 'dashboard') return { ok: true, pauseReason: `awaiting-musaned-${after}`, seconds: Math.round((Date.now() - t0) / 1000) }
      } else if (review.screen === 'dashboard') { log(ctx, '✓ already on dashboard') }
      else if (review.screen === 'landing') { await stepClickGoToDashboard(page, ctx); await waitForDashboard(page, ctx, 30000) }
      else if (review.screen === 'captcha') return { ok: true, pauseReason: 'awaiting-musaned-captcha', seconds: Math.round((Date.now() - t0) / 1000) }
      else if (review.screen === 'otp') {
        const after = await passOtp(page, ctx)
        if (after !== 'dashboard') {
          return { ok: true, pauseReason: `awaiting-musaned-${after === 'captcha' ? 'captcha' : 'otp'}`, seconds: Math.round((Date.now() - t0) / 1000) }
        }
      } else if (review.screen === 'login-error') { await dumpPageState(page, ctx, 'login-rejected'); throw new Error('Musaned rejected the credentials') }
    } else {
      const open = await stepOpenMusaned(page, ctx)
      await toEnglish(page, ctx)
      if (open.onKeycloak) {
        await sleep(1000)
        const fill = await stepFillMusanedLogin(page, ctx)
        if (fill.filled) await sleep(1500)
      }
      await sleep(2000)
      let review = await classifyScreen(page, ctx)
      if (instantOn() && review.screen === 'unknown') review = await settleSignIn(page, ctx)   // still loading: not "unclassified"
      // The form is filled but Google's box has not come yet (a slow line: ~40 s, 2026-11-24): wait for it
      // (90 s at most) instead of calling the page unclassified and pausing as "awaiting-musaned-login".
      if (review.screen === 'login-form') {
        const { robotCheck } = await import('./robotCheck.js')
        const t1 = Date.now()
        let present = false
        while (Date.now() - t1 < 90000 && !(present = (await robotCheck(page)).present)) {
          if (!(await page.evaluate(() => !!document.querySelector('input[type="password"]')).catch(() => true))) break
          await sleep(500)
        }
        if (present) { log(ctx, `Google's "I'm not a robot" came after ${Math.round((Date.now() - t1) / 1000)} s`); review = { ...review, screen: 'captcha' } }
        else review = await classifyScreen(page, ctx)
      }
      if (review.screen === 'captcha') {
        const w = await waitForPersonCaptcha(page, ctx)
        if (w === 'timeout') return { ok: true, pauseReason: 'awaiting-musaned-captcha', seconds: Math.round((Date.now() - t0) / 1000) }
        review = await classifyScreen(page, ctx)
      }
      if (review.screen === 'agency-picker') {
        const after = await cardToDashboard(page, ctx)
        if (after !== 'dashboard') return { ok: true, pauseReason: `awaiting-musaned-${after}`, seconds: Math.round((Date.now() - t0) / 1000) }
      } else if (review.screen === 'dashboard') { log(ctx, '✓ already on dashboard') }
      else if (review.screen === 'landing') { await stepClickGoToDashboard(page, ctx); await waitForDashboard(page, ctx, 30000) }
      else if (review.screen === 'captcha') {
        await ctx.notify(`🖐 ${ctx.profileName}: Musaned needs reCAPTCHA`, 'Solve it then click Sign In.', 'info', { login: page })
        return { ok: true, pauseReason: 'awaiting-musaned-captcha', seconds: Math.round((Date.now() - t0) / 1000) }
      } else if (review.screen === 'otp') {
        const after = await passOtp(page, ctx)
        if (after !== 'dashboard') {
          return { ok: true, pauseReason: `awaiting-musaned-${after === 'captcha' ? 'captcha' : 'otp'}`, seconds: Math.round((Date.now() - t0) / 1000) }
        }
      } else if (review.screen === 'login-error') { await dumpPageState(page, ctx, 'login-rejected'); throw new Error('Musaned rejected the credentials') }
      else {
        await ctx.notify(`🖐 ${ctx.profileName}: Musaned needs attention`, `Screen unclassified (${review.source}).`)
        return { ok: true, pauseReason: 'awaiting-musaned-login', seconds: Math.round((Date.now() - t0) / 1000) }
      }
    }

    if (!(await checkAccount(page, ctx))) return await musanedRun(page, { ...ctx, musanedStage: 'start' })
    ctx.releaseSignIn?.() // signed in: the next run may go
    await toEnglish(page, ctx)
    if (deleting) {
      const { deleteFromHrPoolInRun } = await import('./musanedImport.js')
      return await deleteFromHrPoolInRun(page, ctx)
    }
    if (importCv) {
      const { importFromHrPoolInRun } = await import('./musanedImport.js')
      return await importFromHrPoolInRun(page, ctx)
    }
    if (epro) {
      const { eproApproveInRun } = await import('./musanedContracts.js')
      return await eproApproveInRun(page, ctx)
    }
    if (checkOnly) {
      const { checkChosenInRun } = await import('./musanedContracts.js')
      return await checkChosenInRun(page, ctx)
    }
    await watchAlreadyRegistered(page)
    // Locate, then go (docs/robot-architecture.md): from wherever the tab is to the pre-check by the map; when the map
    // cannot, the clicks of before (ADAL_SITE_MAP=0: those only).
    const { siteMapOn, goTo, jevPick } = await import('./siteMap/engine.js')
    let mapped = null
    if (siteMapOn()) {
      const { musanedMap } = await import('./siteMap/musaned.js')
      const data = process.env.ADAL_ROBOTS_DATA || path.join(process.cwd(), 'data')
      mapped = await goTo(page, musanedMap, 'precheck', { ctx, log: (m) => log(ctx, m), jev: jevPick, unknownDir: path.join(data, 'unknown-screens'), timesFile: path.join(data, 'step-times.json') })
      if (!mapped.ok) log(ctx, `the map did not reach the pre-check (${mapped.why || mapped.gate || mapped.screen}) — the clicks of before`, 'warn')
    }
    if (!mapped?.ok) {
      await stepClickHrPool(page, ctx)
      await stepClickAddNewCandidate(page, ctx)
    }

    const pre = await stepFillCandidatePreCheck(page, ctx)
    // Registered already (in our list, or by another agency): noted, stopped.
    const already = await readAlreadyRegistered(page, 6000)
    if (already) return await stopAlreadyRegistered(page, ctx, already, Math.round((Date.now() - t0) / 1000))
    // The pre-check could not be done here (no passport picture to upload):
    // the person does it in the window. Wait for the form quietly — no clicks,
    // no other pages, so nothing moves under their hand — then fill it.
    if (!pre?.ok && /passport|ID Number/i.test(pre?.error || '')) {
      const why = /file/i.test(pre.error) ? 'her passport picture is not in Adal Keep' : pre.error
      log(ctx, `🖐 pre-check left for a person (${why}) — waiting for the Add Candidate form`, 'warn')
      await ctx.notify(`🖐 ${ctx.profileName}: Musaned pre-check`, `Adal Keep could not upload the passport (${why}). Put the passport photo in the pre-check window and press Continue — Adal Keep fills the rest.`, 'info')
      // Never a silent empty pre-check: the tab in front, a big plain line in it (off: ADAL_PRECHECK_BANNER=0).
      const banner = process.env.ADAL_PRECHECK_BANNER !== '0'
      if (banner) await import('./browser.js').then(B => B.raiseForPerson(page)).catch(() => {})
      let open = false
      for (let i = 0; i < 1200 && !open; i++) {
        if (banner && i % 5 === 0) await showPrecheckBanner(page)
        if (await readAlreadyRegistered(page, 0)) break
        open = await addFormOpen(page)
        if (!open) await sleep(1000)
      }
      if (banner) await page.evaluate(() => document.getElementById('adal-precheck-banner')?.remove()).catch(() => {})
      const seen = await readAlreadyRegistered(page, 1500)
      if (seen) return await stopAlreadyRegistered(page, ctx, seen, Math.round((Date.now() - t0) / 1000))
      if (!open) return { ok: true, pauseReason: 'awaiting-musaned-precheck', seconds: Math.round((Date.now() - t0) / 1000) }
      log(ctx, '✓ the Add Candidate form is open — filling it')
      await sleep(1500)
    }
    // The form: up to 45 s while Musaned's spinner turns (a slow Musaned took longer than the 12 s waited
    // before, 2026-11-24), else at once when Musaned says she is registered.
    let formOpen = false
    for (const end = Date.now() + 45000; !formOpen && Date.now() < end;) {
      formOpen = await addFormOpen(page)
      if (!formOpen) { if (await readAlreadyRegistered(page, 0)) break; await sleep(500) }
    }
    if (!formOpen && pre?.ok) {
      const passport = String(ctx.profile?.passport_number || '').trim().toUpperCase()
      log(ctx, 'the Add Candidate form did not open after the passport check', 'warn')
      const seen = await readAlreadyRegistered(page, 1500)
      if (seen) return await stopAlreadyRegistered(page, ctx, seen, Math.round((Date.now() - t0) / 1000))
      // Is she in our HR Pool already? Musaned's own data calls (seconds), the page search only as a fallback.
      ctx.onLog?.('info', `🔎 Checking if ${ctx.profileName} is already on Musaned (passport ${passport})`)
      let mine   // undefined = the quick look could not be done: then the page search
      try { mine = await (await import('./musanedImport.js')).herMusanedPage(page, ctx.db, passport, (m) => log(ctx, m)) } catch (e) { log(ctx, `quick HR Pool look: ${e.message}`, 'warn') }
      if (mine || (mine === undefined && await findInOurList(page, ctx, passport))) return await stopAlreadyRegistered(page, ctx, { kind: 'ours', found: true }, Math.round((Date.now() - t0) / 1000))
      // Not in our list and no form: nothing is filled on a page that is not the form (it was, and failed
      // after 224 s). One try: the person presses Continue when Musaned answers again.
      ctx.onLog?.('info', `ℹ️ ${ctx.profileName} is not in our Musaned HR Pool`)
      return { ok: false, step: 'musaned', error: "Musaned did not open the Add Candidate form after the passport check (its page kept loading). Nothing was filled. Try again when Musaned answers.", seconds: Math.round((Date.now() - t0) / 1000) }
    }
    if (!pre || !pre.ok) {
      log(ctx, `pre-check failed (${pre?.error || 'unknown'}) — running diagnostics before details`, 'warn')
      await diagnoseMusanedPage(page, ctx, 'post-pre-check-failure')
    }

    await diagnoseMusanedPage(page, ctx, 'before-details')
    await stepFillCandidateDetails(page, ctx)
    await diagnoseMusanedPage(page, ctx, 'after-details')

    const verify = await reviewStageComplete({
      stage: 'login+hr-pool+add-candidate',
      expected: { on_candidates_page: true, modal_open: true },
      observed: { on_candidates_page: true, modal_open: true, url: page.url() },
    })
    log(ctx, `stage verification -> complete=${verify.complete} (${verify.source})`)

    const late = await readAlreadyRegistered(page, 500)
    if (late) return await stopAlreadyRegistered(page, ctx, late, Math.round((Date.now() - t0) / 1000))

    const secs = Math.round((Date.now() - t0) / 1000)
    // The form step already said "ready for SAVE" (and rang): no second notice.
    await watchForSaved(page)
    return { ok: true, pauseReason: 'awaiting-human-save', seconds: secs }
  } catch (e) {
    const secs = Math.round((Date.now() - t0) / 1000)
    if (e?.cancelled || e?.signInAgain) throw e
    // A step failed because Musaned said she is registered already.
    const already = await readAlreadyRegistered(page, 500)
    if (already) return await stopAlreadyRegistered(page, ctx, already, secs)
    log(ctx, `musaned failed after ${secs}s: ${e.message}`, 'error')
    await diagnoseMusanedPage(page, ctx, 'workflow-error')
    await dumpPageState(page, ctx, 'musaned')
    return { ok: false, step: 'musaned', error: e.message, seconds: secs }
  }
}

/** Google's "I'm not a robot" checkbox is on the screen (its frame loaded and the box drawn). */
async function boxDrawn(page, ms) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    for (const f of page.frames()) {
      let url = ''
      try { url = f.url() } catch { continue }
      if (!/\/recaptcha\/(api2|enterprise)\/anchor/.test(url)) continue
      const ok = await f.evaluate(() => { const b = document.querySelector('#recaptcha-anchor'); if (!b) return false; const r = b.getBoundingClientRect(); return r.width > 0 && r.height > 0 }).catch(() => false)
      if (ok) return true
    }
    if (!(await page.evaluate(() => !!document.querySelector('input[type="password"]')).catch(() => true))) return true   // signed in meanwhile
    await sleep(500)
  }
  return false
}

/**
 * Musaned's "I'm not a robot" is answered by a person — Adal Keep never
 * ticks it. The run brings its tab to the front, rings and waits (up to 10
 * minutes). As soon as the box is ticked it presses Sign In itself and
 * carries on: the authenticator code and the rest of the work follow.
 */
async function waitForPersonCaptcha(page, ctx) {
  // One Musaned sign-in at a time in the office; Google's "Try again later" stops the run and holds the others
  // (signInGate.js; off: ADAL_SIGNIN_GATE=0).
  const G = await import('./signInGate.js')
  const db = ctx.db || null
  const until = await G.googleBlockedUntil(db, 'musaned')
  if (until) throw Object.assign(new Error(`${G.BLOCKED_LINE} (until ${new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`), { googleBlocked: true })
  try {
    return await G.oneSignIn('musaned', async (waited) => {
      if (waited) {
        // Another sign-in went first: this browser may be signed in now — looked at again, no new tick if so.
        await openPage(page, ctx, MUSANED_ROOT).catch(() => {})
        const o = await stepOpenMusaned(page, ctx).catch(() => null)
        if (o && o.onKeycloak === false) { log(ctx, '✓ signed in by the sign-in before — no tick needed'); return 'left' }
        await stepFillMusanedLogin(page, ctx).catch(() => {})
      }
      return await tickNow(page, ctx)
    }, { db, log: (m) => log(ctx, m), isCancelled: ctx.isCancelled })
  } catch (e) {
    if (!e?.googleBlocked) throw e
    if (!until) {
      const t = await G.noteGoogleBlock(db, 'musaned')
      log(ctx, `⛔ Google says "Try again later" on the tick box — the run stops (no retry); Musaned sign-ins in this office wait until ${new Date(t).toLocaleTimeString()}`, 'error')
      await ctx.notify(`⛔ ${ctx.profileName}: Musaned sign-in blocked by Google`, G.BLOCKED_LINE + '. The other Musaned runs of this office wait until then.', 'warn')
    }
    throw e
  }
}

async function tickNow(page, ctx) {
  // The person is called when Google's box is drawn, not before (2026-11-23, this PC: the box took ~40 s
  // on a slow line; the person saw an empty space, pressed Sign In, and Musaned said "Invalid Recaptcha").
  const t0 = Date.now()
  const drawn = await boxDrawn(page, 90000)
  log(ctx, drawn ? `the "I'm not a robot" box is drawn (${Math.round((Date.now() - t0) / 1000)} s)` : 'the "I\'m not a robot" box did not draw in 90 s (slow line to Google) — calling a person anyway', drawn ? 'info' : 'warn')
  await ctx.notify(`🖐 ${ctx.profileName}: tick "I'm not a robot" on Musaned`,
    (drawn ? 'Only the tick (and the pictures, if Google shows some).' : 'Google\'s box is still loading: wait until it shows, then tick it.') + ' Do not press Sign In: Adal Keep signs in and continues by itself once it is ticked.', 'info', { login: page })
  log(ctx, '🖐 waiting for a person to tick "I\'m not a robot" (up to 10 min)')
  const { waitForTick } = await import('./robotCheck.js')
  const w = await waitForTick(page, {
    onForm: () => page.evaluate(() => !!document.querySelector('input[type="password"]')),
    // Musaned may have cleared the name or password meanwhile: filled again.
    refill: async () => {
      const user = await page.$('#username, input[name="username"]')
      if (user && !(await user.evaluate(e => e.value).catch(() => ''))) await fillField(page, user, String(ctx.musaned_username || ''), 'username', ctx)
      const pw = await page.$('#password, input[name="password"], input[type="password"]')
      if (pw && !(await pw.evaluate(e => e.value).catch(() => ''))) await fillField(page, pw, String(ctx.musaned_password || ''), 'password', ctx)
    },
    submit: () => page.evaluate(() => {
      const b = document.querySelector('#kc-login') || document.querySelector('button[type="submit"], input[type="submit"]')
      b?.click()
    }),
    // wahid.sa's sign-in expires while it waits ("Your login attempt timed out. Login will start from the
    // beginning", 2026-11-24 live): Musaned opened again (a new sign-in), the name and password filled, the box drawn.
    restart: async () => {
      await openPage(page, ctx, MUSANED_ROOT).catch(() => {})   // Musaned's front page: its Login makes a new sign-in
      page.__adalRootAt = Date.now()
      const o = await stepOpenMusaned(page, ctx)
      if (o?.onKeycloak !== false) await stepFillMusanedLogin(page, ctx)
      await boxDrawn(page, 60000)
    },
    again: (why) => ctx.notify(`🖐 ${ctx.profileName}: tick "I'm not a robot" again on Musaned`, `${why}. Only the tick: Adal Keep signs in and continues by itself.`, 'info', { login: page }),
    freshMs: ctx.loginFreshMs || 60000,
    isCancelled: ctx.isCancelled, timeoutMs: ctx.captchaWaitMs || 10 * 60 * 1000, log: (m) => log(ctx, m),
  })
  if (w === 'left') { log(ctx, '✓ the person signed in'); return 'signed-in' }
  // (Its tab gone before that — closed, crashed — is no "nobody ticked": 1795682494148001, 41 s in.)
  if (w === 'timeout') log(ctx, (await import('./robotCheck.js')).tabGone(page) ? `the tab went before anyone could tick (${(await import('./robotCheck.js')).tabGone(page)}) — nobody was too late` : 'nobody ticked "I\'m not a robot" within 10 minutes', 'warn')
  // Musaned's next page (the code) takes a moment to draw: the run reads it once it is there.
  if (w === 'submitted') { const s = await waitForDashboard(page, ctx, 15000); if (s === 'unknown') await settleSignIn(page, ctx) }
  return w
}

/**
 * Musaned's whole sign-in, for a tab that is not signed in yet (Morning
 * sign-in): the account's name and password from the vault, a person's tick,
 * Sign in pressed at once, the authenticator code, the agency's card.
 * Returns the screen it ends on ('dashboard' when signed in).
 */
export async function signInMusaned(page, ctx) {
  const open = await stepOpenMusaned(page, ctx)
  await toEnglish(page, ctx)
  if (open.onKeycloak) { await stepFillMusanedLogin(page, ctx); await sleep(800) }
  let screen = (await classifyScreen(page, ctx)).screen
  if (instantOn() && screen === 'unknown') screen = (await settleSignIn(page, ctx)).screen
  for (let turn = 0; turn < 6; turn++) {
    // A code box wins over a robot check still drawn on the page.
    if (screen === 'captcha' && await codeBoxUp(page)) screen = 'otp'
    if (screen === 'captcha' || (screen === 'login-form' && (await import('./robotCheck.js').then(r => r.robotCheck(page))).present)) {
      if (await waitForPersonCaptcha(page, ctx) === 'timeout') return 'captcha'
    } else if (screen === 'otp') { screen = await passOtp(page, ctx); continue }
    else if (screen === 'agency-picker') { screen = await cardToDashboard(page, ctx); continue }
    else if (screen === 'landing') { await stepClickGoToDashboard(page, ctx); screen = await waitForDashboard(page, ctx, 30000); continue }
    else return screen
    screen = await waitForDashboard(page, ctx, 20000)
  }
  return screen
}

/**
 * Musaned asks for the authenticator code: Adal Keep types it when the account
 * has its key. Otherwise the notification asks for it and the run waits up to
 * 10 minutes, then carries on by itself. Returns the screen after it
 * ('dashboard' when signed in; 'otp' when nobody typed it).
 */
async function passOtp(page, ctx) {
  // The account's authenticator is in Adal Keep: type its code, no person needed.
  // Twice: a code typed as it changes is refused, and the second one is a new code.
  for (let turn = 1; turn <= 2 && await typeAuthenticatorCode(page, ctx); turn++) {
    let screen = 'otp'
    const until = Date.now() + 20000
    while (Date.now() < until && screen === 'otp') { await sleep(700); screen = (await classifyScreen(page, ctx)).screen }
    // "unknown" is Musaned's page between the code and the dashboard: still going (on a slow line a minute or more —
    // it was read as "waiting for the code" after 20 s, 2026-11-25).
    if (screen === 'unknown') screen = (await settleSignIn(page, ctx)).screen
    if (screen === 'agency-picker') { screen = await cardToDashboard(page, ctx) }
    else if (screen === 'landing') { await stepClickGoToDashboard(page, ctx); screen = await waitForDashboard(page, ctx, 30000) }
    if (screen !== 'otp') {
      log(ctx, screen === 'dashboard' ? '✓ signed in with the authenticator code' : `after the code: ${screen}`, screen === 'dashboard' ? 'info' : 'warn')
      return screen
    }
    log(ctx, turn === 1 ? 'the authenticator code was not taken — trying the next one' : 'the authenticator code was not taken — a person types it', 'warn')
  }
  await ctx.notify(`🖐 ${ctx.profileName}: type the Musaned code`,
    'Type the code from the authenticator app here. Adal Keep puts it in, signs in and continues by itself.', 'info', { login: page })
  log(ctx, '🖐 waiting for the Musaned authenticator code (up to 10 min)')
  // Musaned sent its code by SMS instead (its page says so): that text shows on this agency's PCs and phones (codeRouter.js).
  if (await page.evaluate(() => /sms|text message|sent to|رسالة نصية|الجوال/i.test(document.body?.innerText || '')).catch(() => false)) {
    if (await (await import('./codeRouter.js')).noteCodeWait(page, ctx, 'musaned', ctx.musaned_username || ctx.account_name || '')) log(ctx, '📱 Musaned sent the code by SMS — it shows on this agency\'s PCs and phones when it comes to the codes phone')
  }
  // The code goes in from the notification; the tab is never needed.
  let sentAt = 0
  const ask = (title) => ctx.askCaptcha?.(null, async (text) => {
    if (!(await typeCodeInto(page, text))) throw new Error('The code box was not found: press Open')
    sentAt = Date.now()
    await sleep(400)
    await pressCodeButton(page)
  }, { title, label: 'Code' })
  ask('Type the Musaned code')
  const deadline = Date.now() + 10 * 60 * 1000
  let screen = 'otp'
  while (Date.now() < deadline && screen === 'otp') {
    if (typeof ctx.isCancelled === 'function' && ctx.isCancelled()) { const e = new Error('Cancelled by user'); e.cancelled = true; throw e }
    await sleep(1500)
    screen = (await classifyScreen(page, ctx)).screen
    if (screen === 'otp' && sentAt && Date.now() - sentAt > 8000) {
      sentAt = 0
      log(ctx, 'the code was not accepted — asking again', 'warn')
      ask('That code was not accepted: type the new one')
    }
  }
  if (screen === 'agency-picker') { screen = await cardToDashboard(page, ctx) }
  else if (screen === 'landing') { await stepClickGoToDashboard(page, ctx); screen = await waitForDashboard(page, ctx, 30000) }
  log(ctx, screen === 'dashboard' ? '✓ signed in — continuing' : `after the code: ${screen}`, screen === 'dashboard' ? 'info' : 'warn')
  return screen
}

/**
 * Types the code of this run's Musaned account's authenticator (when one was
 * given in Settings) into Musaned's code box(es) and presses Sign In / Verify.
 * Returns false when the account has none or no code box was found.
 */
async function typeAuthenticatorCode(page, ctx) {
  let code = null
  try { code = await (await import('./musanedTotp.js')).codeFor(ctx.account_id) } catch (e) { log(ctx, `authenticator: ${e.message}`, 'warn') }
  if (!code) return false
  log(ctx, '🔑 typing the authenticator code (from Settings → Musaned)')
  // The screen can read as the code screen before its box is on the page.
  const until = Date.now() + 15000
  while (!(await typeCodeInto(page, code))) {
    if (Date.now() > until) return false
    await sleep(500)
  }
  await sleep(400)
  await pressCodeButton(page)
  return true
}

/** The agency's card, then the dashboard: on a slow line up to 90 s, the card once more when it is still there. */
async function cardToDashboard$raw(page, ctx) {
  await stepClickAgencyCard(page, ctx)
  return waitForDashboard(page, ctx, 30000, { slowMs: 90000, again: () => clickCard(page, ctx, true), ...(ctx.cardWait || {}) })
}

async function waitForDashboard(page, ctx, timeoutMs, opts = {}) {
  if (instantOn()) return waitScreen(page, ctx, timeoutMs, { classify: classifyScreen, log: (m) => log(ctx, m), ...opts })
  const deadline = Date.now() + timeoutMs
  let last = 'unknown'
  while (Date.now() < deadline) {
    const review = await classifyScreen(page, ctx)
    if (review.screen !== last) { log(ctx, `waiting — screen: ${review.screen}`); last = review.screen }
    if (['dashboard', 'captcha', 'otp', 'login-error', 'login-form'].includes(review.screen)) return review.screen
    await sleep(600)
  }
  return last
}
// For tests (mock Musaned pages): the field fillers.
export { waitForPersonCaptcha, passOtp, leaveMusaned, checkAccount, signedInUser, logOutInNewTab, typeAndCommitDropdown, fillDateByLabel, readFieldValues, chosenChips, typeAuthenticatorCode, classifyScreen }

/** For the mock-form test (tests/pasteAll.test.js): the form's own helpers. */
export const _form = { typeAndCommitDropdown, fillSkillsByTyping, setFieldByLabel, enterInField, clickRadioByLabel, fillDateByLabel, readFieldValues, waitForDashboard, cardToDashboard }
export { findInOurList as _findInOurList }   // (the fast-steps test)
export { stopAlreadyRegistered as _stopAlreadyRegistered }   // (tests)
