/**
 * Adal Keep — admin panel (only for Adal, on Adal's own PC).
 *
 *   node server.mjs          then open http://localhost:4100
 *                            (one agency's own Adal Keep opens on :4101)
 *
 * Needs adal-admin/.env (never shared, never committed):
 *   SUPABASE_URL=https://xxxx.supabase.co
 *   SUPABASE_SERVICE_KEY=...        (Supabase → Project Settings → API → service_role)
 *   ADAL_LICENSE_KEY=...            (the same as in adal-keep-backend/.env: shows unlock codes)
 *
 * The service key can read and change everything, so this panel only listens
 * on this PC (127.0.0.1) and asks for a password (chosen the first time it
 * opens; kept as ADMIN_PASSWORD_HASH).
 */
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import os from 'node:os'
import zlib from 'node:zlib'
import net from 'node:net'
import dns from 'node:dns'
net.setDefaultAutoSelectFamilyAttemptTimeout?.(2500)   // slow lines: 250 ms is too short to connect
// Names always resolve: IPv4 first, and the same fallback as Adal Keep (public DNS when the router's fails).
try { dns.setDefaultResultOrder('ipv4first') } catch {}
try { await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'adal-keep-backend', 'src', 'utils', 'netFix.js')).href) } catch {}

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.ADMIN_PORT || 4100)

// --------------------------------------------------------------- settings --
for (const line of (fs.existsSync(path.join(HERE, '.env')) ? fs.readFileSync(path.join(HERE, '.env'), 'utf8') : '').split('\n')) {
  const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
}
const URL_ = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '')
const KEY = process.env.SUPABASE_SERVICE_KEY || ''
if (!URL_ || !KEY) {
  console.error('adal-admin/.env needs SUPABASE_URL and SUPABASE_SERVICE_KEY (see the top of server.mjs).')
  process.exit(1)
}

// ----------------------------------------------------------- unlock codes --
// The same Google Authenticator codes the customers' PCs accept
// (adal-keep-backend/src/services/subscription.js).
function pcSecret(pc) {
  return crypto.createHmac('sha256', process.env.ADAL_LICENSE_KEY || '').update('adal-keep-totp:' + pc).digest().subarray(0, 20)
}
function totp(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step))
  const h = crypto.createHmac('sha1', secret).update(msg).digest()
  const o = h[19] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0')
}
// The PC number's last digit is a Luhn check digit (subscription.js): a
// mistyped number is caught before it is saved.
function luhnOk(pc) {
  const digits = pc.slice(0, 5)
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9 }
    sum += d
  }
  return String((10 - (sum % 10)) % 10) === pc[5]
}
const codeFor = (pc) => process.env.ADAL_LICENSE_KEY && /^\d{6}$/.test(pc || '') ? totp(pcSecret(pc), Math.floor(Date.now() / 30000)) : null

// -------------------------------------------------------------- supabase --
async function sb(method, p, body, headers = {}) {
  const res = await fetch(`${URL_}${p}`, {
    method,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, ...(body !== undefined && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
  })
  const text = await res.text()
  let data = null; try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) throw new Error(data?.message || data?.msg || data?.error || String(text).slice(0, 200) || res.status)
  return data
}
const rest = (method, p, body, headers) => sb(method, `/rest/v1/${p}`, body, headers)
/** The agencies that get a new version first (staged releases). */
async function earlyList() {
  try { return (await sb('GET', '/storage/v1/object/adal-updates/release/early.json'))?.agencies || [] } catch { return [] }
}

// Adal's own chat identity ("Adal Keep"), made once; it is in every agency's inbox.
let ADMIN_ID = null
async function ensureAdmin() {
  const found = await rest('GET', 'agencies?is_admin=eq.true&select=id&limit=1')
  if (found?.[0]) ADMIN_ID = found[0].id
  else {
    const user = await sb('POST', '/auth/v1/admin/users', {
      email: `admin-${crypto.randomBytes(4).toString('hex')}@adalkeep.app`,
      password: crypto.randomBytes(24).toString('base64url'), email_confirm: true,
    })
    ADMIN_ID = user.id || user.user?.id
    await rest('POST', 'agencies', { id: ADMIN_ID, name: 'Adal Keep', is_admin: true }, { Prefer: 'return=minimal' })
  }
  // Inboxes made before Adal's identity existed get Adal as a member too.
  const inboxes = await rest('GET', 'conversations?kind=eq.admin&select=id')
  if (inboxes?.length) {
    await rest('POST', 'members?on_conflict=conversation_id,agency_id', inboxes.map(c => ({ conversation_id: c.id, agency_id: ADMIN_ID })),
      { Prefer: 'resolution=ignore-duplicates,return=minimal' })
  }
}

// ---------------------------------------------------------------- agents --
// Adal's own book of foreign agents, beside what each agency's PC reports.
const BOOK = path.join(HERE, 'agents.json')
const readBook = () => { try { return JSON.parse(fs.readFileSync(BOOK, 'utf8')) } catch { return [] } }
const writeBook = (list) => fs.writeFileSync(BOOK, JSON.stringify(list, null, 2))
const digits = (n) => String(n || '').replace(/\D/g, '')
// A PC's summary comes within a minute or so: what it just answered counts until then.
const justNow = new Map()
const remember = (agency, a) => { if (a && !a.queued) justNow.set(agency, { agents: a.agents, limit: a.limit, at: Date.now() }); return a }
async function templateOf({ agency, id }) {
  const [row] = await rest('GET', `keep_meta?agency_id=eq.${encodeURIComponent(agency)}&key=eq.${encodeURIComponent(`/cv/templates/${Number(id)}`)}&select=data`)
  if (!row?.data) throw new Error('That CV template is not online yet: its agency PC must be on for a minute.')
  return row.data
}

// What Adal typed in the CEOs list: it counts over what the PC reports, also while that PC is off.
const CEOS = path.join(HERE, 'ceos.json')
const readCeos = () => { try { return JSON.parse(fs.readFileSync(CEOS, 'utf8')) } catch { return {} } }

// --------------------------------------------------------------- agencies --
// One agency per PC: each install of Adal Keep made its own chat account, so
// a PC can have several — the newest (last seen) is the agency; the others
// are its old accounts (banned / deleted together with it). Branch and
// companion PCs ("· branch PC 123456") belong to their main PC: not listed.
const BRANCH_RE = /\s·\s*branch PC \d{6}$/
async function mainAgencies() {
  const rows = await rest('GET', 'agencies?is_admin=eq.false&select=id,name,pc_number,banned,created_at,last_seen&order=last_seen.desc.nullslast')
  const by = new Map()
  for (const a of rows) {
    if (BRANCH_RE.test(a.name || '')) continue
    const k = /^\d{6}$/.test(a.pc_number || '') ? a.pc_number : a.id
    const g = by.get(k)
    if (!g) by.set(k, { ...a, ids: [a.id], first_seen: a.created_at })
    else { g.ids.push(a.id); if (a.created_at < g.first_seen) g.first_seen = a.created_at; g.banned = g.banned || a.banned }
  }
  return [...by.values()].sort((x, y) => String(x.name).localeCompare(String(y.name)))
}
const branchesOf = (rows, main) => rows.filter(a => BRANCH_RE.test(a.name || '') && a.name.startsWith(`${main.name} ·`))
const pcSeenAt = async (ids) => {
  const meta = await rest('GET', `keep_meta?key=eq./_pc&agency_id=in.(${ids.join(',')})&select=agency_id,data`).catch(() => [])
  return meta.map(m => m.data?.at).filter(Boolean).sort().pop() || null
}
const onlineAt = (at) => !!at && Date.now() - new Date(at).getTime() < 60000

// ----------------------------------------------------------- CV templates --
// Adal's own collection of every agency's CV templates (cv-templates.json and
// their header pictures in cv-collection/): taken from each agency's online
// copy, the header from its PC while it is on. A template dragged onto an
// agency goes to its PC now, or as soon as that PC is on (kept in "waiting").
const CVT_FILE = path.join(HERE, 'cv-templates.json')
const CVT_DIR = path.join(HERE, 'cv-collection')
const readCvt = () => { try { return JSON.parse(fs.readFileSync(CVT_FILE, 'utf8')) } catch { return { items: [], waiting: [] } } }
const writeCvt = (c) => fs.writeFileSync(CVT_FILE, JSON.stringify(c))
const pcOnlineOf = (meta, id) => { const at = meta.find(m => m.agency_id === id && m.key === '/_pc')?.data?.at; return !!at && Date.now() - new Date(at).getTime() < 60000 }
// A picture from an agency's PC (its answer comes back as base64).
async function agencyFile(agency, p, ms = 25000) {
  const [row] = await rest('POST', 'keep_calls?select=id', { agency_id: agency, device_id: ADMIN_ID, method: 'GET', path: p, body: null }, { Prefer: 'return=representation' })
  for (const end = Date.now() + ms; Date.now() < end;) {
    await new Promise(r => setTimeout(r, 500))
    const [a] = await rest('GET', `keep_calls?id=eq.${row.id}&select=status,answer_code,answer_type,answer_bin`)
    if (a?.status === 'done') return a.answer_code === 200 && a.answer_bin ? { type: a.answer_type || 'image/png', buf: Buffer.from(a.answer_bin, 'base64') } : null
    if (a?.status === 'late') break
  }
  return null
}
const extOf = (type) => (/jpe?g/.test(type) ? 'jpg' : /webp/.test(type) ? 'webp' : 'png')
let cvtBusy = false
/** New and changed templates from every agency's online copy; headers fetched from PCs that are on. */
async function collectCvt() {
  if (cvtBusy) return fixLater(readCvt())
  cvtBusy = true
  try {
    const c = fixLater(readCvt())
    c.waiting ||= []
    const [agencies, rows, meta] = await Promise.all([
      rest('GET', 'agencies?is_admin=eq.false&select=id,name'),
      rest('GET', 'keep_meta?key=like./cv/templates/*&select=agency_id,key,data,updated_at').catch(() => []),
      rest('GET', 'keep_meta?key=eq./_pc&select=agency_id,key,data').catch(() => []),
    ])
    const names = Object.fromEntries(agencies.map(a => [a.id, a.name]))
    for (const row of rows) {
      if (!/^\/cv\/templates\/\d+$/.test(row.key) || !row.data?.html_content || !names[row.agency_id]) continue
      const key = `${row.agency_id}:${row.key.split('/').pop()}`
      const had = c.items.find(i => i.key === key)
      if (had && had.updated === row.updated_at) continue
      const { id, created_at, ...template } = row.data
      const item = had || { key, added: new Date().toISOString() }
      Object.assign(item, { name: String(template.name || 'CV').toUpperCase(), from: row.agency_id, fromName: names[row.agency_id], template, updated: row.updated_at })
      if (!template.header_path) item.header = null
      else if (!(had?.header && had.headerOf === template.header_path)) item.header = undefined   // to fetch from its PC
      if (!had) c.items.push(item)
    }
    fs.mkdirSync(CVT_DIR, { recursive: true })
    for (const item of c.items.filter(i => i.header === undefined && pcOnlineOf(meta, i.from))) {
      const pic = await agencyFile(item.from, `/cv/templates/${item.key.split(':')[1]}/header-image`).catch(() => null)
      if (!pic) continue
      const file = `${item.key.replace(/[^\w-]/g, '_')}.${extOf(pic.type)}`
      fs.writeFileSync(path.join(CVT_DIR, file), pic.buf)
      item.header = file
      item.headerOf = item.template.header_path
    }
    // JSON drops "undefined": a header still to fetch is kept as "later".
    for (const item of c.items) if (item.header === undefined) item.header = 'later'
    writeCvt(c)
    for (const item of c.items) if (item.header === 'later') item.header = undefined
    return c
  } finally { cvtBusy = false }
}
const fixLater = (c) => { for (const i of c.items) if (i.header === 'later') i.header = undefined; return c }
/** A template from the collection to an agency's PC (with its header picture). */
async function giveCvt(item, agency) {
  const header = item.header ? { data: fs.readFileSync(path.join(CVT_DIR, path.basename(item.header))).toString('base64'), ext: path.extname(item.header).slice(1) } : null
  return agencyCall(agency, 'POST', '/_adal/agents/template', { template: { ...item.template, name: item.name, header } }, 40000)
}
// Waiting deliveries go once the agency's PC is on.
setInterval(async () => {
  const c = fixLater(readCvt())
  if (!c.waiting?.length || !ADMIN_ID) return
  const meta = await rest('GET', 'keep_meta?key=eq./_pc&select=agency_id,key,data').catch(() => [])
  let changed = false
  for (const w of [...c.waiting]) {
    if (!pcOnlineOf(meta, w.agency)) continue
    const item = c.items.find(i => i.key === w.key)
    try { if (item) await giveCvt(item, w.agency); c.waiting = c.waiting.filter(x => x !== w); changed = true } catch {}
  }
  if (changed) writeCvt(c)
}, 60000).unref?.()

// ------------------------------------------------- joins: in at once, no Yes --
// A phone or an Adal Companion that typed a right PC number (Supabase
// keep_request_join checks the number) is let in here within a second — nobody
// at the agency's PC has to press "Yes, it's me", and it works while that PC is
// off or cannot reach the cloud. (Asked on 2026-11-17: "never ever make it ask me".)
let joining = false
async function approveJoins() {
  if (joining) return
  joining = true
  try {
    const since = new Date(Date.now() - 30 * 60000).toISOString()
    const open = await rest('GET', `keep_join_requests?status=eq.pending&created_at=gt.${since}&select=id,user_id,agency_id,name&limit=50`)
    for (const q of open || []) {
      await rest('POST', 'keep_devices?on_conflict=user_id', { user_id: q.user_id, agency_id: q.agency_id, name: q.name || 'Device', revoked: false },
        { Prefer: 'resolution=merge-duplicates,return=minimal' })
      await rest('PATCH', `keep_join_requests?id=eq.${q.id}&status=eq.pending`, { status: 'approved', decided_at: new Date().toISOString() }, { Prefer: 'return=minimal' })
      console.log(`[join] ${String(q.name || 'a device').slice(0, 60)} let in (no Yes needed)`)
    }
  } catch (e) { console.warn('[join]', e.message) } finally { joining = false }
}
setInterval(approveJoins, 1000).unref?.()

// A PC number stays on the PC's current online account. A PC that got a new
// account could not move its number (keep_publish_pc leaves another account's
// row alone), so phones and Companions typing it joined an old, empty copy.
// The PC's heartbeat (keep_meta '/_pc') carries its number; the newest wins.
async function keepNumbersOnTheirPC() {
  try {
    const since = new Date(Date.now() - 10 * 60000).toISOString()
    const beats = await rest('GET', `keep_meta?key=eq./_pc&updated_at=gt.${since}&select=agency_id,data,updated_at&order=updated_at.desc`)
    const seen = new Set()
    for (const b of beats || []) {
      const pc = String(b.data?.pc || '')
      if (!/^\d{5,6}$/.test(pc) || seen.has(pc)) continue
      seen.add(pc)
      const [row] = await rest('GET', `keep_pairing?pc_number=eq.${pc}&select=agency_id`)
      if (row?.agency_id === b.agency_id) continue
      // Two PCs alive with the same number (a clash): leave it as it is.
      if (row && beats.some(x => x.agency_id === row.agency_id)) continue
      if (row) {
        await rest('PATCH', `keep_pairing?pc_number=eq.${pc}`, { agency_id: b.agency_id, updated_at: new Date().toISOString() }, { Prefer: 'return=minimal' })
        // Devices that joined the old account follow the number.
        await rest('PATCH', `keep_devices?agency_id=eq.${row.agency_id}`, { agency_id: b.agency_id }, { Prefer: 'return=minimal' })
      } else {
        await rest('POST', 'keep_pairing', { pc_number: pc, agency_id: b.agency_id, open: false, updated_at: new Date().toISOString() }, { Prefer: 'return=minimal' })
      }
      console.log(`[join] a PC number now points to that PC's current online account`)
    }
  } catch (e) { console.warn('[join] numbers:', e.message) }
}
setInterval(keepNumbersOnTheirPC, 60000).unref?.()
setTimeout(keepNumbersOnTheirPC, 5000).unref?.()

// ----------------------------------------------------------------- plans --
// Each agency's licence (adal-keep-backend/src/services/plans.js): its plan,
// paid / trial dates and features, signed with Adal's update key so only this
// panel can make one; the agency's PC reads it within 30 minutes.
const plans = await import('../adal-keep-backend/src/services/plans.js')
const agencyConfig = await import('../adal-keep-backend/src/services/agencyConfig.js')
const billing = await import('../adal-keep-backend/src/services/billing.js')
const biz = await import('../adal-keep-backend/src/services/bizStats.js')
const { signManifest } = await import('../adal-keep-backend/src/services/updateChannel.js')
const SIGNING = path.join(os.homedir(), '.adal-keep', 'update-signing.pem')
const DAY_MS = 86400000
/** latest.json (and the release's own copy) signed again with Adal's update key. */
async function publishLatest(manifest) {
  const body = Buffer.from(JSON.stringify({ manifest, signature: signManifest(manifest, fs.readFileSync(SIGNING, 'utf8')) }))
  for (const f of [`release/${manifest.sha}.json`, 'release/latest.json']) await sb('POST', `/storage/v1/object/adal-updates/${f}`, body, { 'Content-Type': 'application/json', 'x-upsert': 'true', 'Cache-Control': 'no-cache' })
}
async function licenseOf(pc) {
  try { return await licenseToChange(pc) } catch { return null }
}
/**
 * A licence about to be changed: what is on the server now, or null when there is none.
 * Not readable now (no internet) or not signed by Adal → an error: a licence is never
 * written over an unread one (its paid time, or a lock, would be lost).
 */
async function licenseToChange(pc) {
  let file
  try { file = await sb('GET', `/storage/v1/object/adal-updates/licenses/${pc}.json?t=${Date.now()}`) } catch (e) {
    if (/not.?found/i.test(e.message)) return null
    throw new Error(`The licence of PC ${pc} could not be read now (${e.message}): nothing was changed. Try again.`)
  }
  const ok = plans.verifyLicense(file, pc)
  if (ok) return ok
  // (Signed with this panel's own key: the demo and the tests.)
  const own = file?.license && plans.signedPart(file.license)
  if (own && own.pc === pc && fs.existsSync(SIGNING) && crypto.verify(null, Buffer.from(plans.canonical(own)), crypto.createPublicKey(fs.readFileSync(SIGNING, 'utf8')), Buffer.from(String(file.signature || ''), 'base64'))) return own
  throw new Error(`The licence of PC ${pc} on the server is not signed by Adal: nothing was changed.`)
}
async function saveLicense(pc, l) {
  if (!fs.existsSync(SIGNING)) throw new Error('The signing key (~/.adal-keep/update-signing.pem) is not on this PC: licences can only be made on Adal\'s PC.')
  const license = plans.signedPart({ ...l, pc, at: new Date().toISOString() })
  const signature = signManifest(license, fs.readFileSync(SIGNING, 'utf8'))
  await sb('POST', `/storage/v1/object/adal-updates/licenses/${pc}.json`, Buffer.from(JSON.stringify({ license, signature })), { 'Content-Type': 'application/json', 'x-upsert': 'true', 'Cache-Control': 'no-cache' })
  await nudgePc(pc).catch(e => console.warn('[plans] nudge:', e.message))
  return license
}
/**
 * The PC reads its new licence within seconds: a Realtime message on its live
 * channel (instant while it is on), and an Adal command in keep_calls (its relay
 * reads them every few seconds; kept online up to 30 days while the PC is off,
 * then run the moment it is on). Neither carries the licence: the PC fetches
 * the signed file itself, so only what this panel signed counts.
 */
async function nudgePc(pc) {
  const a = (await mainAgencies()).find(x => x.pc_number === pc)
  if (!a) return
  if (!ADMIN_ID) await ensureAdmin()
  // One waiting nudge is enough: older ones still waiting are replaced.
  await rest('DELETE', `keep_calls?agency_id=in.(${a.ids.join(',')})&device_id=eq.${ADMIN_ID}&path=eq./_adal/license&status=eq.new`, undefined, { Prefer: 'return=minimal' }).catch(() => {})
  await rest('POST', 'keep_calls', { agency_id: a.id, device_id: ADMIN_ID, method: 'POST', path: '/_adal/license', body: {} }, { Prefer: 'return=minimal' })
  const sec = await rest('GET', `keep_secrets?agency_id=in.(${a.ids.join(',')})&select=agency_id,live`).catch(() => [])
  const topics = [...new Set((sec || []).map(x => x.live).filter(Boolean))].map(l => `keep-${l}`)
  if (topics.length) await sb('POST', '/realtime/v1/api/broadcast', { messages: topics.map(topic => ({ topic, event: 'm', payload: { t: 'adal', at: Date.now() } })) }).catch(e => console.warn('[plans] realtime:', e.message))
}
const inboxOf = async (agencyId) => (await rest('GET', `conversations?kind=eq.admin&key=eq.admin:${agencyId}&select=id`))?.[0]?.id || null
async function tell(agencyId, body) {
  const conv = await inboxOf(agencyId)
  if (conv) await rest('POST', 'messages', { conversation_id: conv, sender_id: ADMIN_ID, body }, { Prefer: 'return=minimal' }).catch(() => {})
}


// ---------------------------------------------------------------- billing --
// A payment Adal marks received (telebirr / bank reference, amount, date): it
// extends the agency's signed licence (the same paid_until the Authenticator
// code moves; every PC of the agency reads it) and is kept in Adal's ledger
// (billing-ledger.json, only on this PC — other agencies never see it) with a
// signed copy for the agency's own PCs. Nothing is charged here; no card data.
const LEDGER = path.join(HERE, 'billing-ledger.json')
const readLedger = () => { try { return JSON.parse(fs.readFileSync(LEDGER, 'utf8')) } catch { return [] } }
const writeLedger = (l) => fs.writeFileSync(LEDGER, JSON.stringify(l, null, 1))
const signedFile = (data) => {
  if (!fs.existsSync(SIGNING)) throw new Error('The signing key (~/.adal-keep/update-signing.pem) is not on this PC: payments can only be recorded on Adal\'s PC.')
  return { data, signature: signManifest(data, fs.readFileSync(SIGNING, 'utf8')) }
}
const putJson = (p, obj) => sb('POST', `/storage/v1/object/adal-updates/${p}`, Buffer.from(JSON.stringify(obj)), { 'Content-Type': 'application/json', 'x-upsert': 'true', 'Cache-Control': 'no-cache' })
async function instructionsNow() {
  try { return billing.normalizeInstructions(billing.verified(await sb('GET', `/storage/v1/object/adal-updates/billing/instructions.json?t=${Date.now()}`))) } catch { return billing.normalizeInstructions({}) }
}
const sellable = async () => (await mainAgencies()).filter(a => /^\d{6}$/.test(a.pc_number || '') && !BRANCH_RE.test(a.name || ''))

// ------------------------------------------------------------------- api --
const api = {
  // One agency's page: everything it has, what waits for its PC, its chat and receipts.
  'GET /api/agency': async (q) => {
    const all = await mainAgencies()
    const a = all.find(x => x.pc_number === q.pc || x.id === q.id)
    if (!a) throw new Error('No such agency')
    const ids = a.ids.join(',')
    // Commands left on an old account of this PC (it never reads them again): moved to the one it uses.
    if (a.ids.length > 1) await rest('PATCH', `keep_calls?agency_id=in.(${a.ids.slice(1).join(',')})&device_id=eq.${ADMIN_ID}&status=eq.new`, { agency_id: a.id }, { Prefer: 'return=minimal' }).catch(() => {})
    const [meta, waiting, receipts, inbox, phones] = await Promise.all([
      rest('GET', `keep_meta?agency_id=eq.${a.id}&key=in.(/_summary,/_pc,/_backup,/_diag)&select=key,data,updated_at`).catch(() => []),
      rest('GET', `keep_calls?agency_id=in.(${ids})&device_id=eq.${ADMIN_ID}&status=eq.new&select=id,method,path,created_at&order=id.asc`).catch(() => []),
      rest('GET', `unlock_requests?agency_id=in.(${ids})&select=id,status,note,created_at,image_path&order=id.desc&limit=10`).catch(() => []),
      rest('GET', `conversations?kind=eq.admin&key=in.(${a.ids.map(i => `"admin:${i}"`).join(',')})&select=id,key,last_message_at&order=last_message_at.desc.nullslast`).catch(() => []),
      rest('GET', `keep_devices?agency_id=eq.${a.id}&select=name,revoked,created_at`).catch(() => []),
    ])
    const of = (k) => meta.find(m => m.key === k)?.data || null
    const pcAt = of('/_pc')?.at || null
    const lic = a.pc_number ? await licenseOf(a.pc_number) : null
    const WHAT = { '/_adal/agents/give': 'Give an agent', '/_adal/agents/take': 'Take an agent back', '/_adal/agents/limit': 'Agents allowed', '/_adal/agents/template': 'Give a CV template', '/_adal/company': 'CEO details', '/_adal/backup/run': 'Back up now', '/_adal/backup/restore': 'Restore a backup' }
    return {
      ...a, pcOnline: onlineAt(pcAt), pcSeen: pcAt, code: codeFor(a.pc_number),
      // What the PC says it uses now (its heartbeat): the licence's time, suspended or not.
      pcLicAt: of('/_pc')?.lic_at || null, pcSuspended: of('/_pc')?.suspended ?? null,
      summary: of('/_summary'), backup: of('/_backup'), license: lic,
      plan: lic?.plan || 'premium',
      waiting: waiting.map(w => ({ ...w, what: WHAT[w.path] || `${w.method} ${w.path}` })),
      receipts, inbox: inbox[0]?.id || null,
      phones: phones.filter(p => !p.revoked).map(p => ({ name: p.name, since: p.created_at })),
      accounts: a.ids.length,
      early: (await earlyList()).includes(a.id),
    }
  },
  // "Updates first": this agency gets a new version as soon as it is published,
  // every other PC some hours later (adal-keep-backend scripts/publish-update.mjs).
  'POST /api/early': async (q, b) => {
    const a = (await mainAgencies()).find(x => x.id === b.id)
    if (!a) throw new Error('No such agency')
    const list = new Set(await earlyList())
    for (const id of a.ids) b.on ? list.add(id) : list.delete(id)
    await sb('POST', '/storage/v1/object/adal-updates/release/early.json', Buffer.from(JSON.stringify({ agencies: [...list], at: new Date().toISOString() })), { 'Content-Type': 'application/json', 'x-upsert': 'true', 'Cache-Control': 'no-cache' })
    return { ok: true, early: !!b.on }
  },
  // Updates (adal-keep-backend docs/updates-v2.md): the staged rollout of the release published now,
  // and the PCs that went back from an update by themselves.
  'GET /api/updates': async () => {
    const R = await import('../adal-keep-backend/src/services/rollout.js')
    const cur = await sb('GET', `/storage/v1/object/adal-updates/release/latest.json?t=${Date.now()}`).catch(() => null)
    const m = cur?.manifest || null
    const [agencies, diag, assign] = await Promise.all([
      mainAgencies(),
      rest('GET', 'keep_meta?key=eq./_diag&select=agency_id,data,updated_at').catch(() => []),
      sb('GET', `/storage/v1/object/adal-updates/release/assign.json?t=${Date.now()}`).catch(() => null),
    ])
    const nameOf = (id) => agencies.find(a => a.id === id || (a.ids || []).includes(id))?.name || id
    const undone = []
    for (const d of diag) for (const r of d.data?.autoUndo || []) undone.push({ ...r, agency: d.agency_id, agencyName: nameOf(d.agency_id) })
    const rules = assign?.manifest?.rules || []
    for (const u of undone) u.decided = rules.filter(r => String(u.sha).startsWith(String(r.sha).slice(0, 7)) && (!r.pc || r.pc === u.pc) && (!r.agency || r.agency === u.agency) && r.at > u.at).sort((x, y) => (x.at < y.at ? 1 : -1))[0]?.action || null
    return {
      release: m && { sha: m.sha, short: m.short, message: m.message, published_at: m.published_at, stage: R.stageOf(m), rollout: m.rollout || null, everyone_at: m.everyone_at,
        size: m.size, patch: m.app_delta?.patch?.size ?? null, x86: (m.programs_x86 || []).length },
      undone: undone.sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, 50),
    }
  },
  // Advance (the next stage now), stop, resume, or everyone now: latest.json signed again (the same release).
  'POST /api/updates/rollout': async (q, b) => {
    if (!fs.existsSync(SIGNING)) throw new Error('The signing key is not on this PC: the rollout can only be changed on Adal\'s PC.')
    const R = await import('../adal-keep-backend/src/services/rollout.js')
    const cur = await sb('GET', `/storage/v1/object/adal-updates/release/latest.json?t=${Date.now()}`)
    if (!cur?.manifest?.sha) throw new Error('Nothing published')
    const manifest = R.changeRollout(cur.manifest, String(b.action))
    await publishLatest(manifest)
    return { ok: true, stage: R.stageOf(manifest) }
  },
  // After a PC went back by itself: retry (that PC / agency tries the release again), keep (stays on the
  // version before), everyone (the release goes to every PC, the ones that went back too).
  'POST /api/updates/assign': async (q, b) => {
    if (!fs.existsSync(SIGNING)) throw new Error('The signing key is not on this PC: only on Adal\'s PC.')
    if (!['retry', 'keep', 'everyone'].includes(b.action) || !/^[0-9a-f]{7,40}$/.test(String(b.sha || ''))) throw new Error('Say retry, keep or everyone, and which release')
    const old = await sb('GET', `/storage/v1/object/adal-updates/release/assign.json?t=${Date.now()}`).catch(() => null)
    const at = new Date().toISOString()
    const rule = { sha: String(b.sha), action: b.action, at, ...(b.action !== 'everyone' && b.pc ? { pc: String(b.pc) } : {}), ...(b.action !== 'everyone' && b.agency ? { agency: String(b.agency) } : {}) }
    const rules = [...(old?.manifest?.rules || []).filter(r => Date.now() - Date.parse(r.at) < 30 * 86400000), rule].slice(-200)
    const assign = { kind: 'assign', at, rules }
    await sb('POST', '/storage/v1/object/adal-updates/release/assign.json', Buffer.from(JSON.stringify({ manifest: assign, signature: signManifest(assign, fs.readFileSync(SIGNING, 'utf8')) })), { 'Content-Type': 'application/json', 'x-upsert': 'true', 'Cache-Control': 'no-cache' })
    // Retry / everyone: the release is signed again just now, so it is newer than the way back the PC took.
    if (b.action !== 'keep') {
      const cur = await sb('GET', `/storage/v1/object/adal-updates/release/latest.json?t=${Date.now()}`).catch(() => null)
      if (cur?.manifest?.sha?.startsWith(String(b.sha).slice(0, 7))) {
        const R = await import('../adal-keep-backend/src/services/rollout.js')
        let m = { ...cur.manifest, seq: Math.max(Date.now(), (Number(cur.manifest.seq) || 0) + 2), published_at: at }
        if (b.action === 'everyone') m = R.changeRollout(m, 'everyone')
        await publishLatest(m)
      }
    }
    return { ok: true }
  },
  // A command still waiting for its PC: not sent after all.
  'POST /api/waiting/cancel': async (q, b) => {
    await rest('DELETE', `keep_calls?id=eq.${Number(b.id)}&device_id=eq.${ADMIN_ID}&status=eq.new`)
    return { ok: true }
  },
  // Ban / delete a PC: every account it ever had.
  'POST /api/ban-pc': async (q, b) => {
    const a = (await mainAgencies()).find(x => x.pc_number === b.pc || x.id === b.id)
    if (!a) throw new Error('No such agency')
    await rest('PATCH', `agencies?id=in.(${a.ids.join(',')})`, { banned: !!b.banned }, { Prefer: 'return=minimal' })
    return { ok: true }
  },
  'POST /api/delete-pc': async (q, b) => {
    const a = (await mainAgencies()).find(x => x.pc_number === b.pc || x.id === b.id)
    if (!a) throw new Error('No such agency')
    for (const id of a.ids) await api['POST /api/delete-agency'](q, { id })
    return { ok: true, accounts: a.ids.length }
  },

  // CV templates: the collection, every agency with the templates it has, what waits for its PC.
  'GET /api/cvt': async () => {
    const c = await collectCvt()
    const [agencies, rows, meta] = await Promise.all([
      mainAgencies(),
      rest('GET', 'keep_meta?key=like./cv/templates/*&select=agency_id,key,name:data->>name').catch(() => []),
      rest('GET', 'keep_meta?key=eq./_pc&select=agency_id,key,data').catch(() => []),
    ])
    return {
      items: c.items.map(i => ({ key: i.key, name: i.name, fromName: i.fromName, header: !!i.header, headerLater: i.header === undefined, added: i.added })).sort((a, b) => a.name.localeCompare(b.name)),
      agencies: agencies.filter(a => !/\s·\s*branch PC \d{6}$/.test(a.name || '')).map(a => ({
        id: a.id, name: a.name, pcOnline: pcOnlineOf(meta, a.id),
        has: [...new Set(rows.filter(r => r.agency_id === a.id && r.name).map(r => String(r.name).toUpperCase()))].sort(),
        waiting: (c.waiting || []).filter(w => w.agency === a.id).map(w => c.items.find(i => i.key === w.key)?.name).filter(Boolean),
      })),
    }
  },
  'POST /api/cvt/give': async (q, b) => {
    const c = fixLater(readCvt())
    c.waiting ||= []
    const item = c.items.find(i => i.key === b.key)
    if (!item) throw new Error('That template is not in your collection.')
    const meta = await rest('GET', 'keep_meta?key=eq./_pc&select=agency_id,key,data').catch(() => [])
    if (!pcOnlineOf(meta, b.agency)) {
      c.waiting = [...c.waiting.filter(w => !(w.key === b.key && w.agency === b.agency)), { key: b.key, agency: b.agency, at: new Date().toISOString() }]
      writeCvt(c)
      return { ok: true, waiting: true }
    }
    await giveCvt(item, b.agency)
    return { ok: true }
  },
  'POST /api/cvt/unwait': async (q, b) => {
    const c = fixLater(readCvt())
    c.waiting = (c.waiting || []).filter(w => !(w.agency === b.agency && c.items.find(i => i.key === w.key)?.name === b.name))
    writeCvt(c); return { ok: true }
  },
  'POST /api/cvt/forget': async (q, b) => {
    const c = fixLater(readCvt())
    const it = c.items.find(i => i.key === b.key)
    c.items = c.items.filter(i => i.key !== b.key)
    c.waiting = (c.waiting || []).filter(w => w.key !== b.key)
    if (it?.header) fs.rmSync(path.join(CVT_DIR, path.basename(it.header)), { force: true })
    writeCvt(c); return { ok: true }
  },

  // Plans: every agency's licence, the features, and what agencies asked for.
  'GET /api/plans': async () => {
    const agencies = (await mainAgencies())
      .filter(a => /^\d{6}$/.test(a.pc_number || '') && !/\s·\s*branch PC \d{6}$/.test(a.name || ''))
    const lic = await Promise.all(agencies.map(a => licenseOf(a.pc_number)))
    const asks = await rest('GET', `messages?body=like.*We want:*&sender_id=neq.${ADMIN_ID}&select=id,conversation_id,sender_id,body,created_at&order=id.desc&limit=200`).catch(() => [])
    const name = Object.fromEntries(agencies.map(a => [a.id, a.name]))
    return {
      plans: plans.PLANS, features: plans.FEATURES,
      agencies: agencies.map((a, i) => ({ ...a, license: lic[i], states: Object.fromEntries(plans.FEATURES.map(f => [f.key, plans.featureState(f.key, lic[i] || { plan: 'premium' })])) })),
      asks: (asks || []).map(m => ({ ...m, agency: name[m.sender_id] || '?', feature: (String(m.body).match(/\[([a-z_]+)\]/) || [])[1] || null })),
    }
  },
  // One agency's licence: its plan, days added to what it paid / to its trial, features on / off / offered.
  'POST /api/plans/save': async (q, b) => {
    const pc = String(b.pc || '')
    if (!/^\d{6}$/.test(pc)) throw new Error('bad PC number')
    // (A page opened before this version: its Suspend / Allow is Lock / Unlock.)
    if (typeof b.suspend === 'boolean' && !REG) throw new Error('Lock / Unlock is not working in this Admin: nothing was changed.')
    if (typeof b.suspend === 'boolean') return REG.setLock({ pc, locked: b.suspend, note: b.suspend_note })
    const had = (await licenseToChange(pc)) || {}
    const now = Date.now()
    const l = { ...had }
    if (b.plan) { if (!plans.PLANS.some(p => p.key === b.plan)) throw new Error('unknown plan'); l.plan = b.plan }
    if (Number(b.add_paid_days)) l.paid_until = Math.max(Number(had.paid_until) || 0, now) + Number(b.add_paid_days) * DAY_MS
    if (b.paid_until === null) l.paid_until = null
    if (Number(b.add_trial_days)) l.trial_until = Math.max(Number(had.trial_until) || 0, now) + Number(b.add_trial_days) * DAY_MS
    if (b.features && typeof b.features === 'object') {
      l.features = { ...(had.features || {}) }
      for (const [k, v] of Object.entries(b.features)) { if (v === 'plan') delete l.features[k]; else if (['on', 'off'].includes(v)) l.features[k] = v }
    }
    if (b.offer) l.offers = [...(had.offers || []).filter(o => o.feature !== b.offer), { id: `${b.offer}-${now}`, feature: b.offer, at: new Date(now).toISOString() }]
    if (b.unoffer) l.offers = (had.offers || []).filter(o => o.feature !== b.unoffer)
    if (b.note !== undefined) l.note = String(b.note || '').slice(0, 300)
    // Turned on: the offer is done.
    if (l.features) l.offers = (l.offers || []).filter(o => l.features[o.feature] !== 'on')
    const saved = await saveLicense(pc, l)
    if (b.agency && b.tell) await tell(b.agency, String(b.tell))
    return { ok: true, license: saved }
  },
  // A feature offered to every agency (or those chosen): each is told in its inbox and can answer "I want it".
  'POST /api/plans/offer': async (q, b) => {
    const f = plans.FEATURES.find(x => x.key === b.feature)
    if (!f) throw new Error('unknown feature')
    const agencies = (await mainAgencies()).filter(a => !a.banned)
      .filter(a => /^\d{6}$/.test(a.pc_number || '') && (!b.ids?.length || b.ids.includes(a.id)))
    let offered = 0
    for (const a of agencies) {
      const had = (await licenseToChange(a.pc_number)) || { plan: 'premium' }
      if (plans.featureState(f.key, had) === 'on') continue
      const now = Date.now()
      await saveLicense(a.pc_number, { ...had, offers: [...(had.offers || []).filter(o => o.feature !== f.key), { id: `${f.key}-${now}`, feature: f.key, at: new Date(now).toISOString() }] })
      await tell(a.id, `🆕 New in Adal Keep: ${f.title} — ${f.about}. Want it? Open Settings → Plan and press "I want it".`)
      offered++
    }
    return { ok: true, offered }
  },
  // Every agency's CEO: agency, name and number.
  'GET /api/ceos': async () => {
    const [agencies, meta] = await Promise.all([
      mainAgencies(),
      rest('GET', 'keep_meta?key=in.(/_summary,/_pc)&select=agency_id,key,data').catch(() => []),
    ])
    const of = (id, key) => meta.find(m => m.agency_id === id && m.key === key)?.data
    const typed = readCeos()
    return agencies.filter(a => !/\s·\s*branch PC \d{6}$/.test(a.name || '')).map(a => {
      const c = of(a.id, '/_summary')?.ceo || {}, t = typed[a.id] || {}
      const pc = of(a.id, '/_pc')?.at
      return { id: a.id, agency: c.agency || a.name, pc: a.pc_number, name: t.name ?? c.name ?? '', phone: t.phone ?? c.phone ?? '', pcOnline: !!pc && Date.now() - new Date(pc).getTime() < 60000 }
    })
  },
  'POST /api/ceos/save': async (q, b) => {
    const id = String(b.agency || '')
    if (!isAgency(id)) throw new Error('bad agency')
    const name = String(b.name || '').trim().slice(0, 120), phone = String(b.phone || '').trim().slice(0, 40)
    fs.writeFileSync(CEOS, JSON.stringify({ ...readCeos(), [id]: { name, phone } }, null, 2))
    // Its own PC learns it too when it is on; the list here is right either way.
    const onPc = await agencyCall(id, 'POST', '/_adal/company', { name, phone }, 8000).then(() => true).catch(() => false)
    return { ok: true, onPc }
  },
  // Every agency's foreign agents and CV templates, and Adal's book.
  'GET /api/agents': async () => {
    const [agencies, meta, tpls] = await Promise.all([
      mainAgencies(),
      rest('GET', 'keep_meta?key=in.(/_summary,/_pc)&select=agency_id,key,data').catch(() => []),
      rest('GET', 'keep_meta?key=like./cv/templates/*&select=agency_id,key,name:data->>name').catch(() => []),
    ])
    const of = (id, key) => meta.find(m => m.agency_id === id && m.key === key)?.data
    const list = agencies.filter(a => !/\s·\s*branch PC \d{6}$/.test(a.name || '')).map(a => {
      const s = of(a.id, '/_summary') || {}
      const fresh = justNow.get(a.id)
      const now = fresh && Date.now() - fresh.at < 120000 ? fresh : { agents: s.agents || [], limit: s.agent_limit ?? null }
      const pc = of(a.id, '/_pc')?.at
      return { id: a.id, name: a.name, pcOnline: !!pc && Date.now() - new Date(pc).getTime() < 60000, reports: !!s.agents, agents: now.agents, limit: now.limit }
    })
    const names = Object.fromEntries(list.map(a => [a.id, a.name]))
    const templates = tpls.filter(t => /^\/cv\/templates\/\d+$/.test(t.key) && names[t.agency_id] && t.name)
      .map(t => ({ agency: t.agency_id, agencyName: names[t.agency_id], id: Number(t.key.split('/').pop()), name: t.name }))
    const book = new Map()
    const entry = (name, number) => { if (!book.has(number)) book.set(number, { name, number, with: [], templates: [], mine: false }); return book.get(number) }
    for (const b of readBook()) { const e = entry(b.name, b.number); e.mine = true; if (b.template) e.templates.push(b.template) }
    for (const a of list) for (const g of a.agents) {
      const e = entry(g.name, g.number)
      e.with.push(a.name)
      for (const t of g.templates || []) e.templates.push({ agency: a.id, id: t.id, name: t.name })
    }
    return { agencies: list, templates, book: [...book.values()].sort((x, y) => x.name.localeCompare(y.name)) }
  },
  'POST /api/agents/add': async (q, b) => {
    const name = String(b.name || '').trim(), number = digits(b.number)
    if (!name) throw new Error('Type the agent\'s name.')
    if (number.length < 7) throw new Error('Type the agent\'s number with its country code.')
    writeBook([...readBook().filter(x => x.number !== number), { name, number, template: b.template || null }])
    return { ok: true }
  },
  'POST /api/agents/forget': async (q, b) => { writeBook(readBook().filter(x => x.number !== digits(b.number))); return { ok: true } },
  // Dropped on an agency: the agent and its CV templates go to that agency's PC.
  'POST /api/agents/give': async (q, b) => {
    const seen = new Set(), templates = []
    for (const t of b.templates || []) {
      const data = await templateOf(t)
      if (!seen.has(data.name)) { seen.add(data.name); templates.push(data) }
    }
    return remember(b.agency, await agencyCall(String(b.agency), 'POST', '/_adal/agents/give', { name: b.name, number: b.number, templates }))
  },
  'POST /api/agents/take': async (q, b) => remember(b.agency, await agencyCall(String(b.agency), 'POST', '/_adal/agents/take', { number: b.number })),
  'POST /api/agents/limit': async (q, b) => remember(b.agency, await agencyCall(String(b.agency), 'POST', '/_adal/agents/limit', { limit: b.limit })),
  'POST /api/templates/give': async (q, b) => agencyCall(String(b.agency), 'POST', '/_adal/agents/template', { template: await templateOf(b.template) }),
  'GET /api/overview': async () => {
    const [agencies, convs, requests] = await Promise.all([
      rest('GET', 'agencies?select=id,name,pc_number,banned,is_admin,created_at,last_seen&order=last_seen.desc'),
      rest('GET', 'conversations?select=id,kind,key,last_message_at&order=last_message_at.desc'),
      rest('GET', 'unlock_requests?select=id,agency_id,pc_number,image_path,status,note,created_at,decided_at&order=id.desc&limit=200'),
    ])
    const invites = await rest('GET', 'agency_invites?select=pc_number,name,paid,created_at&order=created_at.desc').catch(() => null)
    const name = Object.fromEntries(agencies.map(a => [a.id, a.name]))
    const reads = await rest('GET', `members?agency_id=eq.${ADMIN_ID}&select=conversation_id,last_read_id`)
    const lastRead = Object.fromEntries((reads || []).map(r => [r.conversation_id, r.last_read_id]))
    const lastMsgs = await rest('GET', 'messages?select=id,conversation_id,sender_id,body,image_path,created_at&order=id.desc&limit=500')
    const latest = {}, unread = {}
    for (const m of lastMsgs) {
      latest[m.conversation_id] ||= m
      if (m.sender_id !== ADMIN_ID && m.id > (lastRead[m.conversation_id] ?? 0)) unread[m.conversation_id] = (unread[m.conversation_id] || 0) + 1
    }
    const members = await rest('GET', `members?select=conversation_id,agency_id&conversation_id=in.(${convs.filter(c => c.kind === 'direct').map(c => c.id).join(',') || '00000000-0000-0000-0000-000000000000'})`)
    const title = (c) => c.kind === 'group' ? 'Everyone'
      : c.kind === 'admin' ? name[c.key.slice(6)] || 'agency'
      : members.filter(m => m.conversation_id === c.id).map(m => name[m.agency_id]).join(' ↔ ')
    const mains = await mainAgencies()
    const mainOf = new Map(mains.flatMap(m => m.ids.map(id => [id, m])))
    return {
      adminId: ADMIN_ID,
      agencies: agencies.map(a => ({ ...a, code: a.is_admin ? null : codeFor(a.pc_number), main: mainOf.get(a.id)?.id === a.id, of: mainOf.get(a.id)?.id || null })),
      mains: mains.map(m => ({ ...m, code: codeFor(m.pc_number) })),
      conversations: convs.map(c => ({ ...c, title: title(c), last: latest[c.id] || null, unread: unread[c.id] || (c.kind === 'admin' && lastRead[c.id] === undefined ? 0 : 0) })),
      requests: requests.map(r => ({ ...r, agency: name[r.agency_id] || '?', code: codeFor(r.pc_number) })),
      // null = the agency_invites table is not in Supabase yet (run schema.sql again)
      invites: invites && invites.map(i => ({ ...i, joined: agencies.find(a => a.pc_number === i.pc_number)?.name || null, code: codeFor(i.pc_number) })),
    }
  },
  'GET /api/messages': async (q) => {
    const rows = await rest('GET', `messages?conversation_id=eq.${encodeURIComponent(q.conversation)}&select=id,sender_id,body,image_path,created_at&order=id.desc&limit=300`)
    const list = (rows || []).reverse()
    if (list.length) {
      await rest('POST', 'members?on_conflict=conversation_id,agency_id', { conversation_id: q.conversation, agency_id: ADMIN_ID, last_read_id: list[list.length - 1].id },
        { Prefer: 'resolution=merge-duplicates,return=minimal' }).catch(() => {})
    }
    return list
  },
  'POST /api/send': async (q, b) => {
    let image_path = null
    if (b.image) {
      const [, mime, data] = String(b.image).match(/^data:([^;]+);base64,(.*)$/) || []
      if (!mime) throw new Error('bad picture')
      image_path = `${ADMIN_ID}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${mime.split('/')[1] || 'jpg'}`
      await sb('POST', `/storage/v1/object/chat/${image_path}`, Buffer.from(data, 'base64'), { 'Content-Type': mime })
    }
    await rest('POST', 'messages', { conversation_id: b.conversation, sender_id: ADMIN_ID, body: (b.body || '').trim() || null, image_path }, { Prefer: 'return=minimal' })
    return { ok: true }
  },
  'POST /api/delete-message': async (q, b) => { await rest('DELETE', `messages?id=eq.${Number(b.id)}`); return { ok: true } },
  'POST /api/ban': async (q, b) => {
    await rest('PATCH', `agencies?id=eq.${encodeURIComponent(b.id)}`, { banned: !!b.banned }, { Prefer: 'return=minimal' })
    return { ok: true }
  },
  // Add an agency by its PC number (it may not have installed yet).
  'POST /api/invite': async (q, b) => {
    const pc = String(b.pc || '').replace(/\D/g, '')
    if (!/^\d{6}$/.test(pc) || !luhnOk(pc)) throw new Error('That PC number is not right (6 digits; the last one is a check digit — check it again).')
    const nm = String(b.name || '').trim()
    if (!nm) throw new Error('Give the agency a name.')
    await rest('POST', 'agency_invites?on_conflict=pc_number', { pc_number: pc, name: nm, paid: !!b.paid },
      { Prefer: 'resolution=merge-duplicates,return=minimal' })
    // Already installed: it shows under that name right away.
    await rest('PATCH', `agencies?pc_number=eq.${pc}&is_admin=eq.false`, { name: nm }, { Prefer: 'return=minimal' })
    return { ok: true }
  },
  'POST /api/invite-paid': async (q, b) => {
    await rest('PATCH', `agency_invites?pc_number=eq.${encodeURIComponent(b.pc)}`, { paid: !!b.paid }, { Prefer: 'return=minimal' })
    return { ok: true }
  },
  'POST /api/invite-delete': async (q, b) => {
    await rest('DELETE', `agency_invites?pc_number=eq.${encodeURIComponent(b.pc)}`)
    return { ok: true }
  },
  // Delete an agency: its account, chats, receipts and pictures. If that PC
  // opens the chat again it comes back as a new, empty agency (ban to keep it out).
  'POST /api/delete-agency': async (q, b) => {
    const id = String(b.id || '')
    if (!/^[0-9a-f-]{36}$/i.test(id) || id === ADMIN_ID) throw new Error('bad agency')
    const listed = await sb('POST', '/storage/v1/object/list/chat', { prefix: id, limit: 1000 }).catch(() => [])
    const files = (listed || []).map(f => `${id}/${f.name}`)
    if (files.length) await sb('DELETE', '/storage/v1/object/chat', { prefixes: files }).catch(() => {})
    await rest('DELETE', `conversations?key=eq.admin:${id}`)
    await rest('DELETE', `conversations?kind=eq.direct&key=like.*${id}*`)
    await sb('DELETE', `/auth/v1/admin/users/${id}`) // the agency row, its messages and receipts go with it
    return { ok: true, pictures: files.length }
  },
  // Agencies' work: how each agency's work stands (their PCs send a summary
  // with the online copy, adal-keep-backend services/cloudSync.js).
  'GET /api/work': async () => {
    const latest = await sb('GET', '/storage/v1/object/adal-updates/release/latest.json').then(j => j?.manifest?.short || null).catch(() => null)
    const [agencies, meta, phones, allRows] = await Promise.all([
      mainAgencies(),
      rest('GET', 'keep_meta?key=in.(/_summary,/_pc,/_backup,/_diag)&select=agency_id,key,data,updated_at').catch(() => []),
      rest('GET', 'keep_devices?select=agency_id,revoked').catch(() => []),
      rest('GET', 'agencies?is_admin=eq.false&select=id,name').catch(() => []),
    ])
    const of = (id, key) => meta.find(m => m.agency_id === id && m.key === key)
    // PCs that follow a main PC ("<agency> · branch PC 123456") belong to that agency.
    const BRANCH = /\s·\s*branch PC (\d{6})$/
    const branches = allRows.filter(a => BRANCH.test(a.name || ''))
    return agencies.map(a => {
      const pc = of(a.id, '/_pc')?.data?.at || null
      return {
        ...a,
        pcOnline: !!pc && Date.now() - new Date(pc).getTime() < 60000,
        pcSeen: pc,
        summary: of(a.id, '/_summary')?.data || null,
        health: of(a.id, '/_diag')?.data || null,
        backup: (({ key, ...b }) => ({ ...b, hasKey: !!key }))(of(a.id, '/_backup')?.data || {}),
        phones: phones.filter(d => d.agency_id === a.id && !d.revoked).length,
        latest, code: codeFor(a.pc_number),
        waiting: 0,
        branchPCs: branches.filter(b => b.name.replace(BRANCH, '') === a.name).map(b => b.name.match(BRANCH)[1]),
      }
    })
  },
  // Usage: how much each agency uses every feature (its PC sends the counts
  // every 30 minutes, adal-keep-backend services/featureUse.js). An agency on
  // more than one account (a new PC) is added up.
  'GET /api/usage': async () => {
    const [agencies, meta] = await Promise.all([
      mainAgencies(),
      rest('GET', 'keep_meta?key=eq./_usage&select=agency_id,data,updated_at').catch(() => []),
    ])
    return agencies.map(a => {
      const reports = meta.filter(m => a.ids.includes(m.agency_id)).map(m => m.data).filter(Boolean)
      if (!reports.length) return { id: a.id, name: a.name, pc_number: a.pc_number, usage: null }
      const by = new Map(), cat = new Map()
      for (const r of reports) {
        for (const c of r.catalog || []) cat.set(c.f, c.g)
        for (const f of r.features || []) {
          const x = by.get(f.f) || { g: f.g, f: f.f, total: 0, d: {} }
          x.total += f.total || 0
          for (const [day, n] of Object.entries(f.d || {})) x.d[day] = (x.d[day] || 0) + n
          by.set(f.f, x)
        }
      }
      const newest = reports.map(r => r.at).sort().pop()
      return { id: a.id, name: a.name, pc_number: a.pc_number,
        usage: { at: newest, features: [...by.values()], catalog: [...cat].map(([f, g]) => ({ f, g })) } }
    })
  },
  // Backups (Telegram, locked with the agency's key, which Adal holds too).
  // Never waits: the request is left online and the agency's PC takes it at
  // once (or as soon as it is on); it backs up by Telegram or the online storage.
  'POST /api/backup-run': async (q, b) => {
    const agency = String(b.agency || '')
    if (!isAgency(agency)) throw new Error('bad agency')
    await rest('POST', 'keep_calls', { agency_id: agency, device_id: ADMIN_ID, method: 'POST', path: '/_adal/backup/run', body: {} }, { Prefer: 'return=minimal' })
    return onlineAt(await pcSeenAt([agency])) ? { started: true } : { queued: true, message: 'Its PC is off: the backup starts as soon as it is on.' }
  },
  'POST /api/backup-status': async (q, b) => agencyCall(String(b.agency || ''), 'GET', '/_adal/backup', null),
  // Restore the newest backup of `from` on the PC of `to` (the same agency, or a replacement PC).
  'POST /api/backup-restore': async (q, b) => {
    const from = String(b.from || ''), to = String(b.to || b.from || '')
    const bk = await backupOf(from, String(b.file_id || ''))
    return agencyCall(to, 'POST', '/_adal/backup/restore', { file_id: bk.file_id, key: bk.key })
  },
  // An agency's backups list (its own channel, never another's): date, size, what is in it, which PC. Never the key.
  'GET /api/backups': async (q) => {
    const agency = String(q.agency || '')
    if (!isAgency(agency)) throw new Error('bad agency')
    const [row] = await rest('GET', `keep_meta?agency_id=eq.${agency}&key=eq.${encodeURIComponent('/_backup')}&select=data,updated_at`).catch(() => [])
    const d = row?.data || {}
    const list = (d.history || []).slice().reverse()
    if (!list.length && d.file_id) list.push({ at: d.at, file_id: d.file_id, documents: d.files_sent ?? null, channel: d.channel?.title || null })
    return { list, channel: d.channel || null, error: d.error || null, error_at: d.error_at || null, verify: d.verify || null, verify_deep: d.verify_deep || null, updated_at: row?.updated_at || null }
  },
  // Its own channel: Adal's bot added there as an admin first; the agency's PC proves it with a test message.
  'POST /api/backup-channel': async (q, b) => agencyCall(String(b.agency || ''), 'POST', '/_adal/backup/channel', { channel: String(b.channel || '') }),
  // Everything to Adal's own PC: ~/Adal Backups/<agency>/<date>/ (data.sqlite + documents/).
  'POST /api/backup-download': async (q, b) => startDownload(String(b.agency || ''), String(b.file_id || '')),
  'GET /api/backup-download': async (q) => downloads[q.agency] || null,
  // Do something in an agency's Adal Keep now (its PC must be on): the relay.
  // The agency's own sign-in (supabase/keep-agency-accounts.sql): its username, on or off — never the password.
  // Branches linked with one password (supabase/keep-branch-share.sql): the agencies this one is linked with, and what
  // was shared lately (who to whom, her name, when taken — the profile itself is locked with the two branches' key).
  'GET /api/branch-links': async (q) => {
    const agency = String(q.agency || '')
    if (!isAgency(agency)) throw new Error('bad agency')
    try {
      const [pairs, mail] = await Promise.all([
        rest('GET', `keep_branch_pairs?agency_id=eq.${agency}&select=other_id,made_at&order=made_at`),
        rest('GET', `keep_branch_mail?or=(from_agency.eq.${agency},to_agency.eq.${agency})&select=from_agency,to_agency,name,bytes,made_at,taken_at&order=made_at.desc&limit=20`),
      ])
      const ids = [...new Set([...pairs.map(p => p.other_id), ...mail.flatMap(m => [m.from_agency, m.to_agency])])]
      const names = new Map(ids.length ? (await rest('GET', `agencies?id=in.(${ids.join(',')})&select=id,name`)).map(a => [a.id, a.name]) : [])
      return {
        links: pairs.map(p => ({ id: p.other_id, name: names.get(p.other_id) || '?', since: p.made_at })),
        shared: mail.map(m => ({ out: m.from_agency === agency, with: names.get(m.from_agency === agency ? m.to_agency : m.from_agency) || '?', name: m.name, bytes: m.bytes, at: m.made_at, taken: m.taken_at })),
      }
    } catch (e) { if (/keep_branch|does not exist|schema cache/i.test(e.message)) return { missing: true }; throw e }
  },
  'GET /api/agency-login': async (q) => {
    const agency = String(q.agency || '')
    if (!isAgency(agency)) throw new Error('bad agency')
    try {
      const [r] = await rest('GET', `keep_agency_accounts?agency_id=eq.${agency}&select=username,disabled,updated_at`)
      return r || { none: true }
    } catch (e) { if (/keep_agency_accounts|does not exist|schema cache/i.test(e.message)) return { missing: true }; throw e }
  },
  'POST /api/agency-login/set': async (q, b) => {
    const agency = String(b.agency || '')
    if (!isAgency(agency)) throw new Error('bad agency')
    const username = String(b.username || '').trim().toLowerCase()
    if (username && !/^[^\s]{2,60}$/.test(username)) throw new Error('Type a username (no spaces)')
    await rest('POST', 'rpc/keep_admin_set_agency_account', { p_agency: agency, p_username: username || null,
      p_password: b.password ? String(b.password) : null, p_disabled: typeof b.disabled === 'boolean' ? b.disabled : null })
    agencyCall(agency, 'POST', '/_adal/login/round', {}).catch(() => {})   // its PC takes it in now when it is on
    return { ok: true }
  },
  // "Sign out every device" (supabase/keep-sign-out.sql): every window and phone of the agency asks for its agency
  // sign-in again — not a lock, not a suspend; its PCs go on. Only once the agency has a sign-in (nobody locked out).
  'POST /api/agency-login/sign-out-all': async (q, b) => {
    const agency = String(b.agency || '')
    if (!isAgency(agency)) throw new Error('bad agency')
    const [acc] = await rest('GET', `keep_agency_accounts?agency_id=eq.${agency}&select=username,disabled`).catch(() => [])
    if (!acc || acc.disabled) throw new Error('Create the agency sign-in first')
    const epoch = await rest('POST', 'rpc/keep_admin_sign_out_all', { p_agency: agency })
    // Its PC takes it in now when it is on (else within 5 minutes of being on).
    const now = await agencyCall(agency, 'POST', '/_adal/login/round', {}).then(() => true).catch(() => false)
    return { ok: true, epoch, pc_now: now }
  },
  // Sign-ins (supabase/keep-users.sql): an agency's usernames; make one, a new password, off / on.
  'GET /api/logins': async (q) => {
    try { return await rest('GET', `keep_users?agency_id=eq.${encodeURIComponent(String(q.agency || ''))}&select=username,name,disabled,made_by,updated_at&order=username`) }
    catch (e) { if (/keep_users|does not exist|schema cache/i.test(e.message)) return { missing: true }; throw e }
  },
  'POST /api/logins/set': async (q, b) => {
    const username = String(b.username || '').trim().toLowerCase()
    if (!/^[^\s]{2,60}$/.test(username)) throw new Error('Type a username (no spaces)')
    await rest('POST', 'rpc/keep_admin_set_user', { p_agency: String(b.agency || ''), p_username: username, p_password: b.password ? String(b.password) : null,
      p_disabled: typeof b.disabled === 'boolean' ? b.disabled : null, p_name: b.name ? String(b.name) : null })
    return { ok: true }
  },
  'POST /api/agency-call': async (q, b) => agencyCall(String(b.agency || ''), String(b.method || 'POST'), String(b.path || ''), b.body ?? null),
  // ---- Setup: new agencies waiting for setup, and each agency's config record (agency-config.sql). ----
  'GET /api/setup': async () => {
    const [signups, configs, agencies] = await Promise.all([
      rest('GET', 'agency_signups?select=*&order=created_at.desc'),
      rest('GET', 'agency_config?select=agency_id,version,updated_at'),
      rest('GET', 'agencies?select=id,name,pc_number,last_seen&is_admin=eq.false'),
    ])
    const cfg = new Map((configs || []).map(c => [c.agency_id, c]))
    const known = new Set((signups || []).map(x => x.agency_id))
    return {
      switches: agencyConfig.FEATURE_SWITCHES,
      signups: (signups || []).map(x => ({ ...x, config: cfg.get(x.agency_id) || null })),
      // Agencies that were set up in person: they have no sign-up, but their record can still be edited.
      others: (agencies || []).filter(a => !known.has(a.id) && !BRANCH_RE.test(a.name)).map(a => ({ id: a.id, name: a.name, pc_number: a.pc_number, config: cfg.get(a.id) || null })),
    }
  },
  'GET /api/agency-config': async (q) => {
    const [row] = await rest('GET', `agency_config?agency_id=eq.${encodeURIComponent(q.agency)}&select=config,version,updated_at`)
    return { switches: agencyConfig.FEATURE_SWITCHES, version: row?.version || 0, config: agencyConfig.normalizeConfig(row?.config) }
  },
  'POST /api/agency-config/save': async (q, b) => {
    const agency = String(b.agency || '')
    if (!/^[0-9a-f-]{36}$/.test(agency)) throw new Error('No such agency')
    const [old] = await rest('GET', `agency_config?agency_id=eq.${agency}&select=version`)
    const config = agencyConfig.normalizeConfig(b.config)
    const version = (old?.version || 0) + 1
    await rest('POST', 'agency_config?on_conflict=agency_id', { agency_id: agency, config, version, updated_at: new Date().toISOString() }, { Prefer: 'resolution=merge-duplicates,return=minimal' })
    return { ok: true, version, config }
  },
  // The EPRO signature file: into the agency's folder of the private bucket; the record points to it.
  'POST /api/agency-config/epro': async (q, b) => {
    const agency = String(b.agency || '')
    if (!/^[0-9a-f-]{36}$/.test(agency)) throw new Error('No such agency')
    const name = path.basename(String(b.name || 'signed-contract.pdf')).replace(/[^\w. ()-]/g, '_')
    if (!/\.(pdf|png|jpe?g)$/i.test(name)) throw new Error('Musaned takes a PDF, PNG or JPG')
    const buf = Buffer.from(String(b.data || ''), 'base64')
    if (!buf.length || buf.length > 5 * 1024 * 1024) throw new Error('Musaned takes files up to 5 MB')
    await sb('POST', `/storage/v1/object/agency-config/${agency}/${name}`, buf, { 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' })
    return { path: `${agency}/${name}`, name }
  },
  // New → setup → ready. "Ready" tells the agency in its inbox with Adal (and the app shows it on its next look).
  'POST /api/signups/status': async (q, b) => {
    const agency = String(b.agency || '')
    const status = String(b.status || '')
    if (!/^[0-9a-f-]{36}$/.test(agency) || !['new', 'setup', 'ready'].includes(status)) throw new Error('Not a status')
    await rest('PATCH', `agency_signups?agency_id=eq.${agency}`, { status, note: b.note ? String(b.note).slice(0, 500) : null, ready_at: status === 'ready' ? new Date().toISOString() : null }, { Prefer: 'return=minimal' })
    if (status === 'ready') {
      if (!ADMIN_ID) await ensureAdmin()
      await tell(agency, '✅ Adal Keep is ready for your agency. Open Adal Keep on your PC — your setup is done. Call us if you need anything.')
    }
    return { ok: true, status }
  },
  // Billing: every agency's licence, renewal date and payments; the payment instructions the apps show.
  'GET /api/billing': async () => {
    const [agencies, instructions] = await Promise.all([sellable(), instructionsNow()])
    const ledger = readLedger()
    const lic = await Promise.all(agencies.map(a => licenseOf(a.pc_number)))
    const now = Date.now()
    return {
      instructions, quote: billing.quote(instructions), revenue: billing.revenueSummary(ledger, now), price: billing.quote(instructions).six,
      // Receipts the agencies sent from the app, waiting for Adal's Confirm.
      receipts: (await rest('GET', 'unlock_requests?status=eq.pending&select=id,agency_id,pc_number,image_path,created_at&order=id.desc&limit=50').catch(() => [])).map(r => ({ ...r, agency: agencies.find(a => a.ids.includes(r.agency_id))?.name || '?' })),
      agencies: agencies.map((a, i) => ({
        id: a.id, name: a.name, pc_number: a.pc_number, plan: lic[i]?.plan || 'premium', code: codeFor(a.pc_number),
        renewal: billing.renewalOf({ licence: lic[i], firstSeen: Date.parse(a.first_seen || a.created_at) }, now),
        payments: ledger.filter(p => p.pc === a.pc_number).slice(-5).reverse(),
      })).sort((x, y) => (x.renewal.ends || 0) - (y.renewal.ends || 0)),
    }
  },
  // Mark a payment received: extends the licence, records it, tells the agency in its inbox.
  'POST /api/billing/payment': async (q, b) => {
    const pc = String(b.pc || '')
    if (!/^\d{6}$/.test(pc)) throw new Error('bad PC number')
    const a = (await sellable()).find(x => x.pc_number === pc)
    if (!a) throw new Error('No such agency')
    const ins = await instructionsNow()
    const p = billing.normalizePayment({ ...b, amount: b.amount ?? billing.amountFor(ins, b.term, b.extra_pcs) })
    const ledger = readLedger()
    const dup = billing.duplicateOf(ledger.filter(x => x.pc === pc), p) || billing.duplicateOf(ledger, p)
    if (dup) throw new Error(`That ${p.method} reference was already recorded (${dup.date}, ${dup.amount} ETB, PC ${dup.pc}).`)
    const had = (await licenseToChange(pc)) || {}
    const now = Date.now()
    const until = billing.extendedUntil(had.paid_until, now, p.periods)
    await saveLicense(pc, { ...had, paid_until: until })
    const rec = { ...p, id: crypto.randomBytes(6).toString('hex'), pc, agency: a.name, paid_until: until, recorded_at: new Date(now).toISOString() }
    ledger.push(rec); writeLedger(ledger)
    // The agency's own PCs get a signed copy of its own payments (no other agency's).
    try { await putJson(`billing/payments/${pc}.json`, signedFile({ pc, payments: ledger.filter(x => x.pc === pc).slice(-50).map(({ date, method, reference, amount, periods }) => ({ date, method, reference, amount, periods })), at: rec.recorded_at })) } catch (e) { console.warn('[billing] payments copy:', e.message) }
    // A receipt picture from the app: confirmed (the signed licence extended; the PC must not add months again, chat.js).
    if (b.receipt_id) await rest('PATCH', `unlock_requests?id=eq.${Number(b.receipt_id)}&status=eq.pending`, { status: 'approved', note: `confirmed:${p.method} ${p.reference}`.slice(0, 120), decided_at: rec.recorded_at }, { Prefer: 'return=minimal' }).catch(e => console.warn('[billing] receipt:', e.message))
    if (!ADMIN_ID) await ensureAdmin()
    await tell(a.id, `✅ Payment received: ${p.amount.toLocaleString('en')} ETB (${p.method}${p.reference ? ' ' + p.reference : ''}). Adal Keep is paid until ${new Date(until).toLocaleDateString('en-GB')}. Thank you!`)
    return { ok: true, paid_until: until, payment: rec }
  },
  // The payment details every app shows (telebirr, banks, a note). Signed, so only Adal can change them.
  'POST /api/billing/instructions': async (q, b) => {
    const ins = billing.normalizeInstructions({ ...b.instructions, at: new Date().toISOString() })
    await putJson('billing/instructions.json', signedFile(ins))
    return { ok: true, instructions: ins }
  },
  // The business dashboard: counts only, from the heartbeat (/_pc), the 30-minute counts (/_stats) and the ledger.
  'GET /api/business': async (q) => {
    const days = [7, 30, 90].includes(Number(q.days)) ? Number(q.days) : 30
    const now = Date.now()
    const [rows, meta, mains] = await Promise.all([
      rest('GET', 'agencies?is_admin=eq.false&select=id,name,pc_number,banned,created_at,last_seen'),
      rest('GET', 'keep_meta?key=in.(/_pc,/_stats)&select=agency_id,key,data,updated_at').catch(() => []),
      sellable(),
    ])
    const beatOf = (id) => meta.find(m => m.agency_id === id && m.key === '/_pc')
    const live = rows.filter(r => !r.banned && onlineAt(beatOf(r.id)?.data?.at || beatOf(r.id)?.updated_at))
    const lic = await Promise.all(mains.map(a => licenseOf(a.pc_number)))
    const ren = mains.map((a, i) => ({ a, r: billing.renewalOf({ licence: lic[i], firstSeen: Date.parse(a.first_seen || a.created_at) }, now) }))
    const activeAgencies = mains.filter(a => !a.banned && a.ids.some(id => { const t = Date.parse(beatOf(id)?.updated_at || ''); return t && now - t < 7 * 86400000 })).length
    // Each agency's newest counts report (an agency may have more than one account of the same PC).
    const reports = mains.map(a => a.ids.map(id => meta.find(m => m.agency_id === id && m.key === '/_stats')).filter(Boolean).sort((x, y) => String(y.updated_at).localeCompare(String(x.updated_at)))[0]?.data).filter(Boolean)
    const rep = biz.mergeReports(reports)
    const from = new Date(now - (days - 1) * 86400000).toLocaleDateString('en-CA')
    const series = (o) => Object.entries(o || {}).filter(([d]) => d >= from).sort(([x], [y]) => x.localeCompare(y)).map(([d, n]) => ({ d, n }))
    const week = (o) => { const w = {}; for (const [d, n] of Object.entries(o || {})) { const t = new Date(d + 'T00:00:00'); t.setDate(t.getDate() - ((t.getDay() + 6) % 7)); const k = t.toLocaleDateString('en-CA'); if (k >= new Date(now - 91 * 86400000).toLocaleDateString('en-CA')) w[k] = (w[k] || 0) + n } return Object.entries(w).sort(([x], [y]) => x.localeCompare(y)).slice(-13).map(([d, n]) => ({ d, n })) }
    const robots = Object.entries(rep.robots).map(([w, r]) => {
      const inDays = Object.entries(r.d).filter(([d]) => d >= from).reduce((t, [, v]) => ({ done: t.done + v.done, failed: t.failed + v.failed }), { done: 0, failed: 0 })
      const finished = inDays.done + inDays.failed
      return { robot: w, done: inDays.done, failed: inDays.failed, success: finished ? Math.round(inDays.done / finished * 100) : null, avg_s: (r.done + r.failed + r.other) ? Math.round(r.secs / (r.done + r.failed + r.other)) : null }
    }).filter(r => r.done + r.failed > 0).sort((x, y) => (y.done + y.failed) - (x.done + x.failed))
    const ledger = readLedger()
    const rev = billing.revenueSummary(ledger, now)
    const due = ren.filter(x => (x.r.state === 'paid' && x.r.days <= 30) || (x.r.state === 'trial' && x.r.days <= 7) || x.r.state === 'expired')
    const paying = ren.filter(x => x.r.state === 'paid').length
    return {
      days, at: new Date(now).toISOString(),
      agencies: { total: mains.length, active: activeAgencies, paying, trial: ren.filter(x => x.r.state === 'trial').length, expired: ren.filter(x => x.r.state === 'expired').length },
      pcs: { total: rows.length, online: live.length },
      reporting: reports.length,
      added: { day: series(rep.added), week: week(rep.added), total: series(rep.added).reduce((t, x) => t + x.n, 0) },
      moves: { day: series(rep.moves), total: series(rep.moves).reduce((t, x) => t + x.n, 0) },
      robots,
      stages: Object.entries(rep.stages).map(([stage, v]) => ({ stage, n: v.n, avg_days: v.avg_days })).sort((x, y) => y.avg_days - x.avg_days),
      hours_saved: biz.hoursSaved(rep, days, now), hours_note: 'Estimate: successful robot runs, profiles and CVs, each at the minutes a person needs by hand (bizStats.js MANUAL_MINUTES).',
      revenue: { ...rev, mrr_estimate: Math.round(paying * billing.quote(await instructionsNow()).six / 6), months: Object.entries(rev.byMonth).sort(([x], [y]) => x.localeCompare(y)).slice(-12).map(([m, n]) => ({ m, n })) },
      renewals: due.map(x => ({ name: x.a.name, pc_number: x.a.pc_number, ...x.r })).sort((x, y) => (x.days ?? 0) - (y.days ?? 0)),
    }
  },
  // Download codes for the website: the installer holds the licence key, so a download needs one of these.
  'GET /api/install-codes': async () => rest('GET', 'install_codes?select=*&order=created_at.desc&limit=30'),
  'POST /api/install-codes/new': async (q, b) => {
    const days = Math.min(30, Math.max(1, Number(b.days) || 7))
    const code = crypto.randomBytes(5).toString('hex').toUpperCase()
    await rest('POST', 'install_codes', { code, note: String(b.note || '').slice(0, 120) || null, max_uses: Math.min(20, Math.max(1, Number(b.uses) || 3)), expires_at: new Date(Date.now() + days * 86400000).toISOString() }, { Prefer: 'return=minimal' })
    return { code, days }
  },
  'POST /api/decide': async (q, b) => {
    const status = b.approve ? 'approved' : 'rejected'
    const [r] = await rest('PATCH', `unlock_requests?id=eq.${Number(b.id)}`, { status, note: b.note || null, decided_at: new Date().toISOString() }, { Prefer: 'return=representation' })
    if (r) {
      const [inbox] = await rest('GET', `conversations?key=eq.admin:${r.agency_id}&select=id`)
      if (inbox) await rest('POST', 'messages', {
        conversation_id: inbox.id, sender_id: ADMIN_ID,
        body: b.approve ? 'Payment received — thank you! Your Adal Keep is unlocked.' : `Payment not accepted${b.note ? `: ${b.note}` : '.'} Please send a clear picture of the receipt again.`,
      }, { Prefer: 'return=minimal' })
    }
    return { ok: true }
  },
}

const isAgency = (id) => /^[0-9a-f-]{36}$/i.test(id || '') && id !== ADMIN_ID
async function agencyCall(agency, method, p, body, ms = 25000) {
  if (!isAgency(agency) || !p.startsWith('/')) throw new Error('bad call')
  if (method.toUpperCase() !== 'GET' && !onlineAt(await pcSeenAt([agency]))) {
    await rest('POST', 'keep_calls', { agency_id: agency, device_id: ADMIN_ID, method: method.toUpperCase(), path: p, body }, { Prefer: 'return=minimal' })
    return { queued: true, message: "Its PC is off: this waits online and is done as soon as the PC is on." }
  }
  const [row] = await rest('POST', 'keep_calls?select=id', { agency_id: agency, device_id: ADMIN_ID, method: method.toUpperCase(), path: p, body }, { Prefer: 'return=representation' })
  for (const end = Date.now() + ms; Date.now() < end;) {
    await new Promise(r => setTimeout(r, 500))
    const [a] = await rest('GET', `keep_calls?id=eq.${row.id}&select=status,answer,answer_code`)
    if (a?.status === 'done') { if (a.answer_code >= 400) throw new Error(a.answer?.error || `Error ${a.answer_code}`); return a.answer }
    if (a?.status === 'late') break
  }
  throw new Error("The agency's PC did not answer — it is off or has no internet.")
}

// ---------------------------------------------------------------- backups --
// The same format as adal-keep-backend/src/services/telegramBackup.js:
// pieces "ADALBK1" + salt(16) + iv(12) + tag(16) + AES-256-GCM(data), key = scrypt(password).
const BOT = () => process.env.TELEGRAM_BOT_TOKEN || ''
async function backupOf(agency, fileId = '') {
  if (!isAgency(agency)) throw new Error('bad agency')
  const [row] = await rest('GET', `keep_meta?agency_id=eq.${agency}&key=eq.${encodeURIComponent('/_backup')}&select=data`)
  if (!row?.data?.file_id || !row.data.key) throw new Error('This agency has no backup yet (its PC needs the newest Adal Keep and one backup run).')
  if (!fileId || fileId === row.data.file_id) return row.data
  // An older one from its backups list (the same key locks them all); only one of this agency's own.
  const e = (row.data.history || []).find(h => h.file_id === fileId)
  if (!e) throw new Error("That backup is not in this agency's list.")
  return { ...row.data, file_id: e.file_id, at: e.at }
}
async function tgPiece(fileId) {
  // Telegram did not answer the agency's PC: that piece is in the online storage ("sb:<object>").
  if (String(fileId).startsWith('sb:')) {
    const r = await fetch(`${URL_}/storage/v1/object/authenticated/keep/${String(fileId).slice(3)}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } })
    if (!r.ok) throw new Error(`Online storage download ${r.status}`)
    return Buffer.from(await r.arrayBuffer())
  }
  for (let i = 0; ; i++) {
    const j = await (await fetch(`https://api.telegram.org/bot${BOT()}/getFile`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ file_id: fileId }) })).json()
    if (j.ok) {
      const r = await fetch(`https://api.telegram.org/file/bot${BOT()}/${j.result.file_path}`)
      if (!r.ok) throw new Error(`Telegram download ${r.status}`)
      return Buffer.from(await r.arrayBuffer())
    }
    if (j.error_code === 429 && i < 6) { await new Promise(ok => setTimeout(ok, ((j.parameters?.retry_after || 5) + 1) * 1000)); continue }
    throw new Error(`Telegram: ${j.description || 'error'}`)
  }
}
function unlockPiece(buf, password) {
  if (buf.subarray(0, 7).toString() !== 'ADALBK1') throw new Error('Not an Adal Keep backup piece')
  const salt = buf.subarray(7, 23), iv = buf.subarray(23, 35), tag = buf.subarray(35, 51)
  const d = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(password, salt, 32), iv)
  d.setAuthTag(tag)
  try { return Buffer.concat([d.update(buf.subarray(51)), d.final()]) } catch { throw new Error('Wrong key (or a damaged piece)') }
}
const downloads = {}
async function startDownload(agency, fileId = '') {
  if (downloads[agency]?.running) return downloads[agency]
  const bk = await backupOf(agency, fileId)
  if (!BOT() && !String(bk.file_id).startsWith('sb:')) throw new Error('adal-admin/.env needs TELEGRAM_BOT_TOKEN.')
  const [ag] = await rest('GET', `agencies?id=eq.${agency}&select=name`)
  const name = String(ag?.name || agency).replace(/[\\/:*?"<>|]+/g, '_').trim()
  const dir = path.join(os.homedir(), 'Adal Backups', name, new Date(bk.at || Date.now()).toISOString().slice(0, 10))
  const job = downloads[agency] = { running: true, dir, step: 'index', files: 0, error: null, done: false }
  ;(async () => {
    const index = JSON.parse(zlib.gunzipSync(unlockPiece(await tgPiece(bk.file_id), bk.key)).toString())
    const get = async (set) => unlockPiece(Buffer.concat(await Promise.all(set.parts.map(tgPiece))), bk.key)
    fs.mkdirSync(path.join(dir, 'documents'), { recursive: true })
    // The database: a whole zstd copy ('dbz') with the pages changed since ('dbz-delta'), or an older gzip copy ('db').
    const full = index.sets.find(x => x.type === 'dbz'), old = index.sets.find(x => x.type === 'db')
    // A backup a Companion made from its copy (the main PC was off): the database in
    // chunks and each document on its own, every piece locked by itself.
    const chunks = index.sets.find(x => x.type === 'rdb')
    const unz = (b, z) => z === 'zstd' ? zlib.zstdDecompressSync(b, { params: { [zlib.constants.ZSTD_d_windowLogMax]: 27 } }) : z === 'gzip' ? zlib.gunzipSync(b) : b
    const each = async (set) => Promise.all(set.parts.map(async id => unlockPiece(await tgPiece(id), bk.key)))
    if (chunks) {
      job.step = 'database'
      const raw = Buffer.concat((await each(chunks)).map(b => unz(b, chunks.z)))
      fs.writeFileSync(path.join(dir, 'data.sqlite'), raw.subarray(0, chunks.length ?? raw.length))
    } else if (full || old) {
      job.step = 'database'
      let raw
      if (full) {
        const unzstd = (b) => zlib.zstdDecompressSync(b, { params: { [zlib.constants.ZSTD_d_windowLogMax]: 27 } })
        raw = unzstd(await get(full))
        const d = index.sets.find(x => x.type === 'dbz-delta' && x.base_date === full.date)
        if (d) {
          const delta = unzstd(await get(d)), hl = delta.readUInt32BE(0)
          const { ps, length, pages } = JSON.parse(delta.subarray(4, 4 + hl).toString())
          const out = Buffer.alloc(length); raw.copy(out, 0, 0, Math.min(raw.length, length))
          let off = 4 + hl
          for (const i of pages) { const n = Math.min(length, (i + 1) * ps) - i * ps; delta.copy(out, i * ps, off, off + n); off += n }
          raw = out
        }
      } else raw = zlib.gunzipSync(await get(old))
      fs.writeFileSync(path.join(dir, 'data.sqlite'), raw)
    }
    job.step = 'documents'
    for (const set of index.sets.filter(x => x.type === 'rfile')) {
      fs.writeFileSync(path.join(dir, 'documents', path.basename(set.name)), Buffer.concat(await each(set)))
      job.files++
    }
    for (const set of index.sets.filter(x => x.type === 'files')) {
      const buf = await get(set)
      for (let off = 0; off < buf.length;) {
        const hl = buf.readUInt32BE(off); off += 4
        const { name: f, size } = JSON.parse(buf.subarray(off, off + hl).toString()); off += hl
        fs.writeFileSync(path.join(dir, 'documents', path.basename(f)), buf.subarray(off, off + size)); off += size
        job.files++
      }
    }
    fs.writeFileSync(path.join(dir, 'README.txt'), `Adal Keep backup of ${name}, made ${index.made}.\ndata.sqlite = the database, documents/ = every document (${job.files}).\nTo put it on a PC: Admin → Work → the agency → Backup → "Restore on its PC" (or onto another PC).\n`)
    job.done = true
  })().catch(e => { job.error = e.message }).finally(() => { job.running = false })
  return job
}

// ------------------------------------------------------- agency windows --
// :4101 serves the Adal Keep pages (adal-keep-frontend `npm run build:admin`
// → keep-app/) for one agency per window. Its "Supabase" is /sb here: only
// that agency's rows (the window names it as its apikey), with the service key.
const KEEP_APP = path.join(HERE, 'keep-app')
const AGENCY_PORT = PORT + 1

// The agency pages are made from adal-keep-frontend (beside this folder) by
// Admin itself: when they are missing, or older than the Adal Keep pages,
// they are built again (a minute) — at start and every 10 minutes. Nobody has
// to remember "npm run build:admin".
const FRONTEND = path.join(HERE, '..', 'adal-keep-frontend')
let building = null
function newestIn(dir) {
  let t = 0
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    t = Math.max(t, e.isDirectory() ? newestIn(p) : fs.statSync(p).mtimeMs)
  }
  return t
}
function agencyPagesStale() {
  const index = path.join(KEEP_APP, 'index.html')
  if (!fs.existsSync(index)) return true
  try { return newestIn(path.join(FRONTEND, 'src')) > fs.statSync(index).mtimeMs } catch { return false }
}
async function buildAgencyPages() {
  if (building) return building
  const vite = path.join(FRONTEND, 'node_modules', 'vite', 'bin', 'vite.js')
  if (!fs.existsSync(vite) || !agencyPagesStale()) return
  const { spawn } = await import('node:child_process')
  console.log('[admin] building the agency pages (adal-keep-frontend → keep-app)…')
  building = new Promise((done) => {
    const p = spawn(process.execPath, [vite, 'build', '--mode', 'admin'], { cwd: FRONTEND, env: { ...process.env, VITE_ADMIN: '1' }, stdio: 'ignore', windowsHide: true })
    p.on('exit', (code) => { console.log(`[admin] agency pages ${code === 0 ? 'built' : 'not built (code ' + code + ')'}`); building = null; done() })
    p.on('error', (e) => { console.warn('[admin] agency pages:', e.message); building = null; done() })
  })
  return building
}
setTimeout(() => buildAgencyPages().catch(() => {}), 2000)
setInterval(() => buildAgencyPages().catch(() => {}), 10 * 60000).unref?.()
// Supabase kept small (supabase/keep-trim.sql): once a day the short-lived rows older than 14 days go — in case
// pg_cron is not there (the function does the same either way; twice a day does no harm). Off: ADAL_ADMIN_TRIM=0.
async function trimOld() {
  if (process.env.ADAL_ADMIN_TRIM === '0') return
  try { const r = await rest('POST', 'rpc/keep_trim_old', { days: 14 }); if (r && Object.values(r).some(v => Number(v) > 0)) console.log('[trim] old rows removed:', JSON.stringify(r)) }
  catch (e) { if (!/keep_trim_old|does not exist|schema cache/i.test(e.message)) console.warn('[trim]', e.message) }
}
setTimeout(trimOld, 60000).unref?.()
setInterval(trimOld, 24 * 3600000).unref?.()
const SB_TABLES = /^(keep_meta|keep_files|keep_calls|keep_changes|keep_secrets)$/
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' }
let knownAgencies = { at: 0, ids: new Set() }
async function agencyExists(id) {
  if (Date.now() - knownAgencies.at > 60000) knownAgencies = { at: Date.now(), ids: new Set((await rest('GET', 'agencies?select=id')).map(a => a.id)) }
  return knownAgencies.ids.has(id)
}
async function rawBody(req) { const c = []; for await (const x of req) c.push(x); return Buffer.concat(c) }

// A passport picture → what the "new profile" form fills, as the agency PC answers it.
async function readPassportHere(req, res) {
  const send = (code, data) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
  const buf = await rawBody(req)
  if (!buf.length || buf.length > 25 * 1024 * 1024) return send(400, { error: 'No picture' })
  const tmp = path.join(os.tmpdir(), `adal_admin_pp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
  fs.writeFileSync(tmp, buf)
  try {
    const { quickMrz } = await import(pathToFileURL(path.join(HERE, '..', 'adal-keep-backend', 'src', 'services', 'quickMrz.js')).href)
    const r = await quickMrz(tmp)
    if (!r) return send(200, { error: 'its two bottom lines could not be read here — try a sharper, straight picture, or fill the form by hand' })
    const f = r.fields
    const given = String(f.given_names || '').split(' ')
    send(200, {
      doc_type: 'Passport', confidence: r.confidence, verified: true, source: 'admin:' + r.source,
      fields: {
        full_name: f.full_name, first_name: given[0] || '', middle_name: given.slice(1).join(' '), last_name: f.surname || '',
        passport_number: f.passport_number, date_of_birth: f.date_of_birth || '', gender: f.sex || '',
        place_of_birth: '', passport_issue_date: '', passport_expiry_date: f.date_of_expiry || '', nationality: f.nationality || '',
      },
      existing: null,
    })
  } catch (e) { send(500, { error: e.message }) } finally { fs.rm(tmp, { force: true }, () => {}) }
}

async function sbProxy(req, res, u) {
  const send = (code, data, type = 'application/json') => res.writeHead(code, { 'Content-Type': type }).end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data))
  const p = u.pathname.slice(3)                     // /sb/rest/v1/… → /rest/v1/…
  if (p.startsWith('/auth/v1/token')) return send(200, { access_token: 'admin', refresh_token: 'admin', expires_in: 3600 })
  // Signed document links carry their own token.
  if (req.method === 'GET' && p.startsWith('/storage/v1/object/sign/keep/')) {
    const r = await fetch(`${URL_}${p}${u.search}`)
    res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' })
    return res.end(Buffer.from(await r.arrayBuffer()))
  }
  const agency = String(req.headers.apikey || '')
  if (!isAgency(agency) || !(await agencyExists(agency))) return send(403, { message: 'unknown agency' })
  const fwd = async (method, target, body, headers = {}) => {
    const r = await fetch(`${URL_}${target}`, { method, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, ...headers }, body })
    res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/json' })
    res.end(Buffer.from(await r.arrayBuffer()))
  }
  const table = p.match(/^\/rest\/v1\/([a-z_]+)$/)?.[1]
  if (table && SB_TABLES.test(table)) {
    if (req.method === 'GET') return fwd('GET', `${p}${u.search ? u.search + '&' : '?'}agency_id=eq.${agency}`)
    if (req.method === 'POST' && /^keep_(calls|changes)$/.test(table)) {
      let b = JSON.parse((await rawBody(req)).toString() || '{}')
      const fix = (r) => ({ ...r, agency_id: agency, device_id: ADMIN_ID })
      b = Array.isArray(b) ? b.map(fix) : fix(b)
      return fwd('POST', `${p}${u.search}`, JSON.stringify(b), { 'Content-Type': 'application/json', ...(req.headers.prefer ? { Prefer: req.headers.prefer } : {}) })
    }
    return send(405, { message: 'not allowed' })
  }
  const obj = p.match(/^\/storage\/v1\/object\/(sign\/)?keep\/(.+)$/)
  if (obj && req.method === 'POST' && decodeURIComponent(obj[2]).startsWith(`${agency}/`)) {
    const body = await rawBody(req)
    return fwd('POST', p, body, { 'Content-Type': req.headers['content-type'] || 'application/octet-stream' })
  }
  return send(403, { message: 'not allowed' })
}

// The control tower (Fleet tab): every PC's beat, signed commands, crash reports (tower.mjs).
Object.assign(api, (await import('./tower.mjs')).towerApi({ rest, sb }))
// Problems: every PC's own report (problems.mjs); when it fails, Admin opens without it.
await import('./problems.mjs').then(m => Object.assign(api, m.problemsApi({ rest }))).catch(e => console.error('[problems] not working:', e.message))
// Sign-in codes: the one Adal number's waiting sign-ins and loose codes (codes.mjs); when it fails, Admin opens without it.
await import('./codes.mjs').then(m => Object.assign(api, m.codesApi({ rest }))).catch(e => console.error('[codes] not working:', e.message))
// Overview, search, one agency's page, Releases, the live stream (home.mjs: read-only).
const HOME = (await import('./home.mjs')).homeApi({ api, rest, sb, url: URL_, key: KEY })
Object.assign(api, HOME.routes)
// Lock / Unlock, the registrations and each agency's details (registry.mjs).
// In a file of its own: when it fails, Admin opens without it.
const REG = await import('./registry.mjs').then(r => r.registryApi({ dir: HERE, rest, readLicense: licenseToChange, saveLicense, mainAgencies, branchRe: BRANCH_RE, api, tell: async (id, t) => { if (!ADMIN_ID) await ensureAdmin(); return tell(id, t) } })).catch(e => { console.error('[registry] not working:', e.message); return null })
if (REG) Object.assign(api, REG.routes)
// Every day, the agencies past 21 days (day21.mjs): a banner and a list, until marked "paid / OK". Off: ADAL_ADMIN_DAY21=0.
await import('./day21.mjs').then(m => Object.assign(api, m.day21Api({ dir: HERE, rest, mainAgencies }).routes)).catch(e => console.error('[day21] not working:', e.message))
// "Open until" per agency and its 5-digit codes (clock.mjs; the PCs: adal-keep-backend services/openClock.js).
await Promise.all([import('./clock.mjs'), import('../adal-keep-backend/src/services/openClock.js'), import('../adal-keep-backend/src/services/updateChannel.js')])
  .then(([m, C, U]) => Object.assign(api, m.clockApi({ sb, SIGNING, mainAgencies, nudgePc, C, signManifest: U.signManifest, canonical: U.canonical }).routes))
  .catch(e => console.error('[clock] not working:', e.message))
// The months given to each agency (months.mjs): "Add N days" in Plans and the day-21 "Paid / OK" are written to the
// record too (after they worked; a failed record never undoes them). Off: ADAL_ADMIN_MONTHS_RECORD=0.
await import('./months.mjs').then(m => {
  const M = m.monthsApi({ rest })
  Object.assign(api, M.routes)
  const after = (key, rec) => { const fn = api[key]; if (fn) api[key] = async (q, b) => { const out = await fn(q, b); try { const r = rec(b || {}, out); if (r) await M.recordQuietly(r) } catch {} return out } }
  const uuid = (s) => /^[0-9a-f-]{36}$/i.test(String(s || ''))
  after('POST /api/plans/save', (b) => Number(b.add_paid_days) > 0 && { pc_number: b.pc, agency_id: uuid(b.agency) ? b.agency : null, days: b.add_paid_days, note: `${b.add_paid_days} paid days added`, source: 'admin' })
  after('POST /api/day21/mark', (b, out) => out?.ok && { pc_number: /^\d{6}$/.test(String(b.pc || '')) ? b.pc : null, agency_id: uuid(b.pc) ? b.pc : null, days: out.mark.days, note: out.mark.note || 'Paid / OK (day 21)', source: 'day21' })
}).catch(e => console.error('[months] not working:', e.message))
// The owner's control room (control.mjs): every agency's PCs, versions, backups, runs and usage on one screen. Off: ADAL_ADMIN_CONTROL_ROOM=0.
await import('./control.mjs').then(async m => {
  const C = m.controlApi({ rest, mainAgencies })
  Object.assign(api, C.routes)
  // The owner's daily Telegram report and the alerts (report.mjs). Off: ADAL_ADMIN_DAILY_REPORT=0 / ADAL_ADMIN_ALERTS=0.
  await import('./report.mjs').then(r => { const R = r.reportApi({ dir: HERE, room: C.room }); Object.assign(api, R.routes); R.start() }).catch(e => console.error('[report] not working:', e.message))
}).catch(e => console.error('[control room] not working:', e.message))

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost')
  try {
    if (!signedIn(req)) {
      if (u.pathname.startsWith('/sb/')) { res.writeHead(401).end(); return }
      res.writeHead(303, { Location: `http://localhost:${PORT}/` }).end(); return
    }
    if (u.pathname.startsWith('/sb/')) return await sbProxy(req, res, u)
    // The agency's PC does not answer: Admin reads the passport here (its bottom
    // lines, every check digit verified — adal-keep-backend/src/services/quickMrz.js).
    if (req.method === 'POST' && u.pathname === '/admin/read-passport') return await readPassportHere(req, res)
    if (!fs.existsSync(path.join(KEEP_APP, 'index.html'))) {
      buildAgencyPages().catch(() => {})
      res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Refresh': '15' }).end('<p style="font:16px system-ui;padding:40px">Getting the agency pages ready (about a minute) — this page opens by itself…</p>'); return
    }
    let f = path.normalize(path.join(KEEP_APP, decodeURIComponent(u.pathname)))
    if (!f.startsWith(KEEP_APP) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(KEEP_APP, 'index.html')
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': f.endsWith('index.html') ? 'no-store' : 'public, max-age=31536000' })
    fs.createReadStream(f).pipe(res)
  } catch (e) {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: e.message }))
  }
}).listen(AGENCY_PORT, '127.0.0.1')

async function image(res, p) {
  if (!/^[0-9a-f-]{36}\/[\w.-]+$/i.test(p || '')) { res.writeHead(400).end(); return }
  const r = await fetch(`${URL_}/storage/v1/object/authenticated/chat/${p}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } })
  res.writeHead(r.ok ? 200 : 404, { 'Content-Type': r.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'private, max-age=86400' })
  res.end(Buffer.from(await r.arrayBuffer()))
}

// ---------------------------------------------------------------- server --
// Sign-in: a password Adal chooses the first time the panel opens (kept in
// .env as a salted hash), then a cookie for 12 hours.
const ENV_FILE = path.join(HERE, '.env')
const { twoStep, codePage } = await import('./twoStep.mjs')
const TWO = twoStep({ envFile: ENV_FILE })
const hashOf = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex')
let passHash = process.env.ADMIN_PASSWORD_HASH || ''   // "salt:hash"
// Sign-ins outlive a restart of the panel: kept in .sessions.json (only a
// hash of each cookie, never the cookie itself), 12 hours each.
const SESS_FILE = path.join(HERE, '.sessions.json')
const tokenHash = (t) => crypto.createHash('sha256').update(t).digest('hex')
const sessions = new Map((() => { try { return Object.entries(JSON.parse(fs.readFileSync(SESS_FILE, 'utf8'))).filter(([, exp]) => exp > Date.now()) } catch { return [] } })())
const keepSessions = () => { try { fs.writeFileSync(SESS_FILE, JSON.stringify(Object.fromEntries([...sessions].filter(([, exp]) => exp > Date.now())))) } catch {} }

function setPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex')
  passHash = `${salt}:${hashOf(pw, salt)}`
  const lines = fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter(l => !/^ADMIN_PASSWORD(_HASH)?=/.test(l) && l.trim())
  fs.writeFileSync(ENV_FILE, [...lines, `ADMIN_PASSWORD_HASH=${passHash}`].join('\n') + '\n', { mode: 0o600 })
}
function passwordRight(pw) {
  const [salt, h] = passHash.split(':')
  if (!salt || !h) return false
  const a = Buffer.from(hashOf(String(pw || '').trim(), salt), 'hex'), b = Buffer.from(h, 'hex')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
function signedIn(req) {
  const t = String(req.headers.cookie || '').match(/adal_admin=([a-f0-9]{64})/)?.[1]
  return !!t && (sessions.get(tokenHash(t)) || 0) > Date.now()
}
function startSession(res) {
  const t = crypto.randomBytes(32).toString('hex')
  sessions.set(tokenHash(t), Date.now() + 12 * 3600 * 1000)
  keepSessions()
  res.setHeader('Set-Cookie', `adal_admin=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`)
}
async function formBody(req) {
  const chunks = []; for await (const c of req) chunks.push(c)
  return Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString()))
}
function loginPage(res, { first = false, error = '' } = {}) {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Adal Keep Admin</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:15px system-ui,sans-serif;background:#0d1419;color:#e5edf2}
form{background:#141e25;border:1px solid #24323c;border-radius:16px;padding:28px;width:min(360px,90vw)}
h1{margin:0 0 4px;font-size:20px}p{margin:0 0 18px;color:#8aa0ae;font-size:13px}
label{display:block;font-size:12px;color:#8aa0ae;margin:12px 0 4px}
input.pw{width:100%;box-sizing:border-box;padding:11px 12px;border-radius:10px;border:1px solid #24323c;background:#0d1419;color:#fff;font-size:15px}
button{margin-top:18px;width:100%;padding:11px;border:0;border-radius:10px;background:#0f766e;color:#fff;font-weight:700;font-size:15px;cursor:pointer}
.err{color:#fca5a5;font-size:13px;margin-top:10px}.show{display:flex;gap:6px;align-items:center;margin-top:10px}</style></head><body>
<form method="post" action="${first ? '/set-password' : '/login'}">
<h1>Adal Keep Admin</h1>
<p>${first ? 'Choose the password for your admin panel (at least 6 characters). You will type it each time you open the panel.' : 'Type your admin password.'}</p>
<label>Password</label><input class="pw" type="password" name="password" autofocus required minlength="${first ? 6 : 1}" autocomplete="${first ? 'new-password' : 'current-password'}">
${first ? '<label>Type it again</label><input class="pw" type="password" name="again" required autocomplete="new-password">' : ''}
<label class="show"><input type="checkbox" onclick="document.querySelectorAll('input.pw').forEach(i=>i.type=this.checked?'text':'password')"> Show the password</label>
<button>${first ? 'Save and open the panel' : 'Open the panel'}</button>
${error ? `<div class="err">${error}</div>` : ''}
</form></body></html>`)
}

// ------------------------------------------------- agency certificates --
// Every PC equal (docs/equal-pcs.md, behind ADAL_EQUAL_PCS on the PCs): Admin makes an
// agency's key (signed with Adal's root key, ~/.adal-keep/agency-root.jwk — never
// regenerate), says Yes to a PC asking to join, and cuts a PC off everywhere.
// Needs supabase/agency-trust.sql run once. Not used by any PC yet.
let trustAuthority = null
async function trust() {
  if (trustAuthority) return trustAuthority
  const lib = path.join(HERE, '..', 'adal-keep-backend', 'src', 'services', 'sync', 'authority.js')
  const { Authority, SupabaseTrustStore } = await import(pathToFileURL(lib).href)
  let rootPriv = null
  try { rootPriv = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.adal-keep', 'agency-root.jwk'), 'utf8')) } catch {}
  trustAuthority = new Authority({ store: new SupabaseTrustStore({ url: URL_, key: KEY }), rootPriv })
  return trustAuthority
}
Object.assign(api, {
  // {agency_id, code}: the agency's key and anchor (once per agency; code = the agency's PC number)
  'POST /api/trust/create': async (q, b) => {
    const t = await trust()
    if (!t.rootPriv) throw new Error("Adal's root key is not on this PC (~/.adal-keep/agency-root.jwk)")
    return t.createAgency(String(b.agency_id), String(b.code || ''))
  },
  'GET /api/trust/pending': async (q) => ({ pending: await (await trust()).pending(String(q.agency_id)) }),
  'POST /api/trust/approve': async (q, b) => (await trust()).approveByAdmin(String(b.request_id)),
  'GET /api/trust/devices': async (q) => {
    const t = await trust()
    const a = await t.store.get('agency', String(q.agency_id))
    const devices = await t.store.list('device', d => d.agency_id === String(q.agency_id))
    return { devices: devices.map(({ device_pub, ...d }) => d), crl: a?.crl?.p || null }
  },
  // {agency_id, pc_id}: on the revoked list; every PC of the agency refuses it from the next
  // time it meets a PC that heard it (online: within 10 minutes).
  'POST /api/trust/revoke': async (q, b) => ({ crl: (await (await trust()).revoke(String(b.agency_id), String(b.pc_id))).p }),
})

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost')
  try {
    if (req.method === 'POST' && u.pathname === '/set-password') {
      if (passHash) return loginPage(res, { error: 'A password is already set.' })
      const b = await formBody(req)
      const pw = String(b.password || '').trim()
      if (pw.length < 6) return loginPage(res, { first: true, error: 'Use at least 6 characters.' })
      if (pw !== String(b.again || '').trim()) return loginPage(res, { first: true, error: 'The two passwords are not the same.' })
      setPassword(pw); startSession(res)
      res.writeHead(303, { Location: '/' }).end(); return
    }
    if (req.method === 'POST' && u.pathname === '/login') {
      const b = await formBody(req)
      if (!passwordRight(b.password)) return loginPage(res, { error: 'That password is not right. (Check Caps Lock.)' })
      // Two-step (twoStep.mjs; off: ADMIN_TWO_STEP=0): the code from the authenticator app next (the first time: add the app).
      if (TWO.on()) { const t = TWO.begin(); return codePage(res, { token: t, adding: TWO.pendingOf(t).secret }) }
      startSession(res)
      res.writeHead(303, { Location: '/' }).end(); return
    }
    if (req.method === 'POST' && u.pathname === '/login/code') {
      const b = await formBody(req)
      const r = TWO.finish(b.t, b.code)
      if (!r.ok) { const p = TWO.pendingOf(b.t); return p ? codePage(res, { token: b.t, adding: p.secret, error: r.error }) : loginPage(res, { error: r.error }) }
      startSession(res)
      res.writeHead(303, { Location: '/' }).end(); return
    }
    if (u.pathname === '/logout') {
      const t = String(req.headers.cookie || '').match(/adal_admin=([a-f0-9]{64})/)?.[1]
      if (t) { sessions.delete(tokenHash(t)); keepSessions() }
      res.writeHead(303, { 'Set-Cookie': 'adal_admin=; Path=/; Max-Age=0', Location: '/' }).end(); return
    }
    if (!signedIn(req)) {
      if (u.pathname.startsWith('/api/')) { res.writeHead(401).end(); return }
      return loginPage(res, { first: !passHash })
    }

    if (u.pathname === '/' || u.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(fs.readFileSync(path.join(HERE, 'public', 'index.html')))
      return
    }
    if (u.pathname === '/api/image') return await image(res, u.searchParams.get('path'))
    if (u.pathname === '/api/live') return HOME.live(req, res)
    // The page's own script and styles (public/shell.js, shell.css): nothing else is served from public/.
    if (/^\/(shell\.(js|css)|problems\.js|day21\.js|control\.js)$/.test(u.pathname)) {
      res.writeHead(200, { 'Content-Type': u.pathname.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8', 'Cache-Control': 'no-store' }).end(fs.readFileSync(path.join(HERE, 'public', u.pathname.slice(1))))
      return
    }
    // A header picture from the CV template collection.
    if (u.pathname === '/api/cvt/header') {
      const item = readCvt().items.find(i => i.key === u.searchParams.get('key'))
      const file = item?.header && item.header !== 'later' ? path.join(CVT_DIR, path.basename(item.header)) : null
      if (!file || !fs.existsSync(file)) { res.writeHead(404).end(); return }
      res.writeHead(200, { 'Content-Type': /\.jpg$/.test(file) ? 'image/jpeg' : /\.webp$/.test(file) ? 'image/webp' : 'image/png', 'Cache-Control': 'private, max-age=3600' })
      res.end(fs.readFileSync(file)); return
    }
    const fn = api[`${req.method} ${u.pathname}`]
    if (!fn) { res.writeHead(404).end(); return }
    let body = {}
    if (req.method === 'POST') {
      const chunks = []; for await (const c of req) chunks.push(c)
      body = JSON.parse(Buffer.concat(chunks).toString() || '{}')
    }
    const out = await fn(Object.fromEntries(u.searchParams), body)
    if (req.method === 'POST') HOME.forget()
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out))
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: e.message }))
  }
}).listen(PORT, '127.0.0.1', async () => {
  try { await ensureAdmin() } catch (e) { console.error('Could not reach Supabase:', e.message) }
  console.log(`Adal Keep admin panel: http://localhost:${PORT}`)
})
