/**
 * codeRouter.js — one phone number gets the sign-in codes of many accounts (the owner, 2026-12-01: "hundreds of
 * number texts … choose the one account that OTP will sent, and the code to actually send to every agency PC found
 * in that agency, don't try to fill it out your self").
 *
 *  - A robot at a code page records a waiting request: agency, account, site, the time, the masked number the
 *    site shows (requestCode). It is given back when the sign-in is done or given up (codeDone).
 *  - A text from the phone goes to exactly one request: its site from the sender or the text, then the waiting
 *    request of that site (the masked number's last digits when the phone says its own number), the oldest one
 *    when only one agency's one account can be meant. Two requests that could both be meant: never guessed —
 *    the text waits as "code with no waiting sign-in" (one sign-in a site at a time, signInGate.js, keeps that rare).
 *  - The code goes to that agency only — every PC and phone of it, as a notice "LMIS · <account> · code 123456".
 *  - Nobody types it but a person: the robot waits for the code page to go, then carries on.
 *  - A text nothing waits for is kept 10 minutes, shown as "code with no waiting sign-in", sent to nobody.
 * Off: ADAL_CODE_ROUTER=0 (smsCodes.js as before).
 */
export const routerOn = (env = process.env) => env.ADAL_CODE_ROUTER !== '0'
export const TTL = 10 * 60e3
// (10 minutes: Wafid's code comes after a person pressed "Save And Continue", minutes after the robot handed over.)
export const WINDOW_MS = () => (Number(process.env.ADAL_CODE_WINDOW_MIN) || 10) * 60e3

export const SITE_NAME = { lmis: 'LMIS', musaned: 'Musaned', tasheer: 'Tasheer', mofa: 'Enjaz', wafid: 'Wafid' }
const SITE_RX = [
  ['lmis', /lmis|labou?r market|molsa|mols\b|ministry of labou?r/i],
  ['musaned', /musaned|مساند|wahid|qiwa/i],
  ['tasheer', /tasheer|tas-?heel|تأشير/i],
  ['mofa', /enjaz|mofa|إنجاز|ministry of foreign/i],
  ['wafid', /wafid|gamca|وافد/i],
]
/** The site a text is from: its sender first, then its words. '' when none. Pure. */
export function siteOfText(from = '', text = '') {
  for (const [k, rx] of SITE_RX) if (rx.test(String(from))) return k
  for (const [k, rx] of SITE_RX) if (rx.test(String(text))) return k
  return ''
}
/** The code in a text (4-8 digits on their own), or ''. Pure. */
export function codeOfText(text = '') {
  const m = /(?<![0-9])([0-9]{4,8})(?![0-9])/.exec(String(text))
  return m ? m[1] : ''
}
const tail = (s) => String(s || '').replace(/\D/g, '').slice(-3)

// Waiting requests are settings rows ("code_wait:<pc>:<n>"): the robots' own program writes them, the server the
// phone's text reaches reads them, and the agency's PCs copy them to each other — never to another agency.
// Without a database (tests): this program's memory.
import os from 'os'
const mem = new Map()
const loose = []      // { code, site, from, got, why }
let nextId = 1
export const _reset = () => { mem.clear(); loose.length = 0; nextId = 1 }
const PREFIX = 'code_wait:'
async function allRequests(db) {
  if (!db) return [...mem.values()]
  try { return (await db('settings').where('key', 'like', PREFIX + '%').select('key', 'value')).map(r => { try { return { ...JSON.parse(r.value), key: r.key } } catch { return null } }).filter(r => r && r.since) } catch { return [] }
}
async function dropRequest(db, key) {
  mem.delete(key)
  if (db) await db('settings').where('key', key).del().catch(() => {})
}

/** A robot is at a code page. → its key (codeDone(db, key) when signed in or given up). */
export async function requestCode(db, { agency = '', account = '', site = 'lmis', masked = '', run = null, pc = os.hostname(), now = Date.now() } = {}) {
  const key = `${PREFIX}${pc}:${process.pid}:${nextId++}`
  const r = { key, agency: String(agency), account: String(account || ''), site, masked: String(masked || ''), run, pc, since: now }
  if (db) { try { await db('settings').insert({ key, value: JSON.stringify(r) }) } catch { mem.set(key, r) } } else mem.set(key, r)
  return key
}
export const codeDone = (db, key) => dropRequest(db, key)
/**
 * A run at a page that sends a code by SMS (a person types it): its wait, the masked number read from the page.
 * → the key, or null (router off, any trouble). The wait ends by itself after 10 minutes.
 */
export async function noteCodeWait(page, ctx, site, account = '') {
  if (!routerOn()) return null
  try {
    const masked = await page.evaluate(() => (/\+?[0-9][0-9*•xX ]{5,}[0-9]/.exec(document.body?.innerText || '') || [''])[0]).catch(() => '')
    return await requestCode(ctx.db || null, { site, account: account || ctx.account_name || ctx.profileName || '', masked, run: ctx.runId || null })
  } catch { return null }
}

/** Another request of this site waits (the next sign-in waits for it). */
export const siteBusy = async (db, site, except = '', now = Date.now()) => (await allRequests(db)).some(r => r.site === site && r.key !== except && now - r.since <= TTL) || await centralBusy(db, site, except)
export const waiting = (db) => allRequests(db)

/**
 * A text from the phone. → { to: 'request', request, code } | { to: 'loose', why } | { to: 'none' }.
 * phone: the number the phone says got it (optional, its last digits matched to the masked number).
 * agency: only this agency's requests are looked at ('' = this PC's, all its rows).
 */
export async function routeText(db, { from = '', text = '', code = '', site = '', phone = '', at = Date.now(), agency = null } = {}, { now = Date.now() } = {}) {
  const all = await allRequests(db)
  for (const r of all) if (now - r.since > TTL) await dropRequest(db, r.key)
  for (let i = loose.length - 1; i >= 0; i--) if (now - loose[i].got > TTL) loose.splice(i, 1)
  const c = String(code || codeOfText(text)).replace(/\D/g, '')
  if (c.length < 4 || c.length > 8) return { to: 'none', why: 'no code in it' }
  const s = site || siteOfText(from, text)
  const keep = (why) => { loose.push({ code: c, site: s, from: String(from).slice(0, 40), got: now, why }); return { to: 'loose', code: c, site: s, why } }
  if (!s) return keep('the site is not known')
  // Requests of that site, waiting from before the text came (30 s of clock slack) and within the window.
  let cand = all.filter(r => r.site === s && (agency == null || r.agency === String(agency)) && r.since <= Math.max(at, now) + 30e3 && now - r.since <= WINDOW_MS())
  if (phone && tail(phone)) { const m = cand.filter(r => tail(r.masked) && tail(r.masked) === tail(phone)); if (m.length) cand = m }
  if (!cand.length) return keep('no waiting sign-in')
  if (cand.length > 1) return keep(`${cand.length} sign-ins of ${SITE_NAME[s] || s} wait — not guessed`)
  const r = cand[0]
  await dropRequest(db, r.key)
  return { to: 'request', request: r, code: c }
}

/** The texts nothing waited for (10 minutes), newest first. */
export function looseCodes(now = Date.now()) {
  return loose.filter(l => now - l.got <= TTL).map(l => ({ ...l, label: 'code with no waiting sign-in' })).reverse()
}

/** The notice's words. Pure. */
export const noticeLine = (r, code) => `${SITE_NAME[r.site] || r.site} · ${r.account || 'its account'} · code ${code}`

/**
 * To the request's agency only: every PC (a notice row, copied to that agency's PCs alone) and phone (the agency's
 * live channel). deliver(agency, line, r) is given (tests; another agency's router); this PC's own agency by default.
 */
export async function sendToAgency(db, r, code, { deliver = null, ownAgency = null } = {}) {
  const line = noticeLine(r, code)
  if (deliver) return deliver(r.agency, line, r)
  const mine = ownAgency ?? r.agency
  if (String(r.agency) !== String(mine)) { console.warn(`[codes] a code for another agency (${r.agency}) is not shown here`); return false }
  // The notice feed every PC's window and phone reads (chosenNotify.js 'chosen|…' rows: the toast on every PC's window,
  // the 🔔 list, a phone push) — the tasks row is copied to this agency's PCs only (sync), never another agency's.
  const title = `🔑 ${line}`
  let id = 0
  try {
    const [t] = await db('tasks').insert({ type: 'automation', title, description: `chosen|0|CODE ${r.site} ${Date.now()}`, status: 'pending', assigned_to: 1, is_ai_created: true, created_at: new Date().toISOString(), payload: JSON.stringify({ run: r.run, code: true }) })
    id = Number(t?.id ?? t) || 0
  } catch (e) { console.warn('[codes] notice:', e.message) }
  // Only the newest code of a site and account shows; ✕ removes it (codeNotices.js; off: ADAL_CODE_NOTICE_ONE=0).
  if (id) await import('./codeNotices.js').then(N => N.newCodeNotice(db, { taskId: id, title })).catch(e => console.warn('[codes] older notices:', e.message))
  import('./liveChannel.js').then(L => L.broadcast({ t: 'chosen', id, profile_id: 0, name: r.account || '', stage: 'code', title })).catch(() => {})
  import('./fcmPush.js').then(F => F.pushToPhones(db, { type: 'chosen', profile_id: 0, name: r.account || '', stage: 'code', title })).catch(() => {})
  console.log(`[codes] ${SITE_NAME[r.site] || r.site} code → ${r.account || 'its account'} (agency ${r.agency}), every PC and phone of it`)
  return true
}

// ── One Adal number for every agency (the central router, adal-admin/supabase/code-router.sql) ──────────────────
// This PC's waits go to Adal's Supabase (agency, site, account, masked number, run, PC, time — never a password);
// the code the Adal codes phone handed in comes back for this agency only, and becomes the notice above.
// Every 3 s while this PC has a wait, nothing otherwise. Off: ADAL_CODE_CENTRAL=0 (the agency's own phone only).
export const centralOn = (env = process.env) => routerOn(env) && env.ADAL_CODE_CENTRAL !== '0'
let cloud = async (db, method, p, body) => (await import('./chatCloud.js')).cloudCall(db, method, p, body)
let cloudReady = async (db) => (await import('./cloudSync.js')).cloudOn(db)
export const _setCloudForTest = (fn, ready = async () => true) => { cloud = fn; cloudReady = ready }
const publishedBy = new Map()   // PC → the wait keys it put at Adal

/** One round: this PC's waits published / taken back, its agency's codes for this PC taken and shown. */
export async function centralRound(db, { pc = os.hostname(), deliver = null } = {}) {
  if (!centralOn()) return { skipped: true }
  const mine = (await allRequests(db)).filter(r => r.pc === pc && Date.now() - r.since <= TTL)
  if (!mine.length && !publishedBy.get(pc)?.size) return { shown: 0 }   // nothing waits here: nothing asked of Adal
  if (!(await cloudReady(db).catch(() => false))) return { skipped: true }
  const keys = new Set(mine.map(r => r.key))
  if (!publishedBy.has(pc)) publishedBy.set(pc, new Set())
  const published = publishedBy.get(pc)
  for (const r of mine) {
    if (published.has(r.key)) continue
    await cloud(db, 'POST', '/rest/v1/adal_code_waits?on_conflict=agency_id,wait_key', [{ wait_key: r.key, site: r.site, account: r.account, masked: r.masked, run_id: r.run || null, pc, since: new Date(r.since).toISOString() }])
    published.add(r.key)
  }
  for (const k of [...published]) {
    if (keys.has(k)) continue
    await cloud(db, 'DELETE', `/rest/v1/adal_code_waits?wait_key=eq.${encodeURIComponent(k)}`).catch(() => {})
    published.delete(k)
  }
  if (!published.size) return { shown: 0 }
  const got = (await cloud(db, 'GET', `/rest/v1/adal_code_deliveries?pc=eq.${encodeURIComponent(pc)}&select=id,wait_key,site,account,run_id,code`)) || []
  let shown = 0
  for (const d of got) {
    await sendToAgency(db, { site: d.site, account: d.account, run: d.run_id, agency: '' }, d.code, deliver ? { deliver } : {})
    await cloud(db, 'DELETE', `/rest/v1/adal_code_deliveries?id=eq.${d.id}`).catch(() => {})
    await dropRequest(db, d.wait_key)
    published.delete(d.wait_key)
    shown++
  }
  return { shown }
}

/** Another agency's sign-in of this site waits (one queue a site across agencies): yes or no, nothing else. */
export async function centralBusy(db, site, key = '') {
  if (!centralOn() || !db || !(await cloudReady(db).catch(() => false))) return false
  try { return (await Promise.race([cloud(db, 'POST', '/rest/v1/rpc/adal_code_site_busy', { p_site: site, p_key: key }), new Promise(r => setTimeout(() => r(false), 5000))])) === true } catch { return false }
}

let centralTimer = null
export function startCodeCentral(db) {
  if (centralTimer || !centralOn()) return
  let busy = false
  centralTimer = setInterval(async () => {
    if (busy) return
    busy = true
    try { await centralRound(db) } catch (e) { console.warn('[codes] central:', e.message) } finally { busy = false }
  }, 3000)
  centralTimer.unref?.()
  console.log('[codes] sign-in codes from the Adal number: this PC\'s waits go to Adal, its codes come back (off: ADAL_CODE_CENTRAL=0)')
}
export const _resetCentral = () => { publishedBy.clear(); if (centralTimer) clearInterval(centralTimer); centralTimer = null }
