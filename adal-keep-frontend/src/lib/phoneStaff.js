/**
 * The employee sign-in on the phone (2026-12-02, the owner: sign in to the agency on the phone, then as one employee
 * with their own password, and stay signed in). The agency's sign-in is connect.html (keep_login).
 *   PC on:  POST /phone-staff/login through the live link: her password checked by the PC, her staff key back; every
 *           live call carries it (cloud/live.js), so the PC treats the phone as her (services/staffRoles.js).
 *   PC off: Supabase keep_employee_login (adal-admin/supabase/keep-phone-staff.sql): her password checked online; she is
 *           signed in by name (the PC gives her key the next time it answers).
 * Kept like on a PC (localStorage adal_active_employee) until "Sign out" on the Employees page.
 * Off: localStorage adal-off "phonestaff" or VITE_ADAL_PHONE_STAFF=0 (the phone works as the PC's person, as before).
 */
const env = (() => { try { return import.meta.env || {} } catch { return {} } })()
export function phoneStaffOn() {
  try { if ((localStorage.getItem('adal-off') || '').split(',').includes('phonestaff')) return false } catch {}
  return env.VITE_ADAL_PHONE_STAFF !== '0'
}

/** The staff key of the employee signed in on this phone ('' when none). */
export function phoneStaffKey() {
  if (!phoneStaffOn()) return ''
  try { return JSON.parse(localStorage.getItem('adal_active_employee') || 'null')?.staff_token || '' } catch { return '' }
}

/**
 * Sign `emp` in on this phone. `deps` (for tests): { pcLive, post, rpc }. Returns the employee to keep (with her
 * staff key when the PC answered). Throws an error with .response.data.needs_password when her password is wrong.
 */
export async function phoneSignIn(emp, password, deps) {
  const { pcLive, post, rpc } = deps
  if (pcLive()) {
    const { data } = await post('/phone-staff/login', { employeeId: emp.id, ...(password ? { password } : {}) })
    return { ...emp, ...data.user, on_phone: true }
  }
  if (!password) throw Object.assign(new Error(`${emp.name}'s password`), { response: { status: 401, data: { needs_password: true, error: `${emp.name}'s password` } } })
  try {
    await rpc('keep_employee_login', { p_username: emp.username, p_password: password })
  } catch (e) {
    if (/Wrong password/i.test(e.message)) throw Object.assign(new Error('Wrong password'), { response: { status: 401, data: { needs_password: true, error: 'Wrong password' } } })
    throw e
  }
  return { ...emp, staff_token: undefined, on_phone: true, offline_checked: true }
}
