// The preview on Supabase (adal-admin/supabase/functions/tg-file/handler.js): a profile's photo or document fetched
// from Telegram by its file_id, unlocked with the agency's key, returned byte for byte (never shrunk); only the
// caller's own agency's rows; cached for a while; Telegram missing → {fallback:true}; the bot token never in an answer.
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import { makeHandler } from '../../adal-admin/supabase/functions/tg-file/handler.js'
import { encrypt } from '../src/services/tgStore.js'

const KEY = crypto.randomBytes(32).toString('base64')
const BOT = '123456:SECRET-BOT-TOKEN'
const photo = crypto.randomBytes(2 * 1024 * 1024)   // a 2 MB photo: comes back exactly
const env = { SUPABASE_URL: 'https://sb.test', SUPABASE_SERVICE_ROLE_KEY: 'service', SUPABASE_ANON_KEY: 'anon', TELEGRAM_BOT_TOKEN: BOT }
function world() {
  const w = { tg: new Map([['FILE1', encrypt(photo, KEY)]]), asked: [], storage: new Map([['ag1/7/9-passport.pdf', Buffer.from('a pdf still in storage')]]) }
  w.rows = [
    { id: 9, agency_id: 'ag1', object: 'tg:FILE1:55:-1001', mimetype: 'image/jpeg', user: 'user-a' },
    { id: 10, agency_id: 'ag1', object: 'tg:GONE:56', mimetype: 'image/jpeg', user: 'user-a' },
    { id: 11, agency_id: 'ag1', object: 'ag1/7/9-passport.pdf', mimetype: 'application/pdf', user: 'user-a' },
    { id: 12, agency_id: 'ag2', object: 'tg:FILE1:57', mimetype: 'image/jpeg', user: 'user-b' },
  ]
  w.fetch = async (url, opts = {}) => {
    w.asked.push(url)
    const u = new URL(url), h = opts.headers || {}
    if (u.pathname === '/rest/v1/keep_files') {
      const id = Number(u.searchParams.get('id').slice(3)), who = String(h.Authorization).replace('Bearer ', '')
      return Response.json(w.rows.filter(r => r.id === id && r.user === who))   // (RLS: only the caller's agency)
    }
    if (u.pathname === '/rest/v1/keep_secrets') { assert.equal(h.Authorization, 'Bearer service'); return Response.json([{ file_key: KEY }]) }
    if (u.pathname.startsWith('/storage/v1/object/keep/')) { const b = w.storage.get(u.pathname.slice(24)); return b ? new Response(b) : new Response('', { status: 404 }) }
    if (u.pathname === `/bot${BOT}/getFile`) { const id = u.searchParams.get('file_id'); return Response.json(w.tg.has(id) ? { ok: true, result: { file_path: `docs/${id}` } } : { ok: false, description: 'file not found' }) }
    if (u.pathname.startsWith(`/file/bot${BOT}/docs/`)) { const b = w.tg.get(u.pathname.split('/').pop()); return b ? new Response(b) : new Response('', { status: 404 }) }
    throw new Error(`unexpected ${url}`)
  }
  return w
}
const ask = (h, id, user = 'user-a') => h(new Request(`https://sb.test/functions/v1/tg-file?id=${id}`, { headers: { authorization: `Bearer ${user}`, apikey: 'anon' } }))

test('her photo from Telegram, byte for byte, then from the cache', async () => {
  const w = world(), h = makeHandler({ env, fetch: w.fetch })
  const r = await ask(h, 9)
  assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'image/jpeg')
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(photo))
  const n = w.asked.length
  const again = await ask(h, 9)
  assert.equal(again.headers.get('x-adal-cache'), 'hit')
  assert.ok(Buffer.from(await again.arrayBuffer()).equals(photo))
  assert.equal(w.asked.length, n + 1, 'only the rights check again, no Telegram')
})

test('another agency\'s document is never given; no sign-in: refused', async () => {
  const h = makeHandler({ env, fetch: world().fetch })
  assert.equal((await ask(h, 12, 'user-a')).status, 404)
  assert.equal((await h(new Request('https://sb.test/functions/v1/tg-file?id=9'))).status, 401)
})

test('missing in Telegram: 404 with fallback (the phone asks the PC); the token never in an answer', async () => {
  const h = makeHandler({ env, fetch: world().fetch })
  const r = await ask(h, 10)
  assert.equal(r.status, 404)
  const body = await r.json()
  assert.equal(body.fallback, true)
  assert.ok(!JSON.stringify(body).includes('SECRET'))
  const broken = makeHandler({ env, fetch: async (u) => { if (String(u).includes('api.telegram.org')) throw new Error(`fetch failed for ${u}`); return world().fetch(u, arguments[1]) } })
  const b = await (await ask(broken, 9)).json()
  assert.equal(b.fallback, true); assert.ok(!JSON.stringify(b).includes('SECRET'), JSON.stringify(b))
})

test('a document still in Supabase storage comes from there; ping answers', async () => {
  const h = makeHandler({ env, fetch: world().fetch })
  assert.equal(await (await ask(h, 11)).text(), 'a pdf still in storage')
  assert.deepEqual(await (await h(new Request('https://sb.test/functions/v1/tg-file?ping=1'))).json(), { adal_tg_file: 1 })
})
