/**
 * lmisStatus.js — each girl's LMIS status by itself (the owner, 2026-12-01), read like Musaned's Employment Requests:
 * LMIS's own data, through the same JSON calls its pages make, called inside the standing LMIS tab a person signed in
 * (never a code or a password typed here). Read only.
 *
 *   1. Learn (no list call known yet): in that tab, free and signed in, LMIS's own list page of the agency's workers is
 *      opened (Placed Labors) and the JSON answers its page asks for are recorded — addresses, the names of their
 *      fields, how many rows; every value masked — in data/lmis-calls.json. The call whose rows hold a passport or a
 *      Labour ID (EF + 8 digits) and a status is the list call. Its sign-in header (if the page sends one) stays in
 *      memory only.
 *   2. Read (every 5 minutes, ADAL_LMIS_STATUS_EVERY_MIN): that call again inside the tab, page by page; each row matched
 *      to a girl by passport or Labour ID; a changed status → her lmis_stage (+ when), one notice (chosenNotify.js:
 *      the 🔔 list, the 3-s toast, the phones). The count of girls at each stage: GET /api/lmis-status.
 * Never while a robot works or has the internet (runFocus); never in a tab a run or a person uses. Off: ADAL_LMIS_STATUS=0.
 */
import fs from 'fs'
import path from 'path'

export const lmisStatusOn = (env = process.env) => env.ADAL_LMIS_STATUS !== '0'
const EVERY_MS = () => (Number(process.env.ADAL_LMIS_STATUS_EVERY_MIN) || 5) * 60e3
export const LIST_PAGE = 'https://lmis.gov.et/new-agency/contract-process/placed-labors'
const DATA = () => path.resolve(process.env.ADAL_ROBOTS_DATA || path.join(process.cwd(), 'data'))
const CALLS = () => path.join(DATA(), 'lmis-calls.json')
export const LABOUR_ID = /^EF\d{8}$/i
const PASSPORT = /^[A-Z]{1,2}\d{6,9}$/i

export const state = { at: null, read: 0, matched: 0, changed: 0, why: '', stages: {} }

// ── Reading a JSON answer ──────────────────────────────────────────────────────────────────────────────────────
const flat = (o, pre = '', out = {}, depth = 0) => {
  for (const [k, v] of Object.entries(o || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && depth < 2) flat(v, `${pre}${k}.`, out, depth + 1)
    else if (v == null || typeof v !== 'object') out[`${pre}${k}`] = v
  }
  return out
}
/** One row → { passport, labourId, status } (any may be ''). Pure. */
export function rowOf(o) {
  const f = flat(o)
  let passport = '', labourId = '', status = ''
  for (const [k, v] of Object.entries(f)) {
    const s = String(v ?? '').trim()
    if (!s) continue
    if (!labourId && LABOUR_ID.test(s)) labourId = s.toUpperCase()
    else if (!passport && PASSPORT.test(s) && /passport/i.test(k)) passport = s.toUpperCase()
  }
  // The status: a field named status / stage / state — its words, not a number or an id.
  const st = Object.entries(f).filter(([k, v]) => /(status|stage|state)(\.?(name|title|en|nameEn|description))?$/i.test(k) && typeof v === 'string' && v.trim() && v.length < 80 && !/^\d+$/.test(v))
  status = (st.find(([k]) => /name|title|en|description/i.test(k)) || st[0])?.[1]?.trim() || ''
  return { passport, labourId, status }
}
/** The arrays of rows in an answer (the biggest first). Pure. */
export function listsIn(body, depth = 0) {
  if (depth > 4 || !body || typeof body !== 'object') return []
  if (Array.isArray(body)) return body.length && body.every(x => x && typeof x === 'object' && !Array.isArray(x)) ? [body] : []
  return Object.values(body).flatMap(v => listsIn(v, depth + 1)).sort((a, b) => b.length - a.length)
}
/** How good an answer is as the list call: rows with an id (passport / Labour ID) and a status. Pure. */
export function listScore(body) {
  const rows = listsIn(body)[0] || []
  return rows.map(rowOf).filter(r => (r.passport || r.labourId) && r.status).length
}
/** The shape of an answer with every value masked (what is kept on disk). Pure. */
export function shapeOf(body, depth = 0) {
  if (Array.isArray(body)) return { list: body.length, of: body.length ? shapeOf(body[0], depth + 1) : null }
  if (body && typeof body === 'object') return depth > 3 ? '{…}' : Object.fromEntries(Object.entries(body).slice(0, 40).map(([k, v]) => [k, shapeOf(v, depth + 1)]))
  return typeof body
}
const maskURL = (u) => String(u).replace(/\b(EF\d{8}|[A-Z]{1,2}\d{6,9})\b/gi, '<id>')

// ── The calls of the tab ───────────────────────────────────────────────────────────────────────────────────────
export function readCalls() { try { return JSON.parse(fs.readFileSync(CALLS(), 'utf8')) } catch { return { calls: [], list: null } } }
function writeCalls(c) { try { fs.mkdirSync(DATA(), { recursive: true }); fs.writeFileSync(CALLS() + '.new', JSON.stringify(c, null, 1)); fs.renameSync(CALLS() + '.new', CALLS()) } catch {} }
const liveHeaders = new Map()   // origin → the sign-in headers the page itself sent (memory only)
let headersTried = false

/** Listens to the tab: its JSON answers recorded (masked), the best one kept as the list call. */
export function recordTab(page, { log = () => {} } = {}) {
  if (page.__adalLmisRec) return
  page.__adalLmisRec = true
  page.on('request', (req) => {
    try {
      if (!['xhr', 'fetch'].includes(req.resourceType())) return
      const h = req.headers(), keep = {}
      for (const k of Object.keys(h)) if (/^(authorization|x-[\w-]*(token|auth|key)[\w-]*)$/i.test(k)) keep[k] = h[k]
      if (Object.keys(keep).length) liveHeaders.set(new URL(req.url()).origin, keep)
    } catch {}
  })
  page.on('response', async (r) => {
    try {
      const req = r.request()
      if (!['xhr', 'fetch'].includes(req.resourceType()) || req.method() !== 'GET' || r.status() !== 200) return
      if (!/json/i.test(r.headers()['content-type'] || '')) return
      const body = await r.json().catch(() => null)
      if (!body) return
      const c = readCalls(), url = r.url(), score = listScore(body)
      const rec = { url: maskURL(url), score, rows: (listsIn(body)[0] || []).length, shape: shapeOf(body), at: new Date().toISOString() }
      c.calls = [rec, ...(c.calls || []).filter(x => x.url !== rec.url)].slice(0, 40)
      if (score > 0 && (!c.list || score >= (c.list.score || 0)) && !/<id>/.test(rec.url)) {
        if (c.list?.url !== url) log(`LMIS list call learnt: ${new URL(url).pathname} (${score} rows with an id and a status)`)
        c.list = { url, score, at: rec.at }
      }
      writeCalls(c)
    } catch {}
  })
}

/** The list call's pages: a page / size in its address goes on page by page (20 at most). */
export function pagesOf(url) {
  const u = new URL(url)
  const pageKey = [...u.searchParams.keys()].find(k => /^(page|pageNumber|pageIndex|currentPage)$/i.test(k))
  const sizeKey = [...u.searchParams.keys()].find(k => /^(size|pageSize|limit|perPage|per_page)$/i.test(k))
  if (sizeKey) u.searchParams.set(sizeKey, '100')
  if (!pageKey) return [u.toString()]
  const first = Number(u.searchParams.get(pageKey)) || 0
  return Array.from({ length: 20 }, (_, i) => { u.searchParams.set(pageKey, String(first + i)); return u.toString() })
}

/** The rows of LMIS's list, read in the tab. → [{ passport, labourId, status }] or null (could not). */
export async function readList(page, url) {
  const out = []
  const headers = liveHeaders.get(new URL(url).origin) || {}
  for (const u of pagesOf(url)) {
    const body = await page.evaluate(async (u, h) => {
      const r = await fetch(u, { credentials: 'include', headers: h }).catch(() => null)
      if (!r || r.status !== 200) return { __status: r ? r.status : 0 }
      return r.json().catch(() => ({ __status: -1 }))
    }, u, headers).catch(() => ({ __status: -2 }))
    if (body?.__status !== undefined) return out.length ? out : null
    const rows = (listsIn(body)[0] || []).map(rowOf).filter(r => (r.passport || r.labourId) && r.status)
    out.push(...rows)
    if (rows.length < 100 || pagesOf(url).length === 1) break
  }
  return out
}

/** Her stage from these rows → what changed. db rows of profiles. Pure but for the writes. */
export async function saveStages(db, rows, { now = new Date().toISOString(), announce = null } = {}) {
  const profiles = await db('profiles').select('id', 'full_name', 'first_name', 'last_name', 'passport_number', 'labor_id', 'lmis_stage')
  const byPass = new Map(), byLab = new Map()
  for (const p of profiles) {
    if (p.passport_number) byPass.set(String(p.passport_number).toUpperCase().replace(/\s+/g, ''), p)
    if (p.labor_id) byLab.set(String(p.labor_id).toUpperCase().replace(/\s+/g, ''), p)
  }
  let matched = 0, changed = 0
  const stages = {}
  for (const r of rows) {
    const p = (r.labourId && byLab.get(r.labourId)) || (r.passport && byPass.get(r.passport))
    if (!p) continue
    matched++
    stages[r.status] = (stages[r.status] || 0) + 1
    if (String(p.lmis_stage || '') === r.status) continue
    await db('profiles').where('id', p.id).update({ lmis_stage: r.status, lmis_stage_at: now, updated_at: now })
    changed++
    // (Her first LMIS stage, the first look of a PC: written, no notice — only a change is told.)
    if (p.lmis_stage) {
      const tell = announce || (async (pp, st) => (await import('./chosenNotify.js')).announceChosen(db, pp, st))
      await tell(p, `LMIS: ${r.status}`).catch?.(() => {})
    }
    p.lmis_stage = r.status
  }
  return { matched, changed, stages }
}

/** One look: the tab, the calls (learnt first), the list read, the stages saved. */
export async function lmisStatusOnce(db, { log = (m) => console.log('[lmis-status] ' + m) } = {}) {
  if (!lmisStatusOn()) return { skipped: 'off' }
  const RF = await import('./runFocus.js')
  if (RF.held('the LMIS status check')) return { skipped: 'a run has the internet' }
  if (await db('automation_queue').where('status', 'running').first('id').catch(() => null)) return { skipped: 'a robot works' }
  const { openBrowserIfAny } = await import('./browser.js')
  const browser = await openBrowserIfAny()
  if (!browser) return { skipped: 'no robot browser' }
  const T = await import('./tabManager.js')
  const page = await T.borrowOpenTab(browser, 'lmis_status', await T.activeRunIds(db))
  if (!page) return (state.why = 'no free LMIS tab', { skipped: state.why })
  try {
    if (/\/(auth|login)/i.test(page.url()) || !/lmis\.gov\.et/i.test(page.url())) return (state.why = 'LMIS is not signed in (a person signs in)', { skipped: state.why })
    recordTab(page, { log })
    let c = readCalls()
    // Learn: LMIS's own list page, its answers recorded (also after a restart: the sign-in header is in memory only).
    if (!c.list || (!liveHeaders.size && !headersTried)) {
      headersTried = true   // (a list call that needs no header: its page is opened once a start, not every round)
      await page.goto(LIST_PAGE, { waitUntil: 'networkidle2', timeout: 60000 }).catch(() => {})
      await new Promise(r => setTimeout(r, 3000))
      c = readCalls()
      if (!c.list) return (state.why = `no list call seen yet (${(c.calls || []).length} answer(s) recorded in data/lmis-calls.json)`, { learnt: false, calls: (c.calls || []).length })
    }
    const rows = await readList(page, c.list.url)
    if (!rows) return (state.why = 'LMIS did not answer its list call', { read: 0 })
    const r = await saveStages(db, rows)
    Object.assign(state, { at: new Date().toISOString(), read: rows.length, matched: r.matched, changed: r.changed, why: '', stages: r.stages })
    if (r.changed) log(`${rows.length} rows read, ${r.matched} of our girls, ${r.changed} changed`)
    return { read: rows.length, ...r }
  } finally { await T.doneWithTab(page).catch(() => {}) }
}

let timer = null
export function startLmisStatus(db) {
  if (!lmisStatusOn() || timer) return
  const go = async () => { if (await import('./nightChecks.js').then(N => N.nightBlocks(db)).catch(() => false)) { state.why = 'Night only: LMIS is read at night (Settings → Robots at night)'; return } return lmisStatusOnce(db).catch(e => { state.why = e.message }) }
  setTimeout(go, 90000).unref?.()
  timer = setInterval(go, EVERY_MS()); timer.unref?.()
  console.log(`[lmis-status] each girl's LMIS status read from LMIS's own list every ${EVERY_MS() / 60000} min (off: ADAL_LMIS_STATUS=0)`)
}
