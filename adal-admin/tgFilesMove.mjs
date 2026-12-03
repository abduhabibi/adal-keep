/**
 * tgFilesMove.mjs — Supabase keeps text and numbers; the files live in Telegram (2026-12-03, the owner: "delete all
 * except the text and number that will be used to navigate through the telegram channel and get what we want").
 *
 * For every profile document or photo still in Supabase storage (bucket "keep", <agency>/<profile>/<id>-<name>):
 *   1. it must be in Telegram, exactly: the Telegram copy its row names is downloaded and unlocked, and must have the
 *      same size and SHA-256 as the file in storage; when there is none (or another one), this exact file is locked
 *      with the agency's own key (keep_secrets; made when it has none) and sent to the agency's own channel (its
 *      backups', keep_meta "/_backup".channel), else Adal's storage chat — then downloaded again and compared;
 *   2. where it is goes into a small row (keep_meta "/_tg/<path>": file_id, message, channel, size, sha256) and into
 *      its keep_files row when that row named this storage file (the phones and the preview then open it from Telegram);
 *   3. only then the file in storage is deleted, and its path written to the log.
 * Never deleted: anything not proven in Telegram, anything that is not a profile's document (backups, support logs),
 * a file over Telegram's 20 MB download limit. Each run stops by itself after `minutes` and goes on where it stopped
 * the next time (a moved file is no longer in storage). Off: ADAL_TG_FILES=0 (nothing moved).
 */
import crypto from 'crypto'
import { encrypt, decrypt } from '../adal-keep-backend/src/services/tgStore.js'

export const TG_MAX = 20 * 1024 * 1024 - 64   // the Bot API download limit (getFile), less the lock's few bytes
const DOC = /^([0-9a-f-]{36})\/(-?\d+)\/(-?\d+)-[^/]+$/
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')

/**
 * deps: storage { list() → [{path,size}], get(path) → Buffer, del(path) }, rest(method, path, body) → json, owner (Adal's account),
 *       tg { send(chat, buf, name) → {file_id, message_id}, fetch(file_id) → Buffer }, sharedChat, log(line), now()
 */
export async function moveAll(deps, { minutes = 9, dryRun = false, agencies = null } = {}) {
  const { storage, rest, tg, sharedChat, log = () => {}, now = () => Date.now() } = deps
  const out = { moved: 0, verified: 0, deleted: [], bytes: 0, skipped: [], failed: [], left: 0 }
  if (process.env.ADAL_TG_FILES === '0') return { ...out, off: true }
  const end = now() + minutes * 60_000
  const files = (await storage.list()).filter(f => !agencies || agencies.includes(f.path.split('/')[0]))
  const byAgency = new Map()
  for (const f of files) {
    if (!DOC.test(f.path)) { out.skipped.push({ path: f.path, why: 'not a profile document' }); continue }
    if (f.size > TG_MAX) { out.skipped.push({ path: f.path, why: 'over Telegram\'s 20 MB download limit' }); continue }
    const ag = f.path.split('/')[0]
    if (!byAgency.has(ag)) byAgency.set(ag, [])
    byAgency.get(ag).push(f)
  }
  const keyOf = async (ag) => {
    let key = (await rest('GET', `keep_secrets?agency_id=eq.${ag}&select=file_key`))?.[0]?.file_key
    if (!key) {
      key = crypto.randomBytes(32).toString('base64')
      await rest('POST', 'keep_secrets', { agency_id: ag, file_key: key, live: crypto.randomBytes(18).toString('base64url') })
    }
    return key
  }
  for (const [ag, list] of byAgency) {
    // The agency's key (made once, as its PC would) and its channel. An account that no longer exists (its sign-in
    // gone, so nothing can be kept under its id): Adal's own account keeps the key and the rows (deps.owner), its
    // rows named "/_tg/<that account>/…".
    let key, metaAg = ag, metaKey = (p) => `/_tg/${p.slice(ag.length + 1)}`
    try { key = await keyOf(ag) } catch (e) {
      if (!deps.owner || !/23503|not present/.test(e.message)) { for (const f of list) out.failed.push({ path: f.path, why: `no key for the agency (${e.message})` }); continue }
      key = await keyOf(deps.owner); metaAg = deps.owner; metaKey = (p) => `/_tg/${p}`
    }
    const own = (await rest('GET', `keep_meta?agency_id=eq.${ag}&key=eq.%2F_backup&select=data`).catch(() => []))?.[0]?.data?.channel?.id
    let chat = own ? String(own) : sharedChat
    const rows = await rest('GET', `keep_files?agency_id=eq.${ag}&select=id,object`).catch(() => []) || []
    const rowOf = new Map(rows.map(r => [String(r.id), r]))
    for (const f of list) {
      if (now() > end) { out.left++; continue }
      try {
        const buf = await storage.get(f.path)
        const want = sha(buf)
        const id = DOC.exec(f.path)[3]
        const row = rowOf.get(id)
        // 1. In Telegram already, exactly this file?
        let object = null
        if (row?.object?.startsWith('tg:')) {
          try { const back = decrypt(await tg.fetch(row.object.split(':')[1]), key); if (back.length === buf.length && sha(back) === want) { object = row.object; out.verified++ } } catch {}
        }
        if (!object) {
          if (dryRun) { out.moved++; continue }
          let m
          try { m = await tg.send(chat, encrypt(buf, key), `${id}-${f.path.split('/').pop()}`) }
          catch (e) { if (chat === sharedChat || !sharedChat) throw e; chat = sharedChat; m = await tg.send(chat, encrypt(buf, key), `${id}-${f.path.split('/').pop()}`) }   // (the bot not in its own channel: Adal's storage chat)
          const back = decrypt(await tg.fetch(m.file_id), key)
          if (back.length !== buf.length || sha(back) !== want) throw new Error('the copy read back from Telegram is not the same')
          object = `tg:${m.file_id}:${m.message_id}${chat !== sharedChat ? `:${chat}` : ''}`
          out.moved++
        }
        if (dryRun) continue
        // 2. Where it is: a small row of text and numbers, and its keep_files row when that named this file.
        const p = object.split(':')
        await rest('POST', 'keep_meta?on_conflict=agency_id,key', [{ agency_id: metaAg, key: metaKey(f.path), data: { file_id: p[1], message_id: Number(p[2]), chat: p[3] || sharedChat, size: buf.length, sha256: want, from: f.path, at: new Date(now()).toISOString() }, updated_at: new Date(now()).toISOString() }])
        if (row && row.object === f.path) await rest('PATCH', `keep_files?agency_id=eq.${ag}&id=eq.${id}`, { object })
        // 3. Only now: gone from storage.
        await storage.del(f.path)
        out.deleted.push(f.path); out.bytes += f.size
        log(`${new Date(now()).toISOString()}\t${f.size}\t${want}\t${f.path}\t${object.split(':').slice(0, 3).join(':')}${p[3] ? ` (channel ${p[3]})` : ''}`)
      } catch (e) { out.failed.push({ path: f.path, why: String(e.message || e).slice(0, 160) }) }
    }
  }
  return out
}
