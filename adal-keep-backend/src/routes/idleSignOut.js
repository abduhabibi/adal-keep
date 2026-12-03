/**
 * Automatic sign-out with nobody at the PC (2026-12-03, from the security list): the signed-in employee is signed out
 * after this many minutes with no mouse, key or touch (the window does it: components/IdleSignOut.jsx). Settings, by
 * who may change settings; default 30; 0 = never. The agency's PCs share it (the settings table).
 *   GET /idle-signout  { minutes }     PUT /idle-signout { minutes }
 * Off: ADAL_IDLE_SIGNOUT=0 (minutes 0: never).
 */
import { Router } from 'express'
const router = Router()
// Default "never" (the owner, 2026-12-03: signed in "permanent until I click logout"); minutes set in Settings still
// count. The old default of 30 back: ADAL_IDLE_NEVER_DEFAULT=0.
const KEY = 'idle_signout_minutes', DEFAULT = process.env.ADAL_IDLE_NEVER_DEFAULT === '0' ? 30 : 0
export async function idleMinutes(db) {
  if (process.env.ADAL_IDLE_SIGNOUT === '0') return 0
  const r = await db('settings').where({ key: KEY }).first().catch(() => null)
  const n = r ? Number(r.value) : DEFAULT
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 24 * 60) : DEFAULT
}
router.get('/idle-signout', async (req, res) => res.json({ minutes: await idleMinutes(req.app.locals.db) }))
router.put('/idle-signout', async (req, res) => {
  const n = Math.round(Number(req.body?.minutes))
  if (!Number.isFinite(n) || n < 0 || n > 24 * 60) return res.status(400).json({ error: 'Minutes: 0 (never) to 1440' })
  const db = req.app.locals.db, now = new Date().toISOString()
  const { permsFor } = await import('../services/staffRoles.js')
  if (!(await permsFor(db, req).catch(() => ({ perms: {} }))).perms?.change_settings) return res.status(403).json({ error: 'Only an employee who may change settings can set this.', forbidden: 'change_settings' })
  if (await db('settings').where({ key: KEY }).first()) await db('settings').where({ key: KEY }).update({ value: String(n), updated_at: now })
  else await db('settings').insert({ key: KEY, value: String(n), created_at: now, updated_at: now })
  res.json({ minutes: await idleMinutes(db) })
})
export default router
