/**
 * The switches of the profile checks (lib/profileChecks.js). All off: ADAL_PROFILE_CHECKS=0 on the PC. Each part on
 * its own: ?adal_off=passportwarn (passport and age warnings), dupwarn (same passport on the form), expirysort.
 */
import api from '../services/api'
import { off } from './offSwitch'

const KEY = 'adal-profile-checks'
let on = (() => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } })()
api.get('/app/profile-checks').then(r => {
  const v = r.data?.on !== false
  try { localStorage.setItem(KEY, v ? '1' : '0') } catch {}
  on = v
}).catch(() => {})
export const checkOn = (part) => on && !off(part)
