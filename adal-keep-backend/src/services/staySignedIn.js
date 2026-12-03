/**
 * staySignedIn.js — an employee stays signed in on a PC until they press Logout (the owner, 2026-12-03: "it is logging
 * me out when I restart the PC, from my employee name, make it permanent until I click logout").
 *
 * The window kept who is signed in only in its own browser storage. After a restart the window can open at another
 * address (the launcher's door 127.0.0.1:47802 is not up yet → localhost:4000; the person's default browser; the
 * Firefox fallback): another storage, nobody signed in. Now the PC itself remembers it, per window kind, in
 * data/signed-in.json — this PC's own (not copied to the agency's other PCs, unlike the settings table), surviving
 * restarts and updates — and a window with nobody signed in asks it (GET /api/employees/still-signed-in).
 *   'this-pc'      a window on this PC itself (127.0.0.1, nothing forwarded)
 *   'pc:<id>'      another office PC let in (PC access gate), by its access record
 * Phones keep their own sign-in (routes/phoneStaff.js). Logout forgets it (device-logout).
 * Off: ADAL_STAY_SIGNED_IN=0 (the window's own storage only, as before).
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

export const stayOn = () => process.env.ADAL_STAY_SIGNED_IN !== '0'
const FILE = () => process.env.ADAL_SIGNED_IN_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'signed-in.json')
const read = () => { try { const o = JSON.parse(fs.readFileSync(FILE(), 'utf8')); return o && typeof o === 'object' ? o : {} } catch { return {} } }
function write(o) {
  try {
    fs.mkdirSync(path.dirname(FILE()), { recursive: true })
    fs.writeFileSync(FILE() + '.new', JSON.stringify(o, null, 1))
    fs.renameSync(FILE() + '.new', FILE())
  } catch (e) { console.warn('[signed in] not kept:', e.message) }
}

const h = (req, k) => req.headers?.[k]
/** Which window this is: 'this-pc', 'pc:<id>', or null (a phone, the online copy: not here). */
export function whoOf(req) {
  if (h(req, 'x-adal-phone') || /AdalKeepPhone/.test(String(h(req, 'user-agent') || ''))) return null
  if (req.pcAccess?.id) return `pc:${req.pcAccess.id}`
  const ip = String(req.socket?.remoteAddress || '')
  const local = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'
  const forwarded = ['x-adal-cloud', 'x-forwarded-for', 'forwarded', 'x-real-ip', 'x-adal-pc'].some(k => h(req, k) !== undefined)
  return local && !forwarded ? 'this-pc' : null
}

export function remember(req, user) {
  const who = whoOf(req)
  if (!stayOn() || !who || !user?.id) return
  const all = read(); all[who] = { id: Number(user.id), at: new Date().toISOString() }; write(all)
}
export function forget(req) {
  const who = whoOf(req)
  if (!who) return
  const all = read(); if (all[who]) { delete all[who]; write(all) }
}
/** The employee still signed in on this window kind: a users row, or null (deleted, sign-in turned off, nobody). */
export async function stillSignedIn(db, req) {
  const who = whoOf(req)
  if (!stayOn() || !who) return null
  const r = read()[who]
  if (!r?.id) return null
  const user = await db('users').where({ id: r.id }).first().catch(() => null)
  if (!user || user.login_disabled) return null
  return user
}
