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
export const WINDOW_MS = () => (Number(process.env.ADAL_CODE_WINDOW_MIN) || 5) * 60e3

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
/** Another request of this site waits (the next sign-in waits for it). */
export const siteBusy = async (db, site, except = '', now = Date.now()) => (await allRequests(db)).some(r => r.site === site && r.key !== except && now - r.since <= TTL)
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
  try {
    await db('tasks').insert({ type: 'automation', title: `🔑 ${line}`, description: 'Type it into the page yourself — the robot waits and carries on.', status: 'pending', assigned_to: 1, is_ai_created: true, created_at: new Date().toISOString(), payload: JSON.stringify({ run: r.run, code: true }) })
  } catch (e) { console.warn('[codes] notice:', e.message) }
  import('./liveChannel.js').then(L => L.broadcast({ t: 'ring', id: Date.now(), title: `🔑 ${line}`, description: 'Type it into the page.', run: r.run, at: Date.now() })).catch(() => {})
  console.log(`[codes] ${SITE_NAME[r.site] || r.site} code → ${r.account || 'its account'} (agency ${r.agency}), every PC and phone of it`)
  return true
}
