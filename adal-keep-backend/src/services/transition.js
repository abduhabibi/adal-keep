/**
 * transition.js — an agency moving to Adal Keep brings everything with it
 * (Settings → Transitions): EasyEnjaz, EnjazPlus, Musaned or its Pextran.
 *
 *   1. The site opens in a window of its own and a person signs in there:
 *      Adal Keep never sees or keeps the password. The window then goes away.
 *   2. Every list page is visited. What the site's own pages ask its server for
 *      is read, and each list is then read to its last page, the same way.
 *      Pages drawn on the server are read from their tables.
 *   3. Whoever has a passport number becomes a profile, or fills the empty
 *      fields of the profile with that number: nothing typed here is replaced.
 *      Her photos and documents come with her.
 *   4. CVs found there become CV templates (cvTemplateIngest).
 *
 * The sites differ and change, so nothing here depends on one site's layout:
 * people are recognised by a passport number under a passport key. Everything
 * read is also kept in data/transitions/, so a field not mapped yet is not lost.
 *
 * Only reads. No form is sent and no button is pressed but "next page"; a list
 * sent by POST is read again only when its address says it is a search.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { withLivingTown } from './livingTown.js'
import { fileURLToPath } from 'url'
import { getBrowser, openForPerson, sendAway, newRunTab } from './browser.js'
import { saveOnProfile } from './musanedImport.js'
import { copyEasyEnjaz, signedInToken } from './easyEnjazCopy.js'
import { copyEnjazPlus, signedInEnjazPlus } from './enjazPlusCopy.js'
import { copyMusaned, signedInMusaned, listen as listenMusaned } from './musanedCopy.js'
import { keepAwake } from './awake.js'
import { collectBrokers, saveBrokers } from './siteBrokers.js'
import { withAgencyPassword } from './agencyPassword.js'

export const SOURCES = {
  // Its API is known, so it is asked directly: see easyEnjazCopy.js.
  // EasyEnjaz: no longer offered (2026-11-10); its code stays in easyEnjazCopy.js.
  // Its data through its own GraphQL, with the window's sign-in: every employee of every tab, with her files.
  enjazplus: { name: 'EnjazPlus', url: 'https://v2.enjazplus.com/app/employees', deep: copyEnjazPlus, token: signedInEnjazPlus },
  musaned: {
    name: 'Musaned', url: 'https://tawtheeq.musaned.com.sa/', start: ['/hr-pool'],
    // Everyone in the HR pool through Musaned's own list; its window stays open (its token is kept fresh there).
    deep: copyMusaned, token: signedInMusaned, keepTab: true,
    // Her pictures are not in her record: Musaned serves them by her id.
    files: (r, origin) => r.id ? [
      { field: 'Passport', url: `${origin}/api/hrpool/${r.id}/photo/PASSPORT` },
      { field: 'Photo', url: `${origin}/api/hrpool/${r.id}/photo/PERSONAL` },
    ] : [],
  },
  pextran: {
    name: 'Pextran', url: null, start: ['/brokers', '/recruits'],
    // Nothing else is opened (submissions, finance, batches …).
    only: /^\/(recruits|brokers)\/?$/i,
    // A broker is someone in its broker list — never a person, a photo record or a partner agency.
    brokersFrom: /\/api\/brokers(\/|\?|$)/i,
  },
}

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'transitions')
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const SIGN_IN_WAIT = 15 * 60_000
const MAX_PAGES = 40, MAX_REQUESTS = 3000, MAX_TEMPLATES = 5

const states = new Map()
const movePages = new Map()   // move id → the tab it works in (for the history's picture)
const waitingFiles = new Map()   // profile id → the move she belongs to
const firstPlease = []           // profile ids a person pressed Prioritize on
/** The profiles saved by a running move whose files have not come yet. */
export const filesWaiting = () => [...waitingFiles.keys()]
/** Her files (and her own record) next, before everyone else; then the move goes on as before. */
export function prioritize(profileId) {
  const pid = Number(profileId)
  if (!waitingFiles.has(pid)) return false
  if (!firstPlease.includes(pid)) firstPlease.unshift(pid)
  return true
}
const windows = new Map()     // a system → the window a person signs in to
const blank = () => ({ status: 'idle', step: '', people: 0, created: 0, updated: 0, files: 0, templates: 0, brokers: 0, skipped: 0, failed: 0, error: null, folder: null })
const stateOf = (id) => states.get(id) || blank()
const set = (id, patch) => { states.set(id, { ...stateOf(id), ...patch }); return states.get(id) }

export const transitionStates = () => Object.fromEntries(Object.entries(SOURCES).map(([id, s]) => {
  const { stop, ...st } = stateOf(id)
  return [id, { ...st, name: s.name }]
}))

/** The sign-in window, when it went behind another. */
export async function showTransition(id) {
  await windows.get(id)?.bringToFront()
}

/** A copy is using the line: the online copy waits, as it does for a run. */
export const transitionRunning = () => [...states.values()].some(s => ['signing-in', 'copying'].includes(s.status))

export function stopTransition(id) {
  const st = stateOf(id).status
  if (['signing-in', 'copying'].includes(st)) set(id, { stop: true, step: 'Stopping…' })
  // Waiting to go on by itself after a restart: it does not start.
  else if (st === 'waiting') { forgetRunning(id); set(id, { status: 'stopped', step: '' }) }
}

/** A Pextran address: only https on pextran.com, reduced to the site itself. */
export function checkLink(link) {
  let u
  try { u = new URL(/^https?:\/\//i.test(String(link || '').trim()) ? String(link).trim() : `https://${String(link || '').trim()}`) }
  catch { throw new Error('Paste the Pextran address, for example https://zadulmead.agency.pextran.com/') }
  if (!/(^|\.)pextran\.com$/i.test(u.hostname)) throw new Error('That is not a Pextran address (it ends in pextran.com)')
  // The sign-in page's address carries the agency's own one.
  const back = u.searchParams.get('callbackUrl') || u.searchParams.get('callbackurl')
  if (back) { try { const b = new URL(back); if (/(^|\.)pextran\.com$/i.test(b.hostname)) u = b } catch {} }
  let host = u.hostname.toLowerCase()
  const m = host.match(/^([a-z0-9-]+)\.(?:(?:home|tenant|finance|app|www)\.)?pextran\.com$/)
  if (m && !/^(www|home|tenant|finance|app|agency|api)$/.test(m[1])) host = `${m[1]}.agency.pextran.com`
  if (!/^[a-z0-9-]+\.agency\.pextran\.com$/.test(host)) throw new Error('Paste your agency\'s own Pextran address, for example https://zadulmead.agency.pextran.com/')
  return `https://${host}/`
}

// ── Reading a person out of whatever shape the site uses ─────────────────────
const KEYS = {
  full_name: ['fullname', 'fullnameen', 'nameen', 'englishname', 'candidatename', 'workername', 'applicantname', 'employeename', 'name'],
  first_name: ['firstname', 'givenname', 'givennames'],
  middle_name: ['middlename'],
  last_name: ['lastname', 'surname', 'familyname'],
  passport_number: ['passportnumber', 'passportno', 'passportnum', 'passport'],
  phone_number: ['phonenumber', 'phone', 'mobilenumber', 'mobile', 'contactnumber', 'telephone'],
  national_id: ['nationalid', 'faydaid'],
  date_of_birth: ['dateofbirth', 'birthdate', 'dob'],
  nationality: ['nationality'],
  religion: ['religion'],
  gender: ['gender', 'sex'],
  marital_status: ['maritalstatus'],
  place_of_birth: ['placeofbirth', 'birthplace'],
  passport_issue_date: ['passportissuedate', 'passportdateofissue', 'dateofissue', 'issuedate'],
  passport_expiry_date: ['passportexpirydate', 'passportexpirationdate', 'passportexpiry', 'dateofexpiry', 'expirydate', 'expirationdate'],
  children_count: ['childrencount', 'numberofchildren', 'noofchildren', 'children'],
  weight: ['weight'], height: ['height'], complexion: ['complexion'],
  education_level: ['educationlevel', 'education'],
  job_title: ['jobtitle', 'job', 'profession', 'occupation', 'position'],
  salary: ['salary', 'monthlysalary', 'desiredsalary'],
  mother_name: ['mothername'], father_name: ['fathername'], spouse_name: ['spousename'],
  region: ['region'], living_town: ['livingtown', 'city'],
  labor_id: ['laborid', 'labourid'],
  visa_number: ['visanumber', 'visano'],
  visa_application_number: ['visaapplicationnumber', 'visaapplicationno', 'enjazapplicationnumber', 'enjaznumber', 'applicationnumber', 'applicationno'],
  contract_number: ['contractnumber', 'contractno'],
  employer_name: ['employername', 'sponsorname'],
  emergency_name: ['emergencyname', 'emergencycontactname', 'emmergencycontactname'],
  emergency_phone: ['emergencyphone', 'emergencycontactphone', 'emmergencycontactphone'],
}
const WANT = new Map(Object.entries(KEYS).flatMap(([col, ks]) => ks.map((k, i) => [k, { col, rank: i }])))
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '')
const PASSPORT = /^[A-Z]{1,3}\d{6,9}$/
const plain = (v) => {
  if (v && typeof v === 'object' && !Array.isArray(v)) v = v.nameEn ?? v.name ?? v.label ?? v.title ?? v.value
  return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''
}

/** Every value of an object with its path, nearest first. */
function flatten(obj, depth = 3, at = []) {
  const out = [], deeper = []
  for (const [k, v] of Object.entries(obj || {})) {
    // A named record that is more than a name (Pextran's emergency contact: name, phone, address) is read inside.
    const person = v && typeof v === 'object' && Object.keys(v).some(x => /^phone|address$/i.test(x))
    if (v && typeof v === 'object' && !Array.isArray(v) && depth > 1 && (!plain(v) || person)) deeper.push([k, v])
    else out.push([[...at, k], v])
  }
  for (const [k, v] of deeper) out.push(...flatten(v, depth - 1, [...at, k]))
  return out
}

function date(v) {
  const s = String(v).trim()
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) // day first, as printed in Ethiopia and Saudi Arabia
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}

/** The profile columns in one record, or null when it is not a person with a passport. */
export function readPerson(obj) {
  const found = {}, rank = {}
  for (const [keys, v] of flatten(obj)) {
    const last = norm(keys[keys.length - 1]), two = keys.length > 1 ? norm(keys.slice(-2).join('')) : ''
    const hit = WANT.get(two) || WANT.get(last)
    const value = plain(v)
    if (!hit || !value) continue
    if (found[hit.col] && rank[hit.col] <= hit.rank) continue
    found[hit.col] = value; rank[hit.col] = hit.rank
  }
  const passport = (found.passport_number || '').toUpperCase().replace(/\s/g, '')
  if (!PASSPORT.test(passport)) return null
  found.passport_number = passport
  if (!found.full_name) found.full_name = [found.first_name, found.middle_name, found.last_name].filter(Boolean).join(' ')
  if (!found.full_name) return null
  for (const c of ['date_of_birth', 'passport_issue_date', 'passport_expiry_date']) {
    if (!found[c]) continue
    const d = date(found[c])
    if (d) found[c] = d; else delete found[c]
  }
  return found
}

/** Everyone in an answer, however deep. */
export function findPeople(json, out = [], depth = 0) {
  if (!json || typeof json !== 'object' || depth > 8) return out
  if (Array.isArray(json)) { for (const v of json) findPeople(v, out, depth + 1); return out }
  for (const k of ['data', 'result', 'item', 'record', 'payload']) {
    const inner = json[k]
    if (inner && typeof inner === 'object' && !Array.isArray(inner) && readPerson(inner)) return findPeople(inner, out, depth + 1)
  }
  const p = readPerson(json)
  if (p) { out.push({ person: p, raw: json }); return out }
  for (const v of Object.values(json)) findPeople(v, out, depth + 1)
  return out
}

const FIELD_OF = [
  [/passport.?size|size.?photo|headshot|profile.?(photo|picture|image)/i, 'Photo'],
  [/full.?body|fullbody|body.?photo|long.?photo/i, 'Full Body Photo'],
  [/medical/i, 'Medical Report'],
  [/visa/i, 'Visa'],
  [/contract/i, 'Contract'],
  [/\bcv\b|resume|^cv|cv$/i, 'CV'],
  [/passport/i, 'Passport'],
  [/photo|image|picture|avatar|face|personal/i, 'Photo'],
]
const IS_FILE = /\.(jpe?g|png|webp|pdf)(\?|#|$)/i
// Made in Adal Keep (a CV, the visa, an appointment slip, a receipt): only their numbers come.
export const MADE_HERE = /\bcv\b|^cv|cv$|resume|visa|slip|receipt|appointment|ticket|invoice|payment|tasheer|wakala|enjaz/i
export const madeHere = (f) => f.field === 'CV' || f.field === 'Visa' || MADE_HERE.test(`${f.field} ${f.label || ''}`)
// Simple files first: her face and passport, then the full body, then the rest.
export const fileTier = (f) => /^(Photo|Full Body Photo)$/.test(f.field) ? 0 : f.field === 'Passport' ? 1 : 2
/** Newest first: by the date the site gave her, else as its list showed her (newest on page 1). */
export function newestFirst(items) {
  const when = (raw) => { for (const k of ['createdAt', 'created_at', 'registeredAt', 'registrationDate', 'dateCreated', 'createdDate', 'updatedAt']) { const t = Date.parse(raw?.[k] ?? raw?.data?.[k] ?? ''); if (t) return t } return 0 }
  return items.map((p, i) => ({ p, i, t: when(p.raw) })).sort((a, b) => (b.t - a.t) || (a.i - b.i)).map(x => x.p)
}
/** n at a time; each worker takes the next job when it is free. */
async function pool(n, next, work) {
  await Promise.all(Array.from({ length: n }, async () => { for (let j; (j = next());) await work(j) }))
}

/** The files a record points to: { field, url }. */
export function filesOf(raw, origin) {
  const out = [], seen = new Set()
  for (const [keys, v] of flatten(raw, 4)) {
    if (typeof v !== 'string' || !v || v.length > 2000) continue
    const key = keys.join('.')
    const looks = IS_FILE.test(v) || (/^(https?:\/\/|\/)/.test(v) && /photo|image|picture|file|document|attachment/i.test(key))
    if (!looks) continue
    const field = FIELD_OF.find(([re]) => re.test(key))?.[1]
    if (!field) continue
    let url
    try { url = new URL(v, origin).href } catch { continue }
    if (!seen.has(url)) { seen.add(url); out.push({ field, url, label: key }) }
  }
  for (const list of [raw?.medias, raw?.media, raw?.attachments, raw?.documents, raw?.files]) {
    if (!Array.isArray(list)) continue
    for (const m of list) {
      if (!m || typeof m !== 'object' || m.deleted) continue
      const link = m.signedUrl || m.url || m.pdfSignedUrl || m.pdfUrl || m.fileUrl
      if (typeof link !== 'string' || !link) continue
      const label = [m.category, m.type, m.name, m.description].filter(v => typeof v === 'string').join(' ')
      const field = FIELD_OF.find(([re]) => re.test(label))?.[1] || 'Other'
      let url
      try { url = new URL(link, origin).href } catch { continue }
      if (!seen.has(url)) { seen.add(url); out.push({ field, url, label }) }
    }
  }
  return out
}

/** The address of the next page of a list, or null. */
/**
 * Every other page of a list at once, when its first answer says how many
 * there are and its address numbers its pages: [{ url, at }], else null (it is
 * then read one page after the other, as nextPage says).
 */
export function everyPage(url, json, count) {
  if (!count) return null
  const d = json?.data && !Array.isArray(json.data) ? json.data : {}
  const total = Number([json?.total, json?.totalCount, json?.totalElements, json?.meta?.total, json?.pagination?.total, d.total, d.totalCount, d.totalElements]
    .find(v => Number(v) > 0) || 0)
  if (!total) return null
  const u = new URL(url), q = u.searchParams
  const key = [...q.keys()].find(k => /^(page|pagenumber|pageno|pageindex|p)$/i.test(k))
  if (!key) return null
  const from = Number(q.get(key) || 0)
  if (!Number.isFinite(from)) return null
  // Its page size as asked (some rows may have had no passport), else the rows that came.
  const sizeKey = [...q.keys()].find(k => /^(pagesize|size|limit|per_?page|take|pagelength)$/i.test(k))
  const size = Number(sizeKey && q.get(sizeKey)) || Number(d.pageSize ?? json?.pageSize ?? json?.size) || count
  const pages = Math.min(Math.ceil(total / Math.max(size, 1)), 2000)
  if (pages < 2) return null
  const out = []
  for (let i = 1; i < pages; i++) { q.set(key, String(from + i)); out.push({ url: u.href, at: i }) }
  return out
}

export function nextPage(url, json, count) {
  if (typeof json?.next === 'string' && json.next) return new URL(json.next, url).href // Django style
  const u = new URL(url), q = u.searchParams
  const key = (re) => [...q.keys()].find(k => re.test(k))
  const page = key(/^(page|pagenumber|pageno|pageindex|p)$/i)
  if (page) { q.set(page, String(Number(q.get(page) || 0) + 1)); return u.href }
  const off = key(/^(offset|skip|start)$/i)
  if (off) { q.set(off, String(Number(q.get(off) || 0) + count)); return u.href }
  // No paging in the address, but the answer says there is more.
  const total = Number(json?.total ?? json?.totalCount ?? json?.totalElements ?? json?.count ?? json?.meta?.total ?? json?.pagination?.total ?? 0)
  if (total > count) { q.set('page', '2'); return u.href }
  return null
}

// ── In the site's tab ───────────────────────────────────────────────────────
const onSignIn = (page) => page.evaluate(() => {
  const seen = [...document.querySelectorAll('input[type="password"]')].some(i => i.offsetParent !== null)
  return seen || /\/(login|log-in|signin|sign-in|auth|realms)([\/?_-]|$)/i.test(location.pathname)
}).catch(() => true)

/** One read from the site as its own page would ask: its sign-in comes along. */
const askOnce = (page, url, headers, binary = false, init = {}) => page.evaluate(async (url, headers, binary, init) => {
  // A slow line: one read gives up after 90 s (a big file) or 45 s, and is tried again.
  const stop = new AbortController()
  setTimeout(() => stop.abort(), binary ? 90000 : 45000)
  const r = await fetch(url, { credentials: 'include', headers, signal: stop.signal, ...init })
  if (!r.ok) return { status: r.status }
  if (!binary) return { text: await r.text(), type: r.headers.get('content-type') || '' }
  const buf = new Uint8Array(await r.arrayBuffer())
  let s = ''
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return { base64: btoa(s), type: r.headers.get('content-type') || '' }
}, url, headers, binary, init).catch(() => null)

/**
 * The same, tried 3 times when the line drops (no answer, a time-out, the site
 * busy: 429 / 5xx), waiting 2 s then 6 s between. "Not there" (404 …) is final.
 * Answers null when it did not work, so the callers stay as they were.
 */
async function ask(page, url, headers, binary = false, init = {}) {
  for (let i = 0; i < 3; i++) {
    const got = await askOnce(page, url, headers, binary, init)
    if (got && !got.status) return got
    if (got?.status && got.status !== 429 && got.status < 500) return null
    if (i < 2) await sleep(i ? 6000 : 2000)
  }
  return null
}

/** Lists drawn on the page itself: each table row as { header: cell }. */
const readTables = (page) => page.evaluate(() => [...document.querySelectorAll('table')].flatMap(t => {
  const heads = [...t.querySelectorAll('thead th, thead td')].map(h => h.innerText.trim())
  if (!heads.length) return []
  return [...t.querySelectorAll('tbody tr')].map(r => Object.fromEntries([...r.cells].map((c, i) => { const img = c.querySelector('img'); return [heads[i] || `c${i}`, c.innerText.trim() || (img && (img.currentSrc || img.src)) || ''] })))
})).catch(() => [])

/**
 * A page of the site, as soon as it can be read: its HTML (not its pictures),
 * then its own calls for a moment — a site that keeps a line open (live
 * notifications) never goes quiet, so this never waits more than a few seconds.
 */
async function openPage(page, url, { idle = 500, most = 6000 } = {}) {
  const quiet = watchQuiet(page)
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {})
  await quiet.wait({ idle, most })
}
/** After a click: its calls for a moment. */
const settle = (page, { idle = 400, most = 5000 } = {}) => watchQuiet(page).wait({ idle, most })

/**
 * The tab's own calls, from now on: wait() ends once at most two are open
 * (a line kept open for live news never closes) for `idle` ms, or after `most`.
 * (The browser's own network idle never came on a tab whose pictures were
 * stopped mid-way: every page waited its 6 s.)
 */
function watchQuiet(page) {
  if (!page.waitForNetworkIdle || !page.off) return { wait: ({ idle }) => sleep(Math.min(idle, 200)) }
  const live = new Set()
  const onReq = (r) => live.add(r), onEnd = (r) => live.delete(r)
  page.on('request', onReq); page.on('requestfinished', onEnd); page.on('requestfailed', onEnd)
  return {
    wait: ({ idle, most }) => new Promise((resolve) => {
      const t0 = Date.now()
      let calm = 0
      const tick = setInterval(() => {
        calm = live.size <= 2 ? calm + 100 : 0
        if (calm >= idle || Date.now() - t0 >= most) {
          clearInterval(tick)
          page.off('request', onReq); page.off('requestfinished', onEnd); page.off('requestfailed', onEnd)
          resolve()
        }
      }, 100)
    }),
  }
}

const links = (page) => page.evaluate(() => [...new Set([...document.querySelectorAll('a[href]')].map(a => a.href))]).catch(() => [])
const AVOID = /log.?out|sign.?out|delete|remove|destroy|edit|create|\/new|\/add|settings|billing|payment/i
const PEOPLE = /broker|candidat|worker|cv|employee|applicant|maid|hr-pool|recruit|labou?r|people|profile|template/i
const hasId = (p) => /\/(\d+|[0-9a-f]{16,}|[0-9a-f-]{32,})(\/|$)/i.test(p)

const pressNext = (page) => page.evaluate(() => {
  const seen = (e) => e.offsetParent !== null && !e.disabled && e.getAttribute('aria-disabled') !== 'true' && !/disabled/.test(e.className + (e.parentElement?.className || ''))
  const b = [...document.querySelectorAll('a[rel="next"], [aria-label*="next" i], li.next a, .pagination a, .pagination button, nav button')]
    .filter(seen).find(e => e.rel === 'next' || /next/i.test(e.getAttribute('aria-label') || '') || /^(next|›|»|>)$/i.test(e.innerText.trim()) || e.parentElement?.className?.includes?.('next'))
  if (!b) return false
  b.click()
  return true
}).catch(() => false)

/**
 * Musaned with a saved account: the same steps the robots use — Login, its
 * username and password (as saved in Portals), the agency's own card, the
 * dashboard. A picture code, if Musaned shows one, is typed by the person in
 * the window; the copy waits for the sign-in as always and then goes on.
 */
export async function musanedSignIn(db, page, accountId, say, check) {
  const acct = await withAgencyPassword(db, await db('musaned_accounts').where('id', Number(accountId)).first().catch(() => null))
  if (!acct?.username || !acct?.password) return
  const w = await import('./musanedWorkflow.js')
  const ctx = { db, account_id: acct.id, musaned_username: acct.username, musaned_password: acct.password, musaned_name: acct.name, runId: 'move', profileId: '-' }
  page.__adalMusanedCtx = ctx // the HR pool is reached through this agency's own card
  try {
    say(`Signing in to Musaned as ${acct.name}…`)
    // The name and password from the vault, a person's tick only, Sign in
    // pressed at once, the authenticator code, the agency's card (signInMusaned).
    // (Musaned moves to its sign-in page while it is looked at, "detached frame": again.)
    const sctx = { ...ctx, profileName: acct.name, notify: async (title) => say(title), isCancelled: () => { check(); return false } }
    for (let i = 0; i < 3; i++) {
      try { await w.signInMusaned(page, sctx); break } catch (e) { if (e.cancelled || !/detached|Execution context/i.test(e.message) || i === 2) throw e; await sleep(2000) }
    }
    // Signed in: Musaned shows its agencies — this account's own card, then the dashboard.
    // (Up to 30 minutes: the person types the picture's letters when they get to it.)
    let denied = 0
    for (const end = Date.now() + 30 * 60_000; Date.now() < end;) {
      check()
      // Signed in already (by the person, or Musaned in Arabic): a Musaned page that is not the sign-in.
      const at = (() => { try { return new URL(page.url()) } catch { return null } })()
      // Musaned's "Access Denied" (/403): a page opened before the agency was chosen.
      // Back to its front page, where the agency's own card is chosen again.
      if (at && at.host === 'tawtheeq.musaned.com.sa' && /^\/403\b/.test(at.pathname)) {
        if (++denied > 3) { say('Musaned keeps saying "Access Denied": choose the agency on the first Musaned page (open it in Browsers)'); return }
        say('Musaned said "Access Denied" — choosing the agency again')
        await page.goto('https://tawtheeq.musaned.com.sa/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
        await sleep(3000)
        continue
      }
      if (at && at.host === 'tawtheeq.musaned.com.sa' && /^\/(hr-pool|employment-requests|dashboard|candidates|contracts|organizations)/.test(at.pathname)) return
      const s = await w.snapshotState(page).catch(() => null)
      // The agency's card first: "Organizations" is on that page too, and the HR pool opened before it is "Access Denied".
      if (s?.hasAgencyPicker) { await w.stepClickAgencyCard(page, ctx).catch(() => {}); await w.stepClickGoToDashboard(page, ctx).catch(() => {}); return }
      if (s?.hasGoToDashboard && !s?.hasDashboardNav) { await w.stepClickGoToDashboard(page, ctx).catch(() => {}); return }
      if (s?.hasDashboardNav) return
      await sleep(1500)
    }
  } catch (e) {
    if (e.stopped) throw e
    console.warn('[transition musaned] sign-in with the saved account:', e.message)
    say('Sign in to Musaned: open it in Browsers')
  }
}

// ── Going on after a restart ────────────────────────────────────────────────
// A move that was running when Adal Keep stopped (a restart, an update, the
// PC turned off) is noted here and started again by itself: its ledger makes
// it go on from where it was. Stopped by a person or finished: forgotten.
const RUNNING_FILE = path.join(DIR, 'running.json')
const readRunning = () => { try { return JSON.parse(fs.readFileSync(RUNNING_FILE, 'utf8')) } catch { return {} } }
const writeRunning = (r) => { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(RUNNING_FILE, JSON.stringify(r)) } catch {} }
function noteRunning(id, url, resumed) {
  const r = readRunning()
  r[id] = { url, at: new Date().toISOString(), tries: resumed ? (r[id]?.tries || 0) + 1 : 0 }
  writeRunning(r)
}
function forgetRunning(id) { const r = readRunning(); if (r[id]) { delete r[id]; writeRunning(r) } }

/** At start-up: the moves that were cut off go on (up to 5 times each, 90 s after start). */
export function resumeTransitions(db, { delayMs = 90000 } = {}) {
  const r = readRunning()
  for (const [id, m] of Object.entries(r)) {
    if (!SOURCES[id] || !m?.url) { forgetRunning(id); continue }
    if ((m.tries || 0) >= 5) { console.warn(`[transition ${id}] stopped 5 times in a row: not started again by itself`); forgetRunning(id); continue }
    set(id, { ...blank(), status: 'waiting', step: `Going on from where it stopped (in ${Math.round(delayMs / 1000)} s)…`, site: m.url })
    setTimeout(() => {
      if (stateOf(id).status !== 'waiting') return   // started by a person meanwhile, or stopped
      console.log(`[transition ${id}] going on from where it stopped`)
      try { startTransition(db, id, m.url, { resumed: true }) } catch (e) { console.warn(`[transition ${id}] could not go on:`, e.message) }
    }, delayMs).unref?.()
  }
}

// ── The copy ────────────────────────────────────────────────────────────────
export function startTransition(db, id, link, deps = {}) {
  const source = deps.source || SOURCES[id]
  if (!source) throw new Error('Unknown system')
  if (['signing-in', 'copying'].includes(stateOf(id).status)) return stateOf(id)
  const url = link || source.url
  if (!url) throw new Error('Paste the address first')
  set(id, { ...blank(), status: 'signing-in', step: deps.resumed ? `Going on from where it stopped: opening ${source.name}…` : `Opening ${source.name}…`, site: url })
  if (!deps.limit && !deps.page) noteRunning(id, url, deps.resumed)   // (tests and trial moves are not noted)
  // A move takes hours on a slow line: the PC must not sleep in the middle.
  const letSleep = (deps.keepAwake || keepAwake)(`moving from ${source.name}`)
  // The robot history keeps each move: who, where, how it ended, the step and a picture of its tab.
  const history = import('./runHistory.js').then(async h => ({ h, rid: await h.begin(db, {
    kind: 'move', workflow_id: id, workflow: `Move from ${source.name}`, site: source.name,
    employee: (await (await import('./activeEmployee.js')).getActiveEmployee(db).catch(() => null))?.name,
  }) })).catch(() => null)
  const closeHistory = async (outcome, reason, step = stateOf(id).step) => {
    const x = await history
    if (!x?.rid) return
    const page = movePages.get(id)
    movePages.delete(id)
    await x.h.finish(db, x.rid, { outcome, reason, step: step || '', page })
  }
  run(db, id, source, url, deps).finally(letSleep).then(async () => {
    forgetRunning(id)
    closeHistory(stateOf(id).status === 'stopped' ? 'stopped' : 'done').catch(() => {})
    // Done: what came in is backed up as soon as no agent is working.
    try { (await import('./telegramBackup.js')).backupSoon() } catch {}
  }).catch(e => {
    if (e.stopped) forgetRunning(id)   // a person pressed Stop
    console.error(`[transition ${id}]`, e)
    closeHistory(e.stopped ? 'stopped' : 'failed', e.stopped ? '' : e.message, stateOf(id).step).catch(() => {})
    set(id, { status: e.stopped ? 'stopped' : 'failed', step: '', error: e.stopped ? null : e.message })
  })
  return stateOf(id)
}

const within = (p, ms) => Promise.race([p, sleep(ms).then(() => null)])

/** The browser holds a sign-in for this site (a cookie of its own). */
async function hasCookies(browser, origin) {
  try {
    const host = new URL(origin).hostname
    const cdp = await browser.target().createCDPSession()
    try {
      const { cookies } = await cdp.send('Storage.getCookies')
      return cookies.some(c => { const d = String(c.domain || '').replace(/^\./, ''); return host === d || host.endsWith('.' + d) })
    } finally { cdp.detach().catch(() => {}) }
  } catch { return false }
}

/**
 * The tab a move works in (asked on 2026-11-20: "it opens Chrome, and going to
 * another website is really slow"). Always in Adal Browser:
 *   1. a free tab already on the site and signed in: taken, nothing shows;
 *   2. the browser holds the site's sign-in: a tab out of sight goes there;
 *   3. else a window for a person to sign in.
 */
async function workTab(db, browser, id, source, url, deps, check) {
  if (deps.page || deps.personPage) return { page: deps.page || deps.personPage, quiet: false }
  if (deps.openForPerson) return { page: await deps.openForPerson(), quiet: false }
  const origin = new URL(url).origin
  const signedIn = async (tab) => {
    if (source.token) return !!(await source.token(tab).catch(() => null))
    let home = false
    try { home = new URL(tab.url()).origin === origin } catch {}
    return home && !(await onSignIn(tab))
  }
  // Musaned: only its main account signs in in the browser's own space.
  let mine = true
  if (id === 'musaned' && deps.accountId) {
    const main = await db('musaned_accounts').orderBy('is_default', 'desc').orderBy('id').first('id').catch(() => null)
    mine = !main || Number(main.id) === Number(deps.accountId)
  }
  if (mine && browser?.pages && browser?.target) {
    const tm = await import('./tabManager.js')
    const free = await tm.borrowOpenTab(browser, id, await tm.activeRunIds(db)).catch(() => null)
    if (free) {
      let same = false
      try { same = new URL(free.url()).origin === origin } catch {}
      if (id === 'musaned') listenMusaned(free)
      if (same && await within(signedIn(free), 10000)) {
        await tm.setupTab(free)
        console.log(`[transition ${id}] signed in already: the tab on ${origin} is used`)
        return { page: free, quiet: true, borrowed: true }
      }
      await tm.doneWithTab(free)
    }
    if (await hasCookies(browser, origin)) {
      const tab = await newRunTab(browser).catch(() => null)
      if (tab) {
        tab.__adalBorrowed = true   // no run takes it while it is looked at
        if (id === 'musaned') listenMusaned(tab)
        await tm.setupTab(tab)
        await tab.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {})
        for (let t0 = Date.now(), ok = 0; Date.now() - t0 < (id === 'musaned' ? 20000 : 8000);) {
          check()
          ok = (await within(signedIn(tab), 8000)) ? ok + 1 : 0
          if (ok >= (source.token ? 1 : 2)) {
            console.log(`[transition ${id}] signed in already: copying in a tab out of sight`)
            return { page: tab, quiet: true }
          }
          await sleep(1000)
        }
        await tab.close().catch(() => {})
      }
    }
  }
  return { page: await openForPerson(), quiet: false }
}

async function run(db, id, source, url, deps) {
  let stopUrgent = () => {}
  const earlyMade = new Map()   // her profile id → her passport (made while the pages were read)
  let byProfileEarly = (pid, pn) => { earlyMade.set(pid, pn) }
  const check = () => { if (stateOf(id).stop) { const e = new Error('Stopped'); e.stopped = true; throw e } }
  const browser = deps.browser || await getBrowser()
  const { page, quiet, borrowed } = await workTab(db, browser, id, source, url, deps, check)
  movePages.set(id, page)
  if (!deps.page) page.__adalBorrowed = true   // the move's tab: no run takes it meanwhile
  set(id, { step: quiet ? `Signed in to ${source.name} already: copying` : deps.resumed ? `Going on from where it stopped: sign in to ${source.name} if the window asks` : `Sign in to ${source.name} in the window that opened` })
  // Done with the tab: kept, out of sight, signed in for the next move (never closed under a person).
  let gone = false
  const letGo = async () => {
    if (gone || deps.page) return
    gone = true
    if (deps.personPage || deps.openForPerson) { await page.close().catch(() => {}); return }   // a Companion's window
    page.off?.('response', onResponse)
    if (borrowed) { await (await import('./tabManager.js')).doneWithTab(page).catch(() => {}); return }
    page.__adalBorrowed = false
    if (!quiet) await (deps.sendAway || sendAway)(page).catch(() => {})
  }
  const folder = path.join(deps.dir || DIR, `${id}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`)
  fs.mkdirSync(folder, { recursive: true })
  set(id, { folder })

  // What the site's pages ask for, read as it goes by.
  const origin = new URL(url).origin
  const people = new Map()      // passport → { person, raw }
  const listRank = new Map()    // passport → where her list page put her (pages read side by side)
  const lists = new Map()       // address → how to read it again
  const htmlTemplates = []
  const brokersFound = new Map() // the site's brokers, by its own id
  const brokerLists = new Map()  // the broker list's address → how to read its next pages
  // Each girl is made as a profile as soon as her line is read (asked on
  // 2026-11-14: "when 1 profile is downloaded, create the profile — don't wait
  // until the whole thing finishes"): one at a time, behind the reading. Her
  // record, broker and files come after, as before.
  const early = new Map()        // passport → her profile id (made while the pages are read)
  let making = Promise.resolve()
  const makeNow = (pn) => {
    if (deps.limit || early.has(pn)) return
    early.set(pn, null)
    making = making.then(async () => {
      const g = people.get(pn)
      if (!g || stateOf(id).stop) return
      try {
        const pid = await saveProfile(db, id, source, g.person)
        early.set(pn, pid)
        waitingFiles.set(pid, id)
        byProfileEarly(pid, pn)
        set(id, { saved: [...early.values()].filter(Boolean).length, step: `Reading the pages: ${people.size} found, ${[...early.values()].filter(Boolean).length} already made as profiles` })
      } catch (e) { console.warn(`[transition ${id}] could not make a profile yet: ${e.message}`) }
    })
  }
  const add = (found) => {
    for (const f of found) {
      const had = people.get(f.person.passport_number)
      people.set(f.person.passport_number, had ? { person: { ...f.person, ...had.person }, raw: { ...f.raw, ...had.raw } } : f)
      makeNow(f.person.passport_number)
    }
    set(id, { people: people.size })
  }
  const netLog = path.join(folder, 'network.txt')
  const keysOf = (j, d = 0) => !j || typeof j !== 'object' || d > 3 ? '' : Array.isArray(j) ? `[${j.length}]` + keysOf(j[0], d + 1) : '{' + Object.keys(j).slice(0, 60).map(k => k + (j[k] && typeof j[k] === 'object' ? keysOf(j[k], d + 1) : '')).join(',') + '}'
  const onResponse = async (r) => {
    try {
      const req = r.request()
      if (['xhr', 'fetch', 'document'].includes(req.resourceType())) {
        let shape = ''
        if (/json/i.test(r.headers()['content-type'] || '')) shape = keysOf(await r.json().catch(() => null))
        fs.appendFile(netLog, `${req.method()} ${r.status()} ${req.resourceType()} ${(r.headers()['content-type'] || '').split(';')[0]} ${r.url().replace(/[?#].*/, '')} ${shape.slice(0, 3000)}\n`, () => {})
      }
      if (!/json/i.test(r.headers()['content-type'] || '') || !['xhr', 'fetch'].includes(req.resourceType())) return
      const json = await r.json()
      const brokerList = source.brokersFrom?.test(r.url())
      if (!source.brokersFrom || brokerList) collectBrokers(json, r.url(), brokersFound)
      if (brokerList) {
        const h0 = req.headers()
        const n = [json?.data?.data, json?.data, json?.items, json?.results].find(Array.isArray)?.length || 0
        if (n && !brokerLists.has(r.url().replace(/[?#].*/, ''))) brokerLists.set(r.url().replace(/[?#].*/, ''), { url: r.url(), headers: Object.fromEntries(Object.entries(h0).filter(([k]) => k === 'authorization' || k === 'accept' || k.startsWith('x-'))), json, count: n })
        return
      }
      const found = findPeople(json)
      if (/template/i.test(r.url())) htmlTemplates.push(...templatesIn(json))
      if (!found.length) return
      add(found)
      const h = req.headers()
      const headers = Object.fromEntries(Object.entries(h).filter(([k]) => k === 'authorization' || k === 'accept' || k.startsWith('x-')))
      const post = req.method() === 'POST'
      if (post && !/search|list|filter|query|paged/i.test(r.url())) return
      if (!lists.has(r.url())) lists.set(r.url(), { headers, json, count: found.length, method: req.method(), body: req.postData() })
    } catch {}
  }
  if (!source.deep) page.on('response', onResponse)
  // Systems that send finished pages instead of data (Pextran): every list
  // table shown (a column header naming the passport) is read row by row, as
  // { header: cell } — the same people reader then knows them.
  let tableTimer = null
  if (!source.deep) {
    tableTimer = setInterval(async () => {
      if (page.isClosed?.()) return
      const rows = await page.evaluate(() => {
        const out = []
        for (const t of document.querySelectorAll('table')) {
          const head = [...(t.tHead?.rows?.[0]?.cells || t.rows?.[0]?.cells || [])].map(c => (c.innerText || '').trim())
          if (!head.some(h => /passport/i.test(h))) continue
          const body = t.tBodies?.[0] ? [...t.tBodies[0].rows] : [...t.rows].slice(1)
          for (const r of body) {
            const o = {}
            ;[...r.cells].forEach((c, i) => { if (!head[i]) return; const img = c.querySelector('img'); o[head[i]] = (c.innerText || '').trim() || (img && (img.currentSrc || img.src)) || '' })
            out.push(o)
          }
        }
        return out
      }).catch(() => [])
      const found = rows.length ? findPeople(rows) : []
      if (found.length) add(found)
    }, 3000)
    tableTimer.unref?.()
  }

  try {
    if (!quiet) {
      windows.set(id, page)
      // Musaned: its window's own calls heard from the start (the HR pool's list comes as the page opens).
      if (id === 'musaned') listenMusaned(page)
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 }).catch(() => {})
      await page.bringToFront().catch(() => {})
      if (id === 'musaned' && deps.accountId) await (deps.musanedSignIn || musanedSignIn)(db, page, deps.accountId, (step) => set(id, { step }), check)
    }
    // Signed in: the site says so, or else off the sign-in page and staying off it.
    const waitSignIn = async (tab) => {
      for (let t0 = Date.now(), calm = 0, first = true; ; first = false) {
        check()
        if (tab.isClosed?.()) throw new Error('The sign-in window was closed before signing in. Press the button again.')
        if (Date.now() - t0 > SIGN_IN_WAIT) throw new Error('Nobody signed in within 15 minutes. Press the button again: it goes on from where it stopped.')
        if (!first) await sleep(1000)
        if (source.token) { const t = await source.token(tab); if (t) return t; continue }
        let home = false
        try { home = new URL(tab.url()).origin === origin } catch {}
        calm = (!home || await onSignIn(tab)) ? 0 : calm + 1
        if (calm >= 2) return true
      }
    }
    const signedIn = await waitSignIn(page)
    windows.delete(id)
    if (!source.deep && !quiet) await (deps.sendAway || sendAway)(page).catch(() => {})
    // Reading lists: no pictures, videos or trackers come down (the files are fetched apart).
    if (!source.deep && page.setRequestInterception) await (await import('./tabManager.js')).setupTab(page).catch(() => {})
    // Prioritize works from the first girl made, whatever the move is doing
    // (reading the pages, making brokers, making the profiles, records or
    // files): her record and files come within a second or two (2026-11-14:
    // before, a press waited until the move reached the records).
    // The list's address and headers (known once its first page came): her record is read there.
    let stem = null, headers = {}
    const listNow = () => {
      const [base, firstList] = [...lists.entries()][0] || []
      if (base) { stem = base.replace(/[?#].*/, '').replace(/\/$/, ''); headers = firstList?.headers || {} }
    }
    // What each girl has (her files, found when she is first read) and what is done,
    // kept in data/transitions: a move that stopped goes on from where it was.
    const ledgerFile = path.join(deps.dir || DIR, `${id}-${new URL(origin).hostname}-ledger.json`)
    let ledger = {}
    try { ledger = JSON.parse(fs.readFileSync(ledgerFile, 'utf8')) } catch {}
    let ledgerTimer = null
    const saveLedger = (now) => {
      clearTimeout(ledgerTimer)
      const write = () => { try { fs.writeFileSync(ledgerFile, JSON.stringify(ledger)) } catch {} }
      if (now) write(); else ledgerTimer = setTimeout(write, 2000)
    }
    const entry = (g) => (ledger[g.person.passport_number] ||= { text: false, files: null, done: [] })
    let tmpDir = null
    const tmpOf = () => (tmpDir ||= fs.mkdtempSync(path.join(os.tmpdir(), 'adal-transition-')))
    const saved = []
    const byProfile = new Map()
    for (const [pid, pn] of earlyMade) { const g = people.get(pn); if (g) { g.profileId = pid; byProfile.set(pid, g) } }
    byProfileEarly = (pid, pn) => { const g = people.get(pn); if (g) { g.profileId = pid; byProfile.set(pid, g) } }
    // 2. Her own record.
    let works = 0, tried = 0, settled = 0
    const readRecord = async (g) => {
      if (g.recordRead || !stem) return
      g.recordRead = true
      const e = entry(g)
      if (e.text && e.files) return   // a move before read her already: her text is in, her files are listed
      const rid = g.raw.id ?? g.raw._id ?? g.raw.uuid
      // Six answered and none was her record: this site has no record page.
      if (rid == null || (settled >= 6 && !works)) return
      tried++
      const got = await ask(page, `${stem}/${rid}`, headers).catch(() => null).finally(() => { settled++ })
      let json = null
      try { json = JSON.parse(got?.text) } catch {}
      const more = json && findPeople(json).find(f => f.person.passport_number === g.person.passport_number)
      if (!more) return
      works++
      g.person = { ...more.person, ...g.person }
      g.raw = { ...g.raw, ...more.raw }
      await saveProfile(db, id, source, g.person)
      e.text = true
      e.files = filesFor(g).map(x => ({ field: x.field, url: x.url, label: x.label || '' }))
      saveLedger()
    }
    // 3. Her files.
    const filesFor = (g) => [...filesOf(g.raw, origin), ...(source.files?.(g.raw, origin) || [])].filter(f => !madeHere(f))
    const filesLeft = (g) => { const e = entry(g); return (e.files || filesFor(g)).filter(x => !madeHere(x) && !e.done.includes(x.url)) }
    // A file of this kind an earlier move of hers already brought (named "<passport>-<field>…"):
    // not downloaded again — a move done twice is quick.
    const broughtBefore = (g, f) => db('files').join('profile_fields', 'files.profile_field_id', 'profile_fields.id')
      .where('profile_fields.profile_id', g.profileId).where('profile_fields.name', f.field)
      .where('files.original_name', 'like', `${g.person.passport_number}-${f.field}%`.replace(/\s/g, '_')).first('files.id').catch(() => null)
    const fetchFile = async (g, f) => {
      // (Her one photo, full body photo and passport: a girl can have several other documents of one kind.)
      if (/^(Photo|Full Body Photo|Passport)$/.test(f.field) && await broughtBefore(g, f)) return true
      let here = false
      try { here = new URL(f.url).origin === origin } catch {}
      let got = here ? await ask(page, f.url, headers, true).catch(() => null) : null
      for (let i = 0; i < 3 && !got?.base64 && /^https?:/.test(f.url); i++) {
        try {
          const r = await fetch(f.url, { signal: AbortSignal.timeout(90000) })
          if (r.ok) got = { base64: Buffer.from(await r.arrayBuffer()).toString('base64'), type: r.headers.get('content-type') || '' }
          else if (r.status !== 429 && r.status < 500) break
        } catch {}
        if (!got?.base64 && i < 2) await sleep(i ? 6000 : 2000)
      }
      // Another site's file only the page may read (its sign-in): once, without the site's headers.
      if (!got?.base64 && !here) got = await askOnce(page, f.url, {}, true).catch(() => null)
      if (got?.base64 && /octet/i.test(got.type)) got.type = /\.pdf(\?|$)/i.test(f.url) ? 'application/pdf' : /\.png(\?|$)/i.test(f.url) ? 'image/png' : 'image/jpeg'
      if (!got?.base64 || !/image|pdf|octet/i.test(got.type)) return false
      const ext = /pdf/i.test(got.type) ? '.pdf' : /png/i.test(got.type) ? '.png' : /webp/i.test(got.type) ? '.webp' : '.jpg'
      const file = path.join(tmpOf(), `${g.person.passport_number}-${f.field}-${Math.random().toString(36).slice(2, 7)}${ext}`.replace(/\s/g, '_'))
      fs.writeFileSync(file, Buffer.from(got.base64, 'base64'))
      let ok = false
      try { if (await saveOnProfile(db, g.profileId, f.field, file, path.basename(file))) set(id, { files: stateOf(id).files + 1 }); ok = true } catch { set(id, { failed: stateOf(id).failed + 1 }) }
      fs.rm(file, { force: true }, () => {})
      return ok
    }
    const filesDone = (g) => { if (g.tiersLeft && !g.tiersLeft.size) waitingFiles.delete(g.profileId) }
    const takeTier = async (g, tier) => {
      if (!g.tiersLeft?.has(tier)) return
      g.tiersLeft.delete(tier)
      for (const f of filesLeft(g).filter(x => fileTier(x) === tier)) {
        check()
        if (await fetchFile(g, f)) { entry(g).done.push(f.url); saveLedger() }
      }
      filesDone(g)
    }
    // Asked for first: her record and every file now.
    const urgent = async () => {
      const pid = firstPlease.shift()
      const g = byProfile.get(pid)
      if (!g) return
      listNow()
      g.profileId = pid
      set(id, { step: `First: ${g.person.full_name}` })
      await readRecord(g)
      g.tiersLeft ??= new Set([0, 1, 2])
      for (const t of [0, 1, 2]) await takeTier(g, t)
      waitingFiles.delete(g.profileId)
    }
    const jobsOf = (list) => { let i = 0; return () => firstPlease.some(p => byProfile.has(p)) ? { urgent: true } : list[i++] }

    let urgentBusy = false
    const urgentTimer = setInterval(async () => {
      if (urgentBusy || !firstPlease.some(p => byProfile.has(p))) return
      urgentBusy = true
      try { await urgent() } catch (e) { console.warn(`[transition ${id}] Prioritize:`, e.message) } finally { urgentBusy = false }
    }, 1000)
    urgentTimer.unref?.()
    stopUrgent = () => clearInterval(urgentTimer)

    set(id, { status: 'copying', step: 'Reading the lists' })

    if (source.deep) {
      // The window has done its work: from here on the browser is not needed.
      clearInterval(tableTimer)
      if (!source.keepTab) await letGo()
      await source.deep({
        progressName: `${id}-progress${deps.accountId ? '-' + deps.accountId : ''}.json`,
        db, token: signedIn, folder, check, readPerson, limit: deps.limit, download: deps.download,
        set: (patch) => set(id, patch), state: () => stateOf(id), save: (person) => saveProfile(db, id, source, person),
        // The sign-in ran out: a window for a person, then back out of sight.
        signIn: async () => {
          set(id, { status: 'signing-in', step: `${source.name} signed out. Sign in again in Browsers: the copy goes on by itself` })
          const again = await (deps.openForPerson || openForPerson)()
          windows.set(id, again)
          try {
            await again.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 }).catch(() => {})
            const token = await waitSignIn(again)
            set(id, { status: 'copying', step: 'Going on with the copy' })
            return token
          } finally {
            windows.delete(id)
            await again.close().catch(() => {})
          }
        },
      })
      set(id, { step: 'Cutting out the CV header' })
      await takeCvHeader(db, id, source)
      set(id, { status: 'done', step: '' })
      return
    }

    // Every list page, those with people first.
    const queue = (source.start || []).map(p => new URL(p, origin).href)
    const seen = new Set()
    const pick = () => queue.sort((a, b) => PEOPLE.test(b) - PEOPLE.test(a)).shift()
    const cvPages = []
    const notFound = []   // pages the site said do not exist (404)
    const take = async () => {
      for (const l of await links(page)) {
        const u = new URL(l)
        if (u.origin !== origin) continue
        if (source.only && !source.only.test(u.pathname)) continue
        if (/\/(cv|print)\b/i.test(u.pathname) && cvPages.length < MAX_TEMPLATES) cvPages.push(u.href)
        if (!AVOID.test(u.pathname) && !hasId(u.pathname) && !seen.has(u.href) && !queue.includes(u.href)) queue.push(u.href)
      }
    }
    await take()
    while (queue.length && seen.size < MAX_PAGES) {
      check()
      const at = pick()
      seen.add(at)
      set(id, { step: `Reading ${new URL(at).pathname}` })
      await openPage(page, at)
      if (await page.evaluate(() => /\b404\b|could not be found|page not found/i.test(document.title + ' ' + (document.body?.innerText || '').slice(0, 600))).catch(() => false)) notFound.push(new URL(at).pathname)
      if (await onSignIn(page)) throw new Error('The site signed out. Press the button again')
      add(findPeople(await readTables(page)))
      await take()
      // A list with no paging in its address: its own Next button.
      for (let i = 0, before = -1; i < 500 && people.size !== before; i++) {
        before = people.size
        check()
        if (!(await pressNext(page))) break
        await sleep(150)
        await settle(page)
        add(findPeople(await readTables(page)))
      }
    }

    // Each list to its last page.
    let requests = 0
    // (A page asked for here is heard as it goes by, and joins the lists: never read again.)
    const asked = new Set()
    for (const [first, l] of lists) {
      if (asked.has(first)) continue
      asked.add(first)
      const all = l.method === 'POST' ? null : everyPage(first, l.json, l.count)
      if (all) {
        for (const p of all) asked.add(p.url)
        let i = 0, n = 0
        await pool(4, () => (requests < MAX_REQUESTS ? all[i++] : undefined), async ({ url: u, at: rank }) => {
          check()
          requests++
          const got = await ask(page, u, l.headers)
          let json = null
          try { json = JSON.parse(got?.text) } catch {}
          const found = json ? findPeople(json) : []
          found.forEach((f, k) => { if (!listRank.has(f.person.passport_number)) listRank.set(f.person.passport_number, rank * 100000 + k) })
          add(found)
          set(id, { step: `Reading every page: ${++n + 1} of ${all.length + 1} — ${people.size} so far` })
        })
        continue
      }
      let at = first, json = l.json, count = l.count
      for (;;) {
        check()
        const next = nextPage(at, json, count)
        if (!next || next === at || ++requests > MAX_REQUESTS) break
        asked.add(next)
        set(id, { step: `Reading every page: ${people.size} so far` })
        const got = await ask(page, next, l.headers, false, l.method === 'POST' ? { method: 'POST', body: l.body } : {})
        try { json = JSON.parse(got?.text) } catch { break }
        const found = findPeople(json)
        const before = people.size
        add(found)
        if (!found.length || people.size === before) break
        at = next; count = found.length
        await sleep(120)
      }
    }

    for (const l of brokerLists.values()) {
      let at = l.url, json = l.json, count = l.count
      for (let i = 0; i < 200; i++) {
        check()
        const total = Number(json?.data?.total ?? json?.total ?? 0)
        const u = new URL(at)
        const pg = Number(u.searchParams.get('page') || json?.data?.page || 1)
        if (!total || pg * count >= total) break
        u.searchParams.set('page', String(pg + 1))
        if (!u.searchParams.has('pageSize') && count) u.searchParams.set('pageSize', String(count))
        const got = await ask(page, u.href, l.headers)
        try { json = JSON.parse(got?.text) } catch { break }
        const before = brokersFound.size
        collectBrokers(json, u.href, brokersFound)
        if (brokersFound.size === before) break
        at = u.href
      }
    }
    set(id, { step: `Brokers found: ${brokersFound.size}` })
    const brokerOf = new Map()   // the site's broker id → Adal Keep broker id
    if (brokersFound.size && !deps.limit) {
      set(id, { step: `Making the brokers: ${brokersFound.size}` })
      const b = await saveBrokers(db, [], brokersFound, source.name)
      for (const [k, v] of b.mine || []) brokerOf.set(String(k), v)
      set(id, { brokers: (b.mine?.size) || (b.created + b.filled) })
      console.log(`[transition ${id}] brokers first: ${b.created} new, ${b.filled} filled`)
    }
    for (const r of await db('brokers').where('notes', 'like', `${source.name} broker %`).select('id', 'notes').catch(() => [])) {
      const m = String(r.notes).split('\n')[0].match(/ broker (.+)$/)
      if (m && !brokerOf.has(m[1])) brokerOf.set(m[1], r.id)
    }

    if (!people.size && notFound.length) throw new Error(`${source.name} says “page not found” (404) for ${notFound.join(', ')} at ${origin}. Check the address is your agency's own (like https://NAME.agency.pextran.com/) and that this account can open Recruits.`)
    fs.writeFileSync(path.join(folder, 'people.json'), JSON.stringify([...people.values()].map(p => p.raw), null, 1))

    // Into Adal Keep, the newest girls first:
    //   1. every girl as a profile with what the list says (she shows at once),
    //   2. her own record (more text), several at a time,
    //   3. her files — simple ones first — several at a time.
    // A girl a person presses Prioritize on gets 2 and 3 at once, then the rest go on.
    await making   // the profiles made while reading are all in
    // (As the list showed them, page by page, when the site gives no dates.)
    const rank = (pn) => listRank.get(pn) ?? -1
    const order = newestFirst([...people.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).map(([, g]) => g)).slice(0, deps.limit || Infinity)
    try {
      // 1. Text.
      let n = 0
      for (const g of order) {
        check()
        set(id, { step: `Making the profiles: ${++n} of ${order.length}`, saved: n })
        g.profileId = await saveProfile(db, id, source, g.person)
        const myBroker = brokerOf.get(String(g.raw.brokerId ?? g.raw.broker_id ?? g.raw.data?.brokerId ?? ''))
        if (myBroker) await db('profiles').where('id', g.profileId).where(q => q.whereNull('broker_id').orWhere('broker_id', 0)).update({ broker_id: myBroker }).catch(() => {})
        saved.push(g)
        byProfile.set(g.profileId, g)
        waitingFiles.set(g.profileId, id)
        entry(g).profile = g.profileId
      }
      saveLedger(true)

      listNow()
      let r = 0
      await pool(6, jobsOf(order), async (g) => {
        check()
        if (g.urgent) return urgent()
        await readRecord(g)
        set(id, { step: `Reading each girl's record: ${++r} of ${order.length}` })
      })
      for (const g of order) g.tiersLeft ??= new Set([0, 1, 2])
      // Everyone's personal and full body photos first, then everyone's passport, then the rest.
      for (const t of [0, 1, 2]) {
        let k = 0
        await pool(6, jobsOf(order.map(g => ({ g, t }))), async (j) => {
          check()
          if (j.urgent) return urgent()
          set(id, { step: `Files (${['personal and full body photos', 'passports', 'other documents'][t]}): ${Math.min(++k, order.length)} of ${order.length} girls` })
          await takeTier(j.g, j.t)
        })
      }
      if (brokersFound.size) {
        set(id, { step: 'Making the brokers' })
        // A trial move: only the brokers of the girls it saved.
        const found = deps.limit ? new Map([...brokersFound].map(([k, v]) => [k, { ...v, __fromBrokerList: false }])) : brokersFound
        const b = await saveBrokers(db, saved, found, source.name)
        set(id, { brokers: Math.max(stateOf(id).brokers || 0, b.mine?.size || 0, b.created + b.filled) })
        console.log(`[transition ${id}] brokers: ${b.created} new, ${b.filled} filled, ${b.assigned} people given theirs`)
      }
      // The agency's CV header (not its template): cut out and kept for "Add CV template".
      set(id, { step: 'Cutting out the CV header' })
      await takeCvHeader(db, id, source)
    } finally {
      saveLedger(true)
      if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
      for (const [pid, of] of waitingFiles) if (of === id) waitingFiles.delete(pid)
    }
    set(id, { status: 'done', step: '' })
  } finally {
    stopUrgent()
    clearInterval(tableTimer)   // (it went on reading the tab after the move, every 3 s)
    page.off('response', onResponse)
    windows.delete(id)
    await letGo()
  }
}

/**
 * The CVs this system's people came with: the header they all share is cut
 * out and kept (Add CV template offers it). A person then picks the colours.
 */
async function takeCvHeader(db, id, source) {
  try {
    const rows = await db('files').join('profile_fields', 'files.profile_field_id', 'profile_fields.id')
      .join('profiles', 'profiles.id', 'profile_fields.profile_id')
      .where('profile_fields.name', 'CV').where('profiles.created_by', `Transition: ${source.name}`)
      .where(q => q.where('files.mimetype', 'like', 'image/%').orWhere('files.path', 'like', '%.jpg').orWhere('files.path', 'like', '%.png'))
      .orderBy('files.id', 'desc').limit(8).select('files.path')
    const { SAFE_STORAGE_DIR } = await import('./docPipeline.js')
    const files = rows.map(r => path.join(SAFE_STORAGE_DIR, path.basename(r.path)))
    if (!(await import('./plans.js')).hasFeature('cv_header')) return
    const got = await (await import('./cvHeader.js')).harvestHeaders(db, files, source.name, SAFE_STORAGE_DIR)
    if (got) { set(id, { templates: (stateOf(id).templates || 0) + 1 }); console.log(`[transition ${id}] CV header kept (#${got})`) }
  } catch (e) { console.warn(`[transition ${id}] CV header:`, e.message) }
}

// One person is saved at a time, so two copies of the same passport (EasyEnjaz
// lists some people as active and inactive) never make two profiles.
let saving = Promise.resolve()
function saveProfile(db, id, source, person) {
  const next = saving.then(() => saveOne(db, id, source, person))
  saving = next.catch(() => {})
  return next
}

/** The same passport however it was typed: no spaces, dashes or dots. */
const SAME_PASSPORT = "UPPER(REPLACE(REPLACE(REPLACE(passport_number, ' ', ''), '-', ''), '.', '')) = ?"
export const passportKey = (p) => String(p || '').toUpperCase().replace(/[\s.-]/g, '')

async function saveOne(db, id, source, person) {
  const now = new Date().toISOString()
  const cols = await db('profiles').columnInfo()
  const row = Object.fromEntries(Object.entries(person).filter(([k, v]) => cols[k] && v !== ''))
  if (cols.living_town) withLivingTown(row)   // empty living town: her place of birth
  const had = await db('profiles').whereRaw(SAME_PASSPORT, [passportKey(person.passport_number)]).orderBy('id').first()
  if (!had) {
    const [newId] = await db('profiles').insert({ ...row, created_by: `Transition: ${source.name}`, created_at: now, updated_at: now })
    set(id, { created: stateOf(id).created + 1 })
    return newId
  }
  // What was typed here stays.
  const empty = Object.fromEntries(Object.entries(row).filter(([k]) => had[k] == null || had[k] === ''))
  if (Object.keys(empty).length) {
    await db('profiles').where('id', had.id).update({ ...empty, updated_at: now })
    set(id, { updated: stateOf(id).updated + 1 })
  }
  return had.id
}

/** A template the site keeps as HTML. */
function templatesIn(json, out = [], depth = 0) {
  if (!json || typeof json !== 'object' || depth > 5) return out
  for (const v of Array.isArray(json) ? json : Object.values(json)) {
    if (typeof v === 'string' && v.length > 300 && /<(table|div)\b/i.test(v) && !Array.isArray(json)) out.push({ name: json.name || json.title || 'Template', html: v })
    else templatesIn(v, out, depth + 1)
  }
  return out
}

async function copyTemplates(db, id, source, page, { htmlTemplates, cvPages, cvFiles, tmp, passports, check }) {
  const { ingestTemplate } = await import('./cvTemplateIngest.js')
  const jobs = cvFiles.map((f, i) => ({ file: f, name: `${source.name} CV ${i + 1}.pdf`, mime: 'application/pdf' }))
  // A CV page counts only when it really shows a person's CV.
  for (const [i, url] of cvPages.entries()) {
    check()
    await openPage(page, url)
    const text = await page.evaluate(() => document.body?.innerText || '').catch(() => '')
    if (!passports.some(p => text.toUpperCase().includes(p))) continue
    const file = path.join(tmp, `cv-page-${i}.png`)
    await page.screenshot({ path: file, fullPage: true })
    jobs.push({ file, name: `${source.name} CV page ${i + 1}.png`, mime: 'image/png' })
  }
  for (const [i, t] of htmlTemplates.slice(0, MAX_TEMPLATES).entries()) {
    check()
    await page.setContent(t.html, { waitUntil: 'load', timeout: 30000 }).catch(() => {})
    const file = path.join(tmp, `template-${i}.png`)
    await page.screenshot({ path: file, fullPage: true })
    jobs.push({ file, name: `${t.name}.png`, mime: 'image/png' })
  }
  for (const j of jobs.slice(0, MAX_TEMPLATES)) {
    check()
    try {
      const meta = await ingestTemplate(j.file, j.name, j.mime)
      if (await db('cv_templates').where('name', meta.name).first()) continue
      const now = new Date().toISOString()
      await db('cv_templates').insert({
        name: meta.name, agency_name: meta.agency_name, agency_name_ar: meta.agency_name_ar, salary: meta.salary || null,
        currency: meta.currency, country: meta.country, contract_years: meta.contract_years, html_content: meta.html_content,
        css_content: meta.css_content, placeholders: meta.placeholders, source_file: `Transition: ${j.name}`, is_active: true, include_passport: true, passport_h1: 'Passport', passport_include_header: true, created_at: now, updated_at: now,
      })
      set(id, { templates: stateOf(id).templates + 1 })
    } catch (e) {
      console.warn(`[transition ${id}] template ${j.name}:`, e.message)
      set(id, { skipped: stateOf(id).skipped + 1 })
    }
  }
}
