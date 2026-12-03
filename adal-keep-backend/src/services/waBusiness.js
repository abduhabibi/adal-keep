/**
 * waBusiness.js — the official WhatsApp Business (Cloud API) as an OPTIONAL sender for CVs (2026-12-03). Off by default.
 *
 * The same "transport" shape the other senders have (services/waSend.js): { key, label, send(chatId, { path, name, mime, caption, asFile }) → message id },
 * so the agents' CV send (record, history, retry) works unchanged through it. The agency's own WhatsApp (whatsapp-web) stays the default.
 *
 * Settings → WhatsApp Business: on/off, the phone number id, the access token (kept SEALED with the account vault's key, like the sites' passwords;
 * never sent back to a page: a page only sees "set"), the Graph API version. Business-initiated messages to someone who has not written first need an
 * approved template in Meta's rules; a document with a caption goes only inside the 24-hour window or to a number that wrote — Meta's answer for
 * a refused message is shown as it is (the record keeps it), nothing is retried by itself.
 * Off: ADAL_WA_BUSINESS=0 (hard off, whatever the settings say). Without a setting nothing here ever runs.
 */
import fs from 'fs'
import path from 'path'
import { seal, open } from './accountVault.js'

export const businessAllowed = () => process.env.ADAL_WA_BUSINESS !== '0'
const KEY = 'wa_business'
export const API = () => process.env.ADAL_WA_BUSINESS_API || 'https://graph.facebook.com'

async function read(db) { const r = await db('settings').where({ key: KEY }).first().catch(() => null); try { return JSON.parse(r?.value || '{}') || {} } catch { return {} } }
async function write(db, v) {
  const now = new Date().toISOString()
  if (await db('settings').where({ key: KEY }).first()) await db('settings').where({ key: KEY }).update({ value: JSON.stringify(v), updated_at: now })
  else await db('settings').insert({ key: KEY, value: JSON.stringify(v), created_at: now, updated_at: now })
}

/** What a page may see: never the token. */
export async function publicConfig(db) {
  const c = await read(db)
  return { allowed: businessAllowed(), enabled: !!c.enabled && businessAllowed(), phone_number_id: c.phone_number_id || '', version: c.version || 'v21.0', token_set: !!c.token }
}
export async function setConfig(db, { enabled, phone_number_id, token, version } = {}) {
  const c = await read(db)
  if (enabled !== undefined) c.enabled = !!enabled
  if (phone_number_id !== undefined) c.phone_number_id = String(phone_number_id).replace(/\D/g, '').slice(0, 24)
  if (version !== undefined) c.version = /^v\d+\.\d+$/.test(String(version)) ? String(version) : 'v21.0'
  if (token !== undefined && String(token).trim()) c.token = seal(String(token).trim())   // sealed in the vault's way
  if (c.enabled && (!c.phone_number_id || !c.token)) throw Object.assign(new Error('Set the phone number id and the access token first.'), { status: 400 })
  await write(db, c)
  return publicConfig(db)
}
export async function secret(db) { const c = await read(db); return { ...c, token: open(c.token || '') } }

const digits = (s) => String(s || '').replace(/@.*$/, '').replace(/\D/g, '')
async function graph(f, url, token, init = {}) {
  const r = await f(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) }, signal: AbortSignal.timeout(60_000) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(`WhatsApp Business: ${j?.error?.message || `HTTP ${r.status}`}${j?.error?.code ? ` (code ${j.error.code})` : ''}`), { status: r.status, stop: r.status === 401 || r.status === 403 || j?.error?.code === 130429 })
  return j
}

/** The transport for waSend.js. `f` is fetch (tests give a mock). */
export async function businessTransport(db, { f = fetch } = {}) {
  const c = await secret(db)
  if (!businessAllowed() || !c.enabled || !c.phone_number_id || !c.token) throw Object.assign(new Error('WhatsApp Business is not switched on.'), { status: 409 })
  const base = `${API()}/${c.version || 'v21.0'}/${c.phone_number_id}`
  return {
    key: 'business', label: 'WhatsApp Business',
    async send(chatId, file) {
      const to = digits(chatId)
      if (to.length < 8) throw new Error('The agent has no WhatsApp number.')
      const buf = fs.readFileSync(file.path)   // as it is: nothing resized or recompressed
      const form = new FormData()
      form.append('messaging_product', 'whatsapp'); form.append('type', file.mime || 'application/octet-stream')
      form.append('file', new Blob([buf], { type: file.mime || 'application/octet-stream' }), file.name || path.basename(file.path))
      const up = await graph(f, `${base}/media`, c.token, { method: 'POST', body: form })
      const kind = /^video\//.test(file.mime || '') && file.asFile === false ? 'video' : /^image\//.test(file.mime || '') && file.asFile === false ? 'image' : 'document'
      const body = { messaging_product: 'whatsapp', to, type: kind, [kind]: { id: up.id, ...(file.caption ? { caption: String(file.caption).slice(0, 1000) } : {}), ...(kind === 'document' ? { filename: file.name || path.basename(file.path) } : {}) } }
      const sent = await graph(f, `${base}/messages`, c.token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      return sent?.messages?.[0]?.id || ''
    },
  }
}

/** A check that the number id and the token work (Meta's own answer): { ok, number }. */
export async function testConnection(db, { f = fetch } = {}) {
  const c = await secret(db)
  if (!c.phone_number_id || !c.token) throw Object.assign(new Error('Set the phone number id and the access token first.'), { status: 400 })
  const j = await graph(f, `${API()}/${c.version || 'v21.0'}/${c.phone_number_id}?fields=display_phone_number,verified_name`, c.token)
  return { ok: true, number: j.display_phone_number || '', name: j.verified_name || '' }
}
