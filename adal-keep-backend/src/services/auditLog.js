/**
 * auditLog.js — who changed or deleted what (2026-12-02, the final review: "an audit log of who changed or deleted
 * what"). Every change through the API that went through (POST / PUT / PATCH / DELETE answered under 400) is one row:
 * when, who (the signed-in employee, the phone's, "this PC", Adal support), from where (this PC, another computer,
 * a phone, the online copy), what (the method and the address, her profile when it names one, a plain label) and
 * which fields were sent — their names only, never their values (no passwords, codes or tokens are ever kept).
 * In the one audit_log table (with the views, downloads, exports and erasures of services/audit.js; copied between the
 * agency's PCs), the changes kept 180 days. GET /api/audit (an employee who may manage staff, or this PC): the newest first, by girl or by person.
 * Copying between PCs, robots' own bookkeeping, chats and scans are not "a person's change" and are left out.
 * Off: ADAL_AUDIT_LOG=0 (nothing recorded; the list answers empty).
 */
export const auditOn = (env = process.env) => env.ADAL_AUDIT_LOG !== '0'
const CHANGE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
// Not a person's change (or too frequent to mean anything): left out.
const SKIP = /^\/api\/(sync|chat|mobile\/(ping|beat|sync)|tutor|system|scan|updates\/(check|beat)|app\/clip|tasks\/ask|new-profile\/(read|warm|draft)|whatsapp\/(link|status)|live|beat|heartbeat|pc-access\/ask|audit)\b|\/opened\b|\/warm\b|\/preview\b|\/prepare\b/
const SECRET = /pass|secret|token|otp|code|key|pin|cookie|auth|session|cvv|card/i
const KEEP_DAYS = 180

// The one audit_log table (migration 066, services/audit.js: viewed / downloaded / exported / consent / erased): the
// changes go into it too (action added / changed / deleted), so one list shows everything (2026-12-03: this file made
// its own columns at first, which that table does not have — nothing was written).
const ready = new WeakMap()   // per database
export function ensureAudit(db) {
  if (!ready.has(db)) ready.set(db, (async () => {
    if (!(await db.schema.hasTable('audit_log'))) await (await import('../migrations/066_data_protection.js')).up(db)
  })().catch(e => { ready.delete(db); throw e }))
  return ready.get(db)
}

/** A plain label: "deleted profile 42", "changed settings", "uploaded a file to profile 7" … */
export function labelOf(method, path) {
  const p = String(path || '').replace(/^\/api\//, '').split('?')[0]
  const m = String(method).toUpperCase()
  const verb = m === 'DELETE' ? 'deleted' : m === 'POST' ? 'added / did' : 'changed'
  const prof = p.match(/^profiles\/(\d+)(?:\/(.+))?$/)
  if (prof) return prof[2] ? `${verb} ${prof[2].split('/')[0].replace(/[-_]/g, ' ')} of profile ${prof[1]}` : `${verb} profile ${prof[1]}`
  return `${verb} ${p.split('/').slice(0, 2).join(' ').replace(/[-_]/g, ' ')}`.trim()
}
/** The names of the fields sent (values never), secrets named as such. */
export function fieldsOf(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return []
  return Object.keys(body).slice(0, 40).map(k => (SECRET.test(k) ? `${k} (hidden)` : k))
}
export function profileOf(path, body) {
  const m = String(path || '').match(/\/profiles\/(\d+)/) || String(path || '').match(/[/?&]profile(?:_id)?[=/](\d+)/)
  if (m) return Number(m[1])
  const b = body && typeof body === 'object' ? Number(body.profile_id || body.profileId) : NaN
  return Number.isFinite(b) && b > 0 ? b : null
}

/** Express middleware for /api: records each change that went through, after it has answered. */
export function auditMiddleware(req, res, next) {
  if (!auditOn() || !CHANGE.has(req.method) || SKIP.test(req.originalUrl)) return next()
  const body = req.body
  res.on('finish', () => {
    if (res.statusCode >= 400) return
    const db = req.app.locals.db
    record(db, req, body, res.statusCode).catch(e => console.warn('[audit]', e.message))
  })
  next()
}

async function record(db, req, body, status) {
  await ensureAudit(db)
  let who = 'unknown', userId = null, via = 'this PC'
  try {
    const S = await import('./staffRoles.js')
    const w = await S.whoIsAsking(db, req)
    if (w.user) { who = w.user.full_name || w.user.name || w.user.username || `employee ${w.user.id}`; userId = w.user.id }
    else who = { pc: 'this PC (its robots / service)', phone: 'a phone', 'signed-out': 'no one signed in' }[w.kind] || w.kind
    via = w.kind === 'phone' || /AdalKeepPhone/.test(String(req.headers['user-agent'] || '')) ? 'phone'
      : req.headers['x-adal-cloud'] ? 'online copy' : /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(String(req.socket?.remoteAddress || '')) ? 'this PC' : 'another computer'
  } catch {}
  const path = String(req.originalUrl || '').split('?')[0].slice(0, 300)
  const pid = profileOf(req.originalUrl, body)
  const name = pid ? (await db('profiles').where({ id: pid }).first('full_name').catch(() => null))?.full_name || null : null
  const fields = fieldsOf(body)
  await db('audit_log').insert({
    at: new Date().toISOString(), who: String(who).slice(0, 120), from_pc: via,
    action: req.method === 'DELETE' ? 'deleted' : req.method === 'POST' ? 'added' : 'changed',
    target_kind: pid ? 'profile' : (path.replace(/^\/api\//, '').split('/')[0] || 'other').slice(0, 40), target_id: pid, target_name: name ? String(name).slice(0, 120) : null,
    detail: `${labelOf(req.method, path)}${fields.length ? ` · fields: ${fields.join(', ')}` : ''}`.slice(0, 500),
  })
  void userId; void status
  if (Math.random() < 0.01) db('audit_log').where('at', '<', new Date(Date.now() - KEEP_DAYS * 86400e3).toISOString()).whereIn('action', ['added', 'changed', 'deleted']).del().catch(() => {})
}

/** The newest rows (every kind: changes, views, downloads, exports, erasures): { rows }. filters: profile_id, action, limit (≤ 500), before (an id). */
export async function listAudit(db, { profile_id, action, limit = 100, before } = {}) {
  if (!auditOn()) return { enabled: false, rows: [] }
  await ensureAudit(db)
  const q = db('audit_log').orderBy('id', 'desc').limit(Math.min(500, Math.max(1, Number(limit) || 100)))
  if (profile_id) q.where({ target_kind: 'profile', target_id: Number(profile_id) })
  if (action) q.where({ action })
  if (before) q.where('id', '<', Number(before))
  return {
    enabled: true,
    rows: (await q).map(r => {
      const [what, fields] = String(r.detail || '').split(' · fields: ')
      const isProfile = r.target_kind === 'profile'
      return {
        id: r.id, at: r.at, who: r.who, via: r.from_pc, action: r.action, method: r.action === 'deleted' || r.action === 'erased' ? 'DELETE' : '',
        profile_id: isProfile ? r.target_id : null,
        what: ['added', 'changed', 'deleted'].includes(r.action) ? what : `${r.action}${r.target_name ? ` ${r.target_name}` : r.target_id ? ` ${r.target_kind} ${r.target_id}` : ''}${what ? ` — ${what}` : ''}`,
        fields: fields ? fields.split(', ') : [],
      }
    }),
  }
}

/** GET /api/audit — only for who may manage staff (or this PC itself). */
export async function auditRoute(req, res) {
  try {
    const db = req.app.locals.db
    const { permsFor } = await import('./staffRoles.js')
    const p = await permsFor(db, req)
    if (!p.perms?.manage_staff) return res.status(403).json({ error: 'Only an employee who may manage staff can see who changed what.' })
    res.json(await listAudit(db, req.query || {}))
  } catch (e) { res.status(500).json({ error: e.message }) }
}
