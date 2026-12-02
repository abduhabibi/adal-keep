/**
 * logRedact.js — no secret in a log line (2026-12-02, the final review). Every console line of the server (which is
 * what server.log, the PC problem reports and "Send this PC's log" carry) has tokens, keys and passwords blanked out
 * before it is written: JWTs (Supabase keys, sign-in tokens), "Bearer …", Google / OpenAI-style API keys, and the value
 * after password / token / secret / otp / api key / authorization in "key=value", "key: value" or JSON. Nothing a person
 * reads in a log needs those. Loaded first by main.js. Off: ADAL_LOG_REDACT=0.
 */
const RULES = [
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, '[token hidden]'],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [hidden]'],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, '[key hidden]'],
  [/\b(sk|sb_secret|sb_publishable|ghp|gho|xox[bp])[-_][A-Za-z0-9_-]{16,}/g, '[key hidden]'],
  [/(["']?\b(?:password|passwd|pwd|secret|otp|api[_-]?key|access[_-]?token|refresh[_-]?token|token|authorization|apikey)\b["']?\s*[:=]\s*)(["']?)(?!\[|Bearer\b|Basic\b)[^\s"',}&]{3,}\2/gi, '$1$2[hidden]$2'],
]
export function redact(s) {
  if (typeof s !== 'string' || s.length < 8) return s
  let out = s
  for (const [re, to] of RULES) out = out.replace(re, to)
  return out
}
const clean = (a) => (typeof a === 'string' ? redact(a) : a instanceof Error ? Object.assign(Object.create(Object.getPrototypeOf(a)), a, { message: redact(a.message), stack: redact(a.stack || '') }) : a)
export function installLogRedact(c = console) {
  if (process.env.ADAL_LOG_REDACT === '0' || c.__adalRedact) return false
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) {
    const orig = c[k].bind(c)
    c[k] = (...args) => { try { orig(...args.map(clean)) } catch { orig(...args) } }
  }
  c.__adalRedact = true
  return true
}
installLogRedact()
