/**
 * tg-file — a document or photo of a profile, opened on Supabase from the agency's Telegram channel (2026-12-03, the
 * owner: "any time I choose a profile in my phone, the supabase will immediately fetch the specific photo and every
 * field of the profile from telegram and just preview it fast").
 *
 *   GET /functions/v1/tg-file?id=<keep_files id>   (the phone's own sign-in: Authorization + apikey)
 *   GET /functions/v1/tg-file?ping=1               → {"adal_tg_file":1} (the PCs look: then the token leaves the phones)
 *
 *   1. The row is read with the CALLER's sign-in: the database's own rules (RLS) show only its agency's documents.
 *   2. "tg:<file_id>:<message_id>[:<chat>]": Telegram getFile, then the download, with the bot token, which only this
 *      function holds (a secret of the function, TELEGRAM_BOT_TOKEN) — never the phone.
 *   3. Unlocked with the agency's file key (keep_secrets, read with the service key) and returned as it was: full
 *      quality, never made smaller. A row still in Supabase storage is returned from there.
 *   4. Kept here for 10 minutes (up to 150 MB): the same picture again comes at once.
 *   Telegram not answering or the file gone there: 502 / 404 with {fallback:true} — the phone then asks the PC.
 */
const TTL = 10 * 60 * 1000, CAP = 150 * 1024 * 1024
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'GET, OPTIONS' }
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

export function makeHandler({ env, fetch: get = fetch, now = () => Date.now() }) {
  const URL_ = String(env.SUPABASE_URL || '').replace(/\/+$/, ''), SERVICE = env.SUPABASE_SERVICE_ROLE_KEY, BOT = env.TELEGRAM_BOT_TOKEN
  const cache = new Map()   // id → { bytes, type, at }
  let held = 0
  const keep = (id, bytes, type) => {
    for (const [k, v] of cache) if (now() - v.at > TTL || held + bytes.length > CAP) { held -= v.bytes.length; cache.delete(k) } else break
    if (bytes.length <= CAP) { cache.set(id, { bytes, type, at: now() }); held += bytes.length }
  }
  const unlock = async (buf, keyB64) => {
    if (buf[0] !== 65 || buf[1] !== 75 || buf[2] !== 49) throw new Error('not an Adal Keep file')   // "AK1"
    const raw = Uint8Array.from(atob(keyB64), c => c.charCodeAt(0))
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
    const iv = buf.slice(3, 15), tag = buf.slice(15, 31), data = buf.slice(31)
    const joined = new Uint8Array(data.length + tag.length); joined.set(data); joined.set(tag, data.length)
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, joined))
  }
  return async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
    const q = new URL(req.url).searchParams
    if (q.get('ping')) return json(200, { adal_tg_file: 1 })
    const id = Number(q.get('id'))
    if (!Number.isSafeInteger(id)) return json(400, { error: 'id' })
    const auth = req.headers.get('authorization') || ''
    if (!/^Bearer \S+$/.test(auth)) return json(401, { error: 'sign in' })
    // 1. With the caller's own sign-in: only its agency's rows are there.
    const rows = await get(`${URL_}/rest/v1/keep_files?id=eq.${id}&select=agency_id,object,mimetype&limit=1`, { headers: { apikey: req.headers.get('apikey') || env.SUPABASE_ANON_KEY || '', Authorization: auth } }).then(r => r.ok ? r.json() : []).catch(() => [])
    const row = rows?.[0]
    if (!row?.object) return json(404, { error: 'not found', fallback: true })
    const hit = cache.get(`${row.agency_id}:${id}`)
    if (hit && now() - hit.at < TTL) return new Response(hit.bytes, { headers: { ...cors, 'Content-Type': hit.type, 'Cache-Control': 'private, max-age=3600', 'X-Adal-Cache': 'hit' } })
    const svc = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` }
    let bytes
    try {
      if (!row.object.startsWith('tg:')) {
        // Still in Supabase storage (not moved yet).
        const r = await get(`${URL_}/storage/v1/object/keep/${row.object}`, { headers: svc })
        if (!r.ok) return json(404, { error: 'not in storage', fallback: true })
        bytes = new Uint8Array(await r.arrayBuffer())
      } else {
        const fileId = row.object.split(':')[1]
        const sec = await get(`${URL_}/rest/v1/keep_secrets?agency_id=eq.${row.agency_id}&select=file_key`, { headers: svc }).then(r => r.json())
        if (!sec?.[0]?.file_key) return json(500, { error: 'no key for this agency' })
        const f = await get(`https://api.telegram.org/bot${BOT}/getFile?file_id=${encodeURIComponent(fileId)}`).then(r => r.json())
        if (!f?.ok) return json(404, { error: 'not in Telegram', fallback: true })
        const r = await get(`https://api.telegram.org/file/bot${BOT}/${f.result.file_path}`)
        if (!r.ok) return json(502, { error: 'Telegram download', fallback: true })
        bytes = await unlock(new Uint8Array(await r.arrayBuffer()), sec[0].file_key)
      }
    } catch (e) { return json(502, { error: String(e?.message || e).replace(BOT || '\u0000', '…').slice(0, 120), fallback: true }) }
    const type = row.mimetype || 'application/octet-stream'
    keep(`${row.agency_id}:${id}`, bytes, type)
    return new Response(bytes, { headers: { ...cors, 'Content-Type': type, 'Cache-Control': 'private, max-age=3600' } })
  }
}
