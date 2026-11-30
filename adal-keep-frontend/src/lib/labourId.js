/**
 * The Labour ID (the owner, 2026-11-30): 10 characters, two letters (almost always "EF") then 8 digits.
 * "ef12345678", "EF 1234 5678" and "12345678" all become "EF12345678". A value that does not fit is never
 * changed by itself: it is kept and flagged ("Labour ID needs EF + 8 digits").
 * The same rule on the PC: backend services/labourIdRule.js. Off: ADAL_LABOUR_ID_RULE=0, or ?adal_off=labourid.
 */
import api from '../services/api'
import { off } from './offSwitch'

const KEY = 'adal-labour-id-rule'
let on = (() => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } })()
api.get('/app/labour-id-rule').then(r => {
  const v = r.data?.on !== false
  try { localStorage.setItem(KEY, v ? '1' : '0') } catch {}
  on = v
}).catch(() => {})
export const labourRuleOn = () => on && !off('labourid')

export const LABOUR_PREFIX = 'EF'
export const LABOUR_HINT = 'EF + 8 digits'
export const LABOUR_FLAG = 'Labour ID needs EF + 8 digits'
export const LABOUR_PATTERN = '[A-Za-z]{2}[0-9]{8}'

/** Fits: two letters and 8 digits. */
export const labourOk = (v) => /^[A-Z]{2}\d{8}$/.test(String(v || ''))

/** Typed or pasted → its form: spaces and dashes out, letters upper-cased, 8 digits alone get "EF". */
export function normalLabour(v) {
  const t = String(v ?? '').trim().toUpperCase()
  const s = t.replace(/[\s\-_.]/g, '')
  if (/^[A-Z]{2}\d{8}$/.test(s)) return s
  if (/^\d{8}$/.test(s)) return LABOUR_PREFIX + s
  return t
}

/** While typing: upper-case letters, no spaces; a pasted 8 digits or "ef 1234 5678" made whole at once. */
export function typedLabour(v) {
  const s = String(v ?? '').toUpperCase().replace(/[\s\-_.]/g, '')
  if (/^\d{8}$/.test(s)) return LABOUR_PREFIX + s
  return s.slice(0, 10)
}
