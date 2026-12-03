/**
 * Her dates that run out (the owner 2026-12-03, item 12): each is the day it ends. Ended → red; within 30 days →
 * amber — the same lines as the passport (lib/profileChecks.js). Pure: tested in tests/girlDates.test.js.
 */
import { dateOf } from './profileChecks.js'
export const DATE_KEYS = ['wafid_result_date', 'visa_expiry', 'coc_expiry', 'training_expiry']
const DAY = 86400000
/** info: { key: 'YYYY-MM-DD' }; name(key) → its words. → [{ key, level, days, date }] */
export function dateWarnings(info = {}, now = new Date(), soon = 30) {
  const out = []
  for (const k of DATE_KEYS) {
    const d = dateOf(info[k])
    if (!d) continue
    const days = Math.floor((d - now) / DAY)
    if (days < 0) out.push({ key: k, level: 'red', days, date: d.toISOString().slice(0, 10) })
    else if (days <= soon) out.push({ key: k, level: 'amber', days, date: d.toISOString().slice(0, 10) })
  }
  return out
}
/** Days in her step now; over the days set for it → stuck. */
export function stageAge(since, now = new Date()) { const t = Date.parse(since || ''); return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY)) : null }
export const isStuck = (stage, since, days = {}, now = new Date()) => { const a = stageAge(since, now); const lim = Number(days[stage]) || 10; return a !== null && a >= lim }
/** Day n of the 90 after she arrived (1 the day after), or null. */
export function followDay(arrival, now = new Date()) { const d = dateOf(arrival); if (!d) return null; const n = Math.floor((now - d) / DAY); return n < 0 ? null : n }
