#!/usr/bin/env node
/**
 * Moves the profiles' documents and photos out of Supabase storage into Telegram (tgFilesMove.mjs), each one deleted
 * from storage only once it is proven there. Keys from adal-admin/.env (SUPABASE_URL, SUPABASE_SERVICE_KEY) and
 * adal-keep-backend/.env (TELEGRAM_BOT_TOKEN, TELEGRAM_STORAGE_CHAT) — never printed.
 *
 *   node adal-admin/scripts/tg-files-move.mjs --measure            sizes per bucket and agency, nothing changed
 *   node adal-admin/scripts/tg-files-move.mjs --dry-run            what it would move
 *   node adal-admin/scripts/tg-files-move.mjs [--minutes 9] [--agency <uuid>]
 * Every deleted path: docs/review/aisha-supabase-deleted.txt (time, bytes, sha256, path, where in Telegram).
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { moveAll } from '../tgFilesMove.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MAIN = process.env.ADAL_MAIN_CHECKOUT || path.resolve(HERE, '../..')
const envOf = (f) => { const e = {}; try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { const m = /^\s*([A-Z_]+)\s*=\s*(.*)$/.exec(l); if (m) e[m[1]] = m[2].replace(/^['"]|['"]$/g, '') } } catch {} return e }
const admin = envOf(path.join(MAIN, 'adal-admin/.env')), back = envOf(path.join(MAIN, 'adal-keep-backend/.env'))
const URL_ = String(admin.SUPABASE_URL || '').replace(/\/+$/, ''), KEY = admin.SUPABASE_SERVICE_KEY, BOT = back.TELEGRAM_BOT_TOKEN, SHARED = back.TELEGRAM_STORAGE_CHAT
if (!URL_ || !KEY || !BOT || !SHARED) { console.error('Needs adal-admin/.env (SUPABASE_URL, SUPABASE_SERVICE_KEY) and adal-keep-backend/.env (TELEGRAM_BOT_TOKEN, TELEGRAM_STORAGE_CHAT).'); process.exit(1) }
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null }
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` }
const hide = (s) => String(s).split(BOT).join('…').split(KEY).join('…')

async function sb(method, p, body, extra = {}, raw = false) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(URL_ + p, { method, headers: { ...H, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(120000) })
      if (!r.ok) throw new Error(`${method} ${p.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 120)}`)
      if (raw) return Buffer.from(await r.arrayBuffer())
      const t = await r.text(); return t ? JSON.parse(t) : null
    } catch (e) { if (i >= 3 || /: 4\d\d /.test(e.message)) throw new Error(hide(e.message)); await new Promise(r => setTimeout(r, 1500 * (i + 1))) }
  }
}
async function list(bucket) {
  const out = [], queue = ['']
  let active = 0
  await new Promise((done, fail) => {
    const next = () => {
      if (!queue.length && !active) return done()
      while (active < 8 && queue.length) {
        const prefix = queue.shift(); active++
        ;(async () => { for (let off = 0; ; off += 1000) { const items = await sb('POST', `/storage/v1/object/list/${bucket}`, { prefix, limit: 1000, offset: off }); for (const it of items) { const p = prefix ? `${prefix}/${it.name}` : it.name; if (it.id === null) queue.push(p); else out.push({ path: p, size: it.metadata?.size || 0 }) } if (items.length < 1000) break } })()
          .then(() => { active--; next() }, fail)
      }
    }
    next()
  })
  return out
}
async function bot(method, body) {
  for (let i = 0; ; i++) {
    const r = await fetch(`https://api.telegram.org/bot${BOT}/${method}`, body instanceof FormData ? { method: 'POST', body } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (j.ok) return j.result
    if (j.parameters?.retry_after && i < 8) { await new Promise(res => setTimeout(res, (j.parameters.retry_after + 1) * 1000)); continue }
    throw new Error(`Telegram ${method}: ${hide(j.description || r.status)}`)
  }
}
const tg = {
  send: async (chat, buf, name) => { const fd = new FormData(); fd.append('chat_id', chat); fd.append('disable_notification', 'true'); fd.append('document', new Blob([buf]), `${String(name).replace(/[^\w.\-]+/g, '_').slice(-60)}.ak`); const m = await bot('sendDocument', fd); return { file_id: m.document.file_id, message_id: m.message_id } },
  fetch: async (fileId) => { const f = await bot('getFile', { file_id: fileId }); const r = await fetch(`https://api.telegram.org/file/bot${BOT}/${f.file_path}`); if (!r.ok) throw new Error(`Telegram download ${r.status}`); return Buffer.from(await r.arrayBuffer()) },
}
const mb = (n) => (n / 1048576).toFixed(1)

if (process.argv.includes('--measure')) {
  let total = 0
  for (const b of await sb('GET', '/storage/v1/bucket')) {
    const l = await list(b.id); const s = l.reduce((a, x) => a + x.size, 0); total += s
    const per = {}; for (const x of l) { const k = x.path.split('/')[0]; per[k] = (per[k] || 0) + x.size }
    console.log(`${b.id}: ${l.length} files, ${mb(s)} MB${b.id === 'keep' || b.id === 'chat' ? '  (' + Object.entries(per).sort((a, c) => c[1] - a[1]).map(([k, v]) => `${k.slice(0, 8)} ${mb(v)}`).join(', ') + ')' : ''}`)
  }
  console.log(`TOTAL storage: ${mb(total)} MB`)
  process.exit(0)
}
const LOG = path.join(HERE, '../../docs/review/aisha-supabase-deleted.txt')
if (!fs.existsSync(LOG)) fs.writeFileSync(LOG, '# Deleted from Supabase storage after the same file was proven in Telegram (same size and SHA-256, read back).\n# time\tbytes\tsha256\tpath (bucket keep)\twhere in Telegram\n')
// Adal's own account (agencies.is_admin): keeps the key and rows of an account whose sign-in is gone.
const owner = (await sb('GET', '/rest/v1/agencies?is_admin=eq.true&select=id&limit=1'))?.[0]?.id || null
const r = await moveAll({
  sharedChat: SHARED, tg, owner,
  storage: { list: () => list('keep'), get: (p) => sb('GET', `/storage/v1/object/keep/${p}`, undefined, {}, true), del: (p) => sb('DELETE', '/storage/v1/object/keep', { prefixes: [p] }) },
  rest: (m, p, body) => sb(m, `/rest/v1/${p}`, body, m === 'POST' && p.startsWith('keep_meta') ? { Prefer: 'resolution=merge-duplicates,return=minimal' } : m !== 'GET' ? { Prefer: 'return=minimal' } : {}),
  log: (line) => fs.appendFileSync(LOG, line + '\n'),
}, { minutes: Number(arg('--minutes')) || 9, dryRun: process.argv.includes('--dry-run'), agencies: arg('--agency') ? [arg('--agency')] : null })
console.log(`moved ${r.moved}, already proven ${r.verified}, deleted ${r.deleted.length} (${mb(r.bytes)} MB), left for the next run ${r.left}, not moved ${r.skipped.length}, failed ${r.failed.length}`)
const why = {}; for (const s of [...r.skipped, ...r.failed]) why[s.why] = (why[s.why] || 0) + 1
for (const [k, n] of Object.entries(why)) console.log(`   ${n} × ${k}`)
