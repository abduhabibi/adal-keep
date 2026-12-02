/**
 * The employee sign-in on the phone (2026-12-02, the owner: on the phone app, sign in to the agency — its own account,
 * connect.html → keep_login — then as one employee with their own password, inside, and stay signed in).
 *   POST /phone-staff/login {employeeId, password}  her password checked here: { user (with her staff key) }
 * Nothing else changes on this PC: not the person signed in at this PC (device-login does that), not her device binding.
 * The phone sends her key back as X-Adal-Phone-Staff (services/staffRoles.js), so it works as her, not as the PC's person.
 * Off: ADAL_PHONE_STAFF=0.
 */
import express from 'express'
import bcrypt from 'bcryptjs'
import { roleOf, staffToken } from '../services/staffRoles.js'

const router = express.Router()
export const phoneStaffOn = () => process.env.ADAL_PHONE_STAFF !== '0'

// At most 10 wrong passwords in 10 minutes per employee (no guessing).
const misses = new Map()
router.post('/phone-staff/login', async (req, res) => {
  if (!phoneStaffOn()) return res.status(404).json({ error: 'The employee sign-in on phones is off on this PC' })
  const id = Number(req.body?.employeeId)
  if (!id) return res.status(400).json({ error: 'Choose who you are' })
  const now = Date.now()
  const recent = (misses.get(id) || []).filter(t => now - t < 10 * 60000)
  if (recent.length >= 10) return res.status(429).json({ error: 'Too many tries — wait 10 minutes' })
  try {
    const db = req.app.locals.db
    const user = await db('users').where({ id }).first()
    if (!user || user.login_disabled) return res.status(404).json({ error: 'Not found' })
    // (Employees from before passwords, none set yet: one tap, as on the PC.)
    if (user.pin_set && !(await bcrypt.compare(String(req.body?.password || ''), user.password || ''))) {
      misses.set(id, [...recent, now])
      return res.status(401).json({ error: 'Wrong password', needs_password: true })
    }
    const role = await roleOf(db, user).catch(() => null)
    res.json({ ok: true, user: { id: user.id, name: user.name, username: user.username, role: user.role || 'employee', role_id: role?.id ?? null, role_name: role?.name || null, staff_token: staffToken(user) } })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

export default router
