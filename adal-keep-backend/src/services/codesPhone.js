/**
 * codesPhone.js — ONE phone is the agency's "codes phone" (2026-12-03, owner: "ready for the owner to pick one phone: the phone app forwards the
 * incoming OTP SMS of that agency to every PC").
 *
 * The phone app tells its own id with each code (the device id of its online account). While no phone is picked every phone's codes are taken as
 * before and each phone that sends one is remembered ("seen"), so Settings can offer them. Once one is picked, a code from another phone is
 * ignored and said so (two phones forwarding the same SIM would show every code twice). The pick is a setting that goes to every PC with the settings.
 * A phone of the older app (no id) is taken only while none is picked. Off: ADAL_CODES_PHONE=0 (every phone's codes, as before).
 */
export const codesPhoneOn = () => process.env.ADAL_CODES_PHONE !== '0'
const PICK = 'codes_phone', SEEN = 'codes_phones_seen'

async function read(db, key) { const r = await db('settings').where({ key }).first().catch(() => null); try { return JSON.parse(r?.value || 'null') } catch { return null } }
async function write(db, key, v) {
  const now = new Date().toISOString()
  if (await db('settings').where({ key }).first()) await db('settings').where({ key }).update({ value: JSON.stringify(v), updated_at: now })
  else await db('settings').insert({ key, value: JSON.stringify(v), created_at: now, updated_at: now })
}

export async function current(db) { return (await read(db, PICK)) || null }

/** The phones that sent a code lately (id, name, last time), newest first. */
export async function seenPhones(db) {
  const s = (await read(db, SEEN)) || {}
  return Object.entries(s).map(([device, v]) => ({ device, name: v.name || '', at: v.at })).sort((a, b) => String(b.at).localeCompare(String(a.at)))
}
async function noteSeen(db, device, name) {
  const s = (await read(db, SEEN)) || {}
  s[device] = { name: name || s[device]?.name || '', at: new Date().toISOString() }
  for (const k of Object.keys(s).slice(0, -20)) delete s[k]
  await write(db, SEEN, s)
}

/** Is a code from this phone taken? { ok, why }. Remembers the phone. */
export async function accepts(db, { device = '', name = '' } = {}) {
  if (!codesPhoneOn()) return { ok: true }
  const dev = String(device || '').slice(0, 80)
  if (dev) await noteSeen(db, dev, String(name || '').slice(0, 60)).catch(() => {})
  const pick = await current(db)
  if (!pick) return { ok: true }
  if (dev && dev === pick.device) return { ok: true }
  return { ok: false, why: `Another phone is this agency's codes phone${pick.name ? ` (${pick.name})` : ''}.` }
}
export async function pick(db, { device, name = '' } = {}) {
  if (!codesPhoneOn()) throw Object.assign(new Error('The codes phone is off on this PC.'), { status: 404 })
  const dev = String(device || '').trim().slice(0, 80)
  if (!dev) throw Object.assign(new Error('Which phone?'), { status: 400 })
  const v = { device: dev, name: String(name || '').slice(0, 60), at: new Date().toISOString() }
  await write(db, PICK, v)
  return v
}
export async function clear(db) { await db('settings').where({ key: PICK }).del(); return { ok: true } }
