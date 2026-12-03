/**
 * girlSms.js — an SMS to the girl, in Amharic, when her status changes (2026-12-03). OFF by default.
 *
 * The SMS is sent by the agency's PHONE (its SIM): the PC only queues it; the phone app asks for the next one (GET /api/girl-sms/next), sends it with
 * Android's SmsManager and tells how it went (POST /api/girl-sms/:id/result). Nothing is sent from a PC, nothing by a robot.
 *  - Switched on in Settings (settings 'girl_sms' { enabled }) and not hard-off (ADAL_GIRL_SMS=0).
 *  - Only for the stages that have a text below (Amharic), only once per girl and stage, only to a girl with an Ethiopian mobile number (09… / +2519…).
 *  - A per-girl opt-out (the toggle on her page): none is ever queued for her; the log says "opted out".
 *  - A log of every message: who, which stage, the text, queued / sending / sent / failed and the reason (the last 500).
 *  - A message taken by a phone and not answered in 10 minutes goes back to waiting (once); a failed one is not retried by itself.
 */
export const girlSmsAllowed = () => process.env.ADAL_GIRL_SMS !== '0'

// Stage (uppercase, as Musaned writes it) → the words. {name} is her first name.
export const TEXTS = {
  'EPRO APPROVAL': 'ሰላም {name}፣ ተመርጠዋል! ቀጣዩን ደረጃ ኤጀንሲው ያሳውቅዎታል።',
  'EPRO APPROVED': 'ሰላም {name}፣ ኮንትራትዎ ጸድቋል። ኤጀንሲው ቀጣዩን ደረጃ ያሳውቅዎታል።',
  'SENT TO SAUDI EMBASSY': 'ሰላም {name}፣ ሰነዶችዎ ወደ ሳዑዲ ኤምባሲ ተልከዋል።',
  'VISA ISSUED': 'ሰላም {name}፣ ቪዛዎ ወጥቷል! እባክዎ ኤጀንሲውን ያነጋግሩ።',
  'ARRIVED KSA': 'ሰላም {name}፣ በሰላም መድረስዎን አረጋግጠናል። መልካም ሥራ!',
}
const LEASE_MS = 10 * 60e3
const KEEP = 500

async function read(db, key, d) { const r = await db('settings').where({ key }).first().catch(() => null); try { return r?.value ? JSON.parse(r.value) : d } catch { return d } }
async function write(db, key, v) {
  const now = new Date().toISOString()
  if (await db('settings').where({ key }).first()) await db('settings').where({ key }).update({ value: JSON.stringify(v), updated_at: now })
  else await db('settings').insert({ key, value: JSON.stringify(v), created_at: now, updated_at: now })
}

export async function settings(db) { const s = await read(db, 'girl_sms', {}); return { allowed: girlSmsAllowed(), enabled: !!s.enabled && girlSmsAllowed() } }
export async function setEnabled(db, on) { await write(db, 'girl_sms', { enabled: !!on }); return settings(db) }

export const mobileOf = (raw) => { const d = String(raw || '').replace(/\D/g, ''); const m = /^(?:251|0)?(9\d{8})$/.exec(d); return m ? `+251${m[1]}` : '' }
export async function optedOut(db, id) { return ((await read(db, 'girl_sms_optout', [])) || []).includes(Number(id)) }
export async function setOptOut(db, id, out) {
  const l = new Set((await read(db, 'girl_sms_optout', [])) || []); out ? l.add(Number(id)) : l.delete(Number(id))
  await write(db, 'girl_sms_optout', [...l]); return { profile_id: Number(id), out: !!out }
}

async function queue(db) { return read(db, 'girl_sms_queue', []) }
const trim = (q) => q.length > KEEP ? q.slice(-KEEP) : q

/** A status changed: queue her SMS if every rule allows it. → the entry, or { skipped: why }. */
export async function onStage(db, p, stage, { now = Date.now() } = {}) {
  if (!(await settings(db)).enabled) return { skipped: 'off' }
  const key = String(stage || '').trim().toUpperCase()
  const text = TEXTS[key]
  if (!text) return { skipped: 'no text for this stage' }
  const q = await queue(db)
  if (q.some(e => e.profile_id === p.id && e.stage === key)) return { skipped: 'already queued or sent for this stage' }
  const entry = { id: now * 1000 + (q.length % 1000), profile_id: p.id, name: p.full_name || '', stage: key, at: new Date(now).toISOString(), status: 'queued' }
  const to = mobileOf(p.phone_number)
  if (await optedOut(db, p.id)) Object.assign(entry, { status: 'skipped', error: 'opted out' })
  else if (!to) Object.assign(entry, { status: 'skipped', error: 'no Ethiopian mobile number' })
  else Object.assign(entry, { to, text: text.replace('{name}', (p.first_name || String(p.full_name || '').split(/\s+/)[0] || '').trim()) })
  q.push(entry); await write(db, 'girl_sms_queue', trim(q))
  return entry
}

/** The phone asks for the next one (it sends it). Marks it "sending" with a 10-minute lease. */
export async function next(db, { now = Date.now() } = {}) {
  if (!(await settings(db)).enabled) return null
  const q = await queue(db)
  for (const e of q) if (e.status === 'sending' && now - Date.parse(e.taken_at) > LEASE_MS) { e.status = e.retried ? 'failed' : 'queued'; e.retried = true; if (e.status === 'failed') e.error = 'the phone did not answer' }
  const e = q.find(x => x.status === 'queued')
  if (!e) { await write(db, 'girl_sms_queue', q); return null }
  // Re-checked at the moment of sending: switched off or opted out since it was queued.
  if (await optedOut(db, e.profile_id)) { e.status = 'skipped'; e.error = 'opted out'; await write(db, 'girl_sms_queue', q); return next(db, { now }) }
  e.status = 'sending'; e.taken_at = new Date(now).toISOString()
  await write(db, 'girl_sms_queue', q)
  return { id: e.id, to: e.to, text: e.text }
}
export async function result(db, id, { ok, error = '' } = {}, { now = Date.now() } = {}) {
  const q = await queue(db); const e = q.find(x => x.id === Number(id))
  if (!e) throw Object.assign(new Error('No such message.'), { status: 404 })
  Object.assign(e, ok ? { status: 'sent', sent_at: new Date(now).toISOString(), error: undefined } : { status: 'failed', error: String(error || 'the phone could not send it').slice(0, 200) })
  await write(db, 'girl_sms_queue', q); return { id: e.id, status: e.status }
}
export async function log(db, limit = 100) { return (await queue(db)).slice(-Math.min(500, limit)).reverse().map(({ text, ...e }) => ({ ...e, chars: String(text || '').length, text })) }
