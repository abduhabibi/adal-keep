/**
 * labourIdRule.js —
 * The Labour ID (the owner, 2026-11-30): two letters (almost always "EF") then 8 digits. What a person types,
 * a reader reads or a robot is given goes through normalLabour: "ef12345678", "EF 1234 5678" and "12345678"
 * are "EF12345678". Anything else is kept as it is, never guessed at (the page flags it). The same rule in the
 * window: frontend lib/labourId.js. Off: ADAL_LABOUR_ID_RULE=0 (upper-cased and trimmed only, as before).
 */
export const labourRuleOn = (env = process.env) => env.ADAL_LABOUR_ID_RULE !== '0'
export const labourOk = (v) => /^[A-Z]{2}\d{8}$/.test(String(v || ''))
export function normalLabour(v, env = process.env) {
  const t = String(v ?? '').trim().toUpperCase()
  if (!labourRuleOn(env)) return t
  const s = t.replace(/[\s\-_.]/g, '')
  if (/^[A-Z]{2}\d{8}$/.test(s)) return s
  if (/^\d{8}$/.test(s)) return 'EF' + s
  return t
}
