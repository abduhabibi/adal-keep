/**
 * A notice clicked or closed with ✕ is gone for good (the owner, 2026-12-02: "whenever I create a profile and you give me a
 * notice that it is already done, remove the notification after I click it or click ✕"): the "✓ 1 passport read — finish the
 * profile" pill (CreatingBadge) and "This passport already has a profile" (PassportFirst). Kept per reading (its upload id) on this
 * PC, so a new passport still shows; nothing is deleted. Off: ADAL_DISMISS_NOTICE=0, or ?adal_off=dismissnotice — the notices as before.
 */
import api from '../services/api'
import { off } from './offSwitch'

const KEY = 'adal-dismiss-notice'
const GONE = 'adal-dismissed-notices'
let on = (() => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } })()
api.get('/app/dismiss-notice').then(r => {
  const v = r.data?.on !== false
  try { localStorage.setItem(KEY, v ? '1' : '0') } catch {}
  on = v
}).catch(() => {})
export const dismissOn = () => on && !off('dismissnotice')

const read = () => { try { return JSON.parse(localStorage.getItem(GONE) || '[]') } catch { return [] } }
let gone = new Set(read())
// `where`: 'pill' (the item on every page) or 'notice' ("already has a profile" on the new-profile page).
const k = (where, id) => `${where}:${id}`
export const isDismissed = (where, id) => dismissOn() && !!id && (gone.has(k(where, id)) || read().includes(k(where, id)))
/** Gone for good in this window and every other one of this PC. Nothing is deleted: the reading stays on the server. */
export function dismiss(where, ids) {
  const list = (Array.isArray(ids) ? ids : [ids]).filter(Boolean).map(id => k(where, id))
  if (!list.length) return
  gone = new Set([...read(), ...gone, ...list])
  try { localStorage.setItem(GONE, JSON.stringify([...gone].slice(-300))) } catch {}
  try { window.dispatchEvent(new Event('adal-dismissed')) } catch {}
}
