/**
 * Simple checks a staff member needs on every profile (the review of 2026-12-02), worked out from her own details only:
 *   - her passport: expired, or under 6 months left (a visa needs at least 6 months), or the date unreadable;
 *   - her age: under 21 or over 45 → "check her age" (a check, nothing is blocked);
 * Pure functions (no imports): tested in the backend's tests/profileChecks.test.js.
 */
const DAY = 86400000

/** A date as the profile keeps it: 2026-12-02, 02/12/2026, 2 Dec 2026 … → a Date, or null. */
export function dateOf(v) {
  if (!v) return null
  const s = String(v).trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]))
  const d = new Date(s)
  return isNaN(d) ? null : d
}

export function ageOn(dob, now = new Date()) {
  const d = dateOf(dob)
  if (!d) return null
  let a = now.getUTCFullYear() - d.getUTCFullYear()
  if (now.getUTCMonth() < d.getUTCMonth() || (now.getUTCMonth() === d.getUTCMonth() && now.getUTCDate() < d.getUTCDate())) a--
  return a >= 0 && a < 120 ? a : null
}

/** → [{ kind, level: 'red' | 'amber', text }] for her details now. */
export function profileWarnings(p = {}, now = new Date()) {
  const out = []
  const exp = dateOf(p.passport_expiry_date)
  if (p.passport_expiry_date && !exp) out.push({ kind: 'passport', level: 'amber', text: `Passport expiry "${p.passport_expiry_date}" is not a date — check it` })
  else if (exp) {
    const days = Math.floor((exp - now) / DAY)
    if (days < 0) out.push({ kind: 'passport', level: 'red', text: `Passport expired on ${exp.toISOString().slice(0, 10)}` })
    else if (days < 183) out.push({ kind: 'passport', level: 'amber', text: `Passport expires in ${days < 62 ? `${days} days` : `${Math.floor(days / 30.4)} months`} (${exp.toISOString().slice(0, 10)}) — a visa needs 6 months` })
  }
  const age = ageOn(p.date_of_birth, now)
  if (age !== null && (age < 21 || age > 45)) out.push({ kind: 'age', level: 'amber', text: `She is ${age} — check her age` })
  return out
}

/** Days her passport has left (for sorting; no date → very many). */
export const passportDaysLeft = (p, now = new Date()) => { const e = dateOf(p?.passport_expiry_date); return e ? Math.floor((e - now) / DAY) : 1e9 }
