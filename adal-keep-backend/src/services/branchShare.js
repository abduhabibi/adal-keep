/**
 * Branches: linked with one password, a profile shared with one click (2026-12-02, the owner: "make me able to add only
 * 1 password, and choose a best way to connect branches and share each other a profile… I think it is just linking
 * both branches with 1 telegram channel").
 *
 * Link: one branch makes a link password (long and random, made here: "LINK-XXXX-XXXX-XXXX-XXXX", a day, once) and
 * tells it to the other, which types it. Supabase links the two (adal-admin/supabase/keep-branch-share.sql: only its
 * SHA-256 goes there). Both keep a key made from that password (settings "branch_keys", the same on every PC of each
 * agency): it locks what they send each other; it never leaves the two agencies.
 *
 * Share: her whole profile — the text, every document and her photos as they are (never made smaller) — packed, locked
 * with the two branches' key, and sent in pieces with Adal's bot to the sender's own Telegram channel (the one its
 * backups go to). A small row in Supabase tells the other branch ("a profile for you": the pieces' ids). The other
 * branch's PC (the same bot reads any piece it sent) fetches, unlocks and takes her in with the branch merge
 * (branchMerge.js: matched by passport, nothing here overwritten, the same document never twice).
 *
 * Off: ADAL_BRANCH_SHARE=0.
 */
import crypto from 'crypto'
import http from 'http'
import fs from 'fs'
import { exportAll, exportFilePath, exportPhotoPath, startMerge, job } from './branchMerge.js'

export const branchShareOn = () => process.env.ADAL_BRANCH_SHARE !== '0'
const TG_API = () => process.env.ADAL_TELEGRAM_API || 'https://api.telegram.org'
const bot = () => process.env.TELEGRAM_BOT_TOKEN || ''   // Adal's bot: the same on every PC, so the other branch reads the pieces
const PIECE = () => Number(process.env.ADAL_BRANCH_PIECE) || 19 * 1024 * 1024   // (a bot downloads up to 20 MB a file)
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex')

// ── The two branches' keys ──────────────────────────────────────────────────
async function readSetting(db, key) {
  const row = await db('settings').where({ key }).first().catch(() => null)
  try { return JSON.parse(row?.value || '{}') || {} } catch { return {} }
}
async function writeSetting(db, key, value) {
  const now = new Date().toISOString()
  if (await db('settings').where({ key }).first()) await db('settings').where({ key }).update({ value: JSON.stringify(value), updated_at: now })
  else await db('settings').insert({ key, value: JSON.stringify(value), created_at: now, updated_at: now })
}
export const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
export const keyOf = (code) => Buffer.from(crypto.hkdfSync('sha256', cleanCode(code), 'adal-branch-share', 'v1', 32))

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'   // (no 0/O, 1/I: read out over the phone)
  const b = crypto.randomBytes(16)
  const g = Array.from(b, x => A[x % A.length]).join('')
  return `LINK-${g.slice(0, 4)}-${g.slice(4, 8)}-${g.slice(8, 12)}-${g.slice(12, 16)}`
}

/** A link password for another branch (a day, once). `rpc(name, body)`: a Supabase function as this agency. */
export async function makeCode(db, rpc) {
  const code = newCode()
  const hash = sha(cleanCode(code))
  const until = await rpc('keep_branch_code', { p_hash: hash })
  const codes = await readSetting(db, 'branch_codes'); codes[hash] = code
  await writeSetting(db, 'branch_codes', codes)
  return { code, until }
}

/** The other branch's link password typed here: linked both ways. */
export async function joinCode(db, rpc, code) {
  if (cleanCode(code).length < 16) throw Object.assign(new Error('Type the whole link password (LINK-…).'), { status: 400 })
  const r = await rpc('keep_branch_join', { p_hash: sha(cleanCode(code)) })
  if (!r?.agency) throw Object.assign(new Error(r?.error || 'Not linked.'), { status: 400 })
  const keys = await readSetting(db, 'branch_keys'); keys[r.agency] = keyOf(code).toString('base64')
  await writeSetting(db, 'branch_keys', keys)
  return { id: r.agency, name: r.name }
}

/** The linked branches (and, for a link made with one of this agency's passwords, its key from that password). */
export async function links(db, rpc) {
  const list = (await rpc('keep_branch_list', {})) || []
  const keys = await readSetting(db, 'branch_keys'), codes = await readSetting(db, 'branch_codes')
  let changed = false
  for (const l of list) {
    if (!keys[l.other_id] && codes[l.code_hash]) { keys[l.other_id] = keyOf(codes[l.code_hash]).toString('base64'); delete codes[l.code_hash]; changed = true }
  }
  if (changed) { await writeSetting(db, 'branch_keys', keys); await writeSetting(db, 'branch_codes', codes) }
  return list.map(l => ({ id: l.other_id, name: l.name, made_at: l.made_at, ready: !!keys[l.other_id] }))
}
export async function unlink(db, rpc, other) {
  await rpc('keep_branch_unlink', { p_other: other })
  const keys = await readSetting(db, 'branch_keys'); delete keys[other]; await writeSetting(db, 'branch_keys', keys)
}

// ── Her whole profile, packed ───────────────────────────────────────────────
/** { export (the branch-merge format, her alone), blobs } → one buffer. */
export async function packProfile(db, profileId) {
  const all = await exportAll(db)
  const p = all.profiles.find(x => Number(x.id) === Number(profileId))
  if (!p) throw Object.assign(new Error('That profile is not here.'), { status: 404 })
  const parts = [], blobs = []
  let off = 0
  const add = (meta, file) => {
    if (!file) return
    const b = fs.readFileSync(file)
    blobs.push({ ...meta, off, len: b.length }); parts.push(b); off += b.length
  }
  for (const f of p.fields) for (const d of f.files) add({ kind: 'file', id: d.id }, await exportFilePath(db, d.id))
  for (const col of Object.keys(p.photos || {})) add({ kind: 'photo', col }, await exportPhotoPath(db, p.id, col))
  const head = Buffer.from(JSON.stringify({ adal_branch_share: 1, name: p.full_name || '', export: { ...all, profiles: [p], brokers: all.brokers.filter(b => b.id === p.broker_id) }, blobs }))
  const len = Buffer.alloc(4); len.writeUInt32BE(head.length)
  return Buffer.concat([len, head, ...parts])
}
export function unpack(buf) {
  const n = buf.readUInt32BE(0)
  const head = JSON.parse(buf.subarray(4, 4 + n).toString())
  if (!head.adal_branch_share) throw new Error('Not a shared profile.')
  const body = buf.subarray(4 + n)
  const blob = (b) => body.subarray(b.off, b.off + b.len)
  return { ...head, file: (id) => { const b = head.blobs.find(x => x.kind === 'file' && String(x.id) === String(id)); return b ? blob(b) : null },
    photo: (col) => { const b = head.blobs.find(x => x.kind === 'photo' && x.col === col); return b ? blob(b) : null } }
}

export function lockWith(key, buf) {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([c.update(buf), c.final()])
  return Buffer.concat([Buffer.from('ADALBS1'), iv, c.getAuthTag(), body])
}
export function openWith(key, buf) {
  if (buf.subarray(0, 7).toString() !== 'ADALBS1') throw new Error('Not a shared profile piece.')
  const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(7, 19))
  d.setAuthTag(buf.subarray(19, 35))
  return Buffer.concat([d.update(buf.subarray(35)), d.final()])
}

// ── Telegram: the sender's own channel, Adal's bot ─────────────────────────
async function tg(method, body) {
  const r = await fetch(`${TG_API()}/bot${bot()}/${method}`, { method: 'POST', body, signal: AbortSignal.timeout(10 * 60_000), ...(body instanceof FormData ? {} : { headers: { 'content-type': 'application/json' } }) })
  const j = await r.json().catch(() => ({}))
  if (!j.ok) throw new Error(`Telegram: ${j.description || r.status}`)
  return j.result
}
async function sendPieces(chat, buf, label) {
  const ids = []
  for (let i = 0, n = Math.ceil(buf.length / PIECE()); i < n; i++) {
    const fd = new FormData()
    fd.append('chat_id', String(chat)); fd.append('disable_notification', 'true')
    fd.append('caption', `Adal Keep · a profile for a linked branch (locked) · ${i + 1}/${n}`)
    fd.append('document', new Blob([buf.subarray(i * PIECE(), (i + 1) * PIECE())]), `adal-branch-${label}-${i + 1}of${n}.bin`)
    ids.push((await tg('sendDocument', fd)).document.file_id)
  }
  return ids
}
async function fetchPiece(id) {
  const f = await tg('getFile', JSON.stringify({ file_id: id }))
  const r = await fetch(`${TG_API()}/file/bot${bot()}/${f.file_path}`, { signal: AbortSignal.timeout(10 * 60_000) })
  if (!r.ok) throw new Error(`Telegram download ${r.status}`)
  return Buffer.from(await r.arrayBuffer())
}

/** Her profile to a linked branch: { pieces, bytes }. `chat`: this agency's own channel (its backups' one). */
export async function shareProfile(db, rpc, { profileId, to, chat }) {
  if (!bot()) throw Object.assign(new Error('No Telegram bot on this PC (TELEGRAM_BOT_TOKEN).'), { status: 409 })
  if (!chat) throw Object.assign(new Error("Set this agency's own Telegram channel first (Settings → Backup)."), { status: 409 })
  const keys = await readSetting(db, 'branch_keys')
  if (!keys[to]) { await links(db, rpc); Object.assign(keys, await readSetting(db, 'branch_keys')) }
  if (!keys[to]) throw Object.assign(new Error('Not linked with that branch (or the link is not finished).'), { status: 409 })
  const pkg = await packProfile(db, profileId)
  const locked = lockWith(Buffer.from(keys[to], 'base64'), pkg)
  const pieces = await sendPieces(chat, locked, `p${profileId}`)
  const name = unpack(pkg).name
  await rpc('keep_branch_send', { p_to: to, p_name: name, p_pieces: pieces, p_bytes: locked.length })
  await markSent(db, profileId, to).catch(() => {})
  return { name, pieces: pieces.length, bytes: locked.length }
}

// "Sent to <branch>" on her record: settings "branch_sent" { profileId: { branchId: time } } (synced to every PC).
async function markSent(db, profileId, to) {
  const sent = await readSetting(db, 'branch_sent')
  sent[profileId] = { ...(sent[profileId] || {}), [to]: new Date().toISOString() }
  await writeSetting(db, 'branch_sent', sent)
}
/** Where she was sent: [{ id, name, at }] (names from the links; an unlinked branch keeps its time). */
export async function sentOf(db, profileId, names = {}) {
  const mine = (await readSetting(db, 'branch_sent'))[profileId] || {}
  return Object.entries(mine).map(([id, at]) => ({ id, name: names[id] || null, at })).sort((a, b) => a.at < b.at ? 1 : -1)
}

/**
 * Several girls to several linked branches (the owner, 2026-12-02: "select it and click send"): each one as the single
 * Share does, one after another, in the background. Progress: sendJob.
 */
export const sendJob = { running: false }
export function shareMany(db, rpc, { profileIds = [], to = [], chat }) {
  if (sendJob.running) throw Object.assign(new Error('Still sending the last ones — wait for them first.'), { status: 409 })
  const ids = [...new Set(profileIds.map(Number).filter(n => n > 0))], tos = [...new Set(to.map(String).filter(Boolean))]
  if (!ids.length || !tos.length) throw Object.assign(new Error('Pick at least one profile and one branch.'), { status: 400 })
  if (ids.length > 200) throw Object.assign(new Error('At most 200 profiles at a time.'), { status: 400 })
  Object.assign(sendJob, { running: true, total: ids.length * tos.length, done: 0, sent: [], errors: [], started_at: new Date().toISOString(), finished_at: null })
  const run = (async () => {
    for (const id of ids) for (const t of tos) {
      try { const r = await shareProfile(db, rpc, { profileId: id, to: t, chat }); sendJob.sent.push({ profileId: id, to: t, name: r.name }) }
      catch (e) { sendJob.errors.push({ profileId: id, to: t, error: e.message }) }
      sendJob.done++
    }
  })().finally(() => { sendJob.running = false; sendJob.finished_at = new Date().toISOString() })
  sendJob.promise = run
  return { total: sendJob.total }
}

// ── Taking in what came ─────────────────────────────────────────────────────
/** A package taken in with the branch merge, served to it from here (127.0.0.1, this process only, for the moment). */
export async function takeIn(db, pkg) {
  const u = unpack(pkg)
  const srv = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0])
    let m
    if (p === '/api/branch/export') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ ...u.export, instance: `branch-share:${u.export.instance}` })) }   // (from the other agency, never this PC: Supabase links only two different ones)
    if ((m = p.match(/^\/api\/branch\/export\/file\/(\d+)$/))) { const b = u.file(m[1]); if (b) return res.end(b) }
    if ((m = p.match(/^\/api\/branch\/export\/photo\/\d+\/(\w+)$/))) { const b = u.photo(m[1]); if (b) return res.end(b) }
    res.statusCode = 404; res.end()
  })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  try {
    for (let i = 0; job.running && i < 600; i++) await new Promise(r => setTimeout(r, 500))   // (a merge already going: after it)
    startMerge(db, `http://127.0.0.1:${srv.address().port}`)
    while (job.running) await new Promise(r => setTimeout(r, 200))
    if (job.error) throw new Error(job.error)
    return { name: u.name, added: job.added, filled: job.filled, documents: job.docs_added, same: job.docs_same, errors: job.errors.slice(0, 5) }
  } finally { srv.closeAllConnections?.(); srv.close() }
}

let busy = null
export const shareStatus = { at: 0, took: [], error: null }
/** One look at what came: each fetched, unlocked, taken in, marked taken. */
export async function receiveRound(db, rpc, { fetch: get = fetchPiece } = {}) {
  if (busy) return busy
  busy = (async () => {
    const rows = (await rpc('keep_branch_inbox', {})) || []
    if (!rows.length) return []
    let keys = await readSetting(db, 'branch_keys')
    if (rows.some(r => !keys[r.from_agency])) { await links(db, rpc); keys = await readSetting(db, 'branch_keys') }
    const took = []
    for (const r of rows) {
      if (!keys[r.from_agency]) continue
      try {
        const locked = Buffer.concat(await Promise.all((r.pieces || []).map(id => get(id))))
        const res = await takeIn(db, openWith(Buffer.from(keys[r.from_agency], 'base64'), locked))
        await rpc('keep_branch_taken', { p_id: r.id })
        took.push({ ...res, from: r.from_name })
        console.log(`[branch] ${res.name} came from ${r.from_name}: ${res.added ? 'new here' : 'matched one here'}, ${res.documents} document(s)`)
        const now = new Date().toISOString()
        await db('notifications').insert({ company_id: 1, type: 'branch_share', title: `${res.name} came from ${r.from_name || 'a linked branch'}`, body: `Shared by the linked branch: ${res.documents} document(s)${res.same ? `, ${res.same} already here` : ''}.`, created_day: now.slice(0, 10), created_at: now, updated_at: now }).catch(() => {})
      } catch (e) { shareStatus.error = `${r.name}: ${e.message}`; console.warn('[branch] not taken in:', shareStatus.error) }
    }
    Object.assign(shareStatus, { at: Date.now(), took: [...took, ...shareStatus.took].slice(0, 20) })
    return took
  })().finally(() => { busy = null })
  return busy
}

/** As this agency on Supabase (its PC's own online account). */
export async function agencyRpc(db) {
  const { cloudCall, chatConfigured } = await import('./chatCloud.js')
  if (!chatConfigured()) throw Object.assign(new Error('This PC has no online copy (Supabase).'), { status: 409 })
  return (name, body) => cloudCall(db, 'POST', `/rest/v1/rpc/${name}`, body || {})
}
let timer = null
export function startBranchShare(db, { isFollower = () => false } = {}) {
  if (!branchShareOn() || timer) return
  const tick = async () => {
    try {
      if (isFollower()) return   // (taken in once, by the agency's main PC: the others get her by their sync)
      const { cloudOn } = await import('./cloudSync.js')
      if (!(await cloudOn(db).catch(() => false))) return
      await receiveRound(db, await agencyRpc(db))
    } catch (e) { if (!/keep_branch|does not exist|404/.test(e.message)) shareStatus.error = e.message }
  }
  setTimeout(tick, 120_000)
  timer = setInterval(tick, 2 * 60_000)
}
