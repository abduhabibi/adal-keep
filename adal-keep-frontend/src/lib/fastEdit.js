/**
 * Edit profile at once (the owner, 2026-11-30: "when I click Edit profile, the same lag happens").
 * The form waited for the brokers' list and then her row, one after the other, behind a spinner (1–6 s on
 * Main). Now it opens filled from what this window has of her (her page just read her: lib/profileCache) and
 * the brokers this device kept; her fresh row comes in behind it and fills only what the person has not
 * touched yet. Saving sends only what was changed (never a whole form read a moment ago over a newer change),
 * closes at once, and the toast has Undo for 3 s (or Try again when the PC did not take it).
 * Off: ADAL_FAST_EDIT=0 on the PC (asked once a window, remembered on this device), or ?adal_off=fastedit.
 */
import api from '../services/api'
import { off } from './offSwitch'

const KEY = 'adal-fast-edit'
let on = (() => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } })()
api.get('/app/fast-edit').then(r => {
  const v = r.data?.on !== false
  try { localStorage.setItem(KEY, v ? '1' : '0') } catch {}
  on = v
}).catch(() => {})   // (an older PC: no such route — fast)
export const fastEdit = () => on && !off('fastedit')

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** What changed between two payloads: { key: new value }. */
export function changedOf(base, now) {
  const out = {}
  for (const k of Object.keys(now)) if (!same(base?.[k], now[k])) out[k] = now[k]
  return out
}

/** Her fresh row's form over the one shown: a field the person has changed stays as it is. */
export function mergeFresh(shown, base, fresh) {
  const out = { ...fresh }
  for (const k of Object.keys(shown)) if (!same(shown[k], base?.[k])) out[k] = shown[k]
  return out
}
