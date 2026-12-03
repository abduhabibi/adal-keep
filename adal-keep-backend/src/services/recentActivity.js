/**
 * "Recent" on the reports page (the owner, 2026-12-03: "in the reports, add recents, to show who have done what"):
 * one list, newest first, of what people and robots did — the audit log (services/auditLog.js, services/audit.js:
 * changes, views, downloads, exports), the robots' runs (run_history) and the CVs sent to agents (whatsapp_sends) —
 * each line: who (the employee, or "robot on <PC>"), what in plain words, which girl, when. Filter by employee and
 * by day, a page at a time (?before=<the last line's time>). Field names only, never a value (the audit log keeps
 * none; a secret field is named "hidden").
 * Only a role with "see reports" (Admin always). Off: ADAL_REPORTS_RECENT=0 → 404, no toggle.
 */
export const recentOn = (env = process.env) => env.ADAL_REPORTS_RECENT !== '0'
const err = (msg, status) => Object.assign(new Error(msg), { status })
const has = (db, t) => db.schema.hasTable(t).catch(() => false)
const DAY = /^\d{4}-\d{2}-\d{2}$/

const FIELD = {
  passport_number: 'passport', full_name: 'name', first_name: 'first name', last_name: 'last name', middle_name: 'middle name',
  phone_number: 'phone', date_of_birth: 'date of birth', broker_id: 'broker', labor_id: 'labor ID', status: 'status',
  marital_status: 'marital status', religion: 'religion', photo_path: 'photo', full_body_photo_path: 'full body photo',
  passport_expiry_date: 'passport expiry', passport_issue_date: 'passport issue date', musaned_stage: 'Musaned stage',
}
const SUB = [
  [/^(cv|generate|generated cvs)/, 'made a CV'], [/^fields?/, 'added a document'], [/^files?/, 'changed a document'],
  [/^automations?/, 'started a robot'], [/^whatsapp/, 'sent on WhatsApp'], [/^notes?/, 'wrote a note'], [/^money/, 'wrote money'],
  [/^(close|chosen)/, 'marked her chosen'], [/^restore/, 'restored her'], [/^photo/, 'changed her photo'],
]
const fieldWords = (list) => {
  const words = [...new Set(list.map(f => (/\(hidden\)$/.test(f) ? 'a hidden field' : FIELD[f] || f.replace(/_id$/, '').replace(/_/g, ' '))))]
  return words.length > 4 ? `${words.slice(0, 4).join(', ')} …` : words.join(', ')
}

/** One audit row in plain words. */
export function auditWords(r) {
  const [label = '', f = ''] = String(r.detail || '').split(' · fields: ')
  const fields = f ? f.split(', ').filter(Boolean) : []
  const onHer = r.target_kind === 'profile' && r.target_id
  const sub = (label.match(/^(?:added \/ did|changed|deleted) (.+?) of profile \d+$/) || [])[1]
  switch (r.action) {
    case 'viewed': return onHer ? 'opened her page' : 'opened a page'
    case 'downloaded': return 'downloaded a document'
    case 'exported': return `exported${r.detail ? ` — ${r.detail}` : ''}`
    case 'consent': return 'recorded her consent'
    case 'erased': return 'erased her data'
    case 'deleted': return onHer && !sub ? 'deleted her' : sub ? `deleted ${sub}` : label.replace(/^deleted /, 'deleted ')
    case 'added':
      if (/^added \/ did profiles?$/.test(label)) return 'added a girl'
      if (sub) return SUB.find(([re]) => re.test(sub))?.[1] || `did ${sub}`
      return label.replace(/^added \/ did /, 'did ') + (fields.length ? ` (${fieldWords(fields)})` : '')
    case 'changed':
      if (onHer && !sub) return fields.length ? `changed ${fieldWords(fields)}` : 'changed her profile'
      if (sub) return SUB.find(([re]) => re.test(sub))?.[1] || `changed ${sub}`
      return label + (fields.length ? ` (${fieldWords(fields)})` : '')
    default: return `${r.action}${r.detail ? ` — ${label}` : ''}`
  }
}
const OUTCOME = { done: 'done', failed: 'failed', cancelled: 'cancelled', paused: 'waiting for a person', stopped: 'stopped', running: 'running' }

/**
 * rows: [{ key, at, who, what, profile_id, profile_name, source }], newest first; next: the time to ask ?before= for
 * the page after, or null. who / day filter; limit ≤ 200.
 */
export async function recent(db, { who, day, before, limit = 50 } = {}) {
  if (!recentOn()) throw err('Recent is switched off on this PC', 404)
  const n = Math.min(200, Math.max(1, Number(limit) || 50))
  const person = String(who || '').trim().slice(0, 120)
  const robotOnly = person === '__robots__'
  const dayOk = DAY.test(String(day || '')) ? day : null
  const upTo = before && !isNaN(Date.parse(before)) ? String(before) : null
  const when = (q, col) => {
    if (dayOk) q.where(col, '>=', dayOk).where(col, '<', `${dayOk}T99`)
    if (upTo) q.where(col, '<', upTo)
    return q.orderBy(col, 'desc').limit(n)
  }
  const [audit, runs, sends] = await Promise.all([
    !robotOnly && (await has(db, 'audit_log')) ? when(db('audit_log').modify(q => { if (person) q.where('who', person) }).whereNot('action', 'viewed'), 'at') : [],
    (await has(db, 'run_history')) ? when(db('run_history').modify(q => { if (robotOnly) q.where(w => w.whereNull('employee').orWhere('employee', '')); else if (person) q.where('employee', person) }), 'started_at') : [],
    !robotOnly && (await has(db, 'whatsapp_sends')) && (await db.schema.hasColumn('whatsapp_sends', 'sent_by').catch(() => false))
      ? when(db('whatsapp_sends').leftJoin('whatsapp_agents', 'whatsapp_agents.id', 'whatsapp_sends.agent_id').whereIn('whatsapp_sends.status', ['sent', 'chosen_here', 'marked'])
        .modify(q => { if (person) q.where('whatsapp_sends.sent_by', person) })
        .select('whatsapp_sends.id', 'whatsapp_sends.profile_id', 'whatsapp_sends.sent_at', 'whatsapp_sends.sent_by', 'whatsapp_sends.sent_from', 'whatsapp_sends.template_id', 'whatsapp_agents.name as agent'), 'whatsapp_sends.sent_at')
      : [],
  ])
  const rows = [
    ...audit.map(r => ({ key: `a${r.id}`, at: r.at, who: r.who || 'someone', what: auditWords(r), profile_id: r.target_kind === 'profile' ? r.target_id : null, profile_name: r.target_name || null, source: 'audit' })),
    ...runs.map(r => ({
      key: `r${r.id}`, at: r.started_at, who: r.employee || `robot on ${r.pc || 'a PC'}`,
      what: `${r.employee ? 'ran' : 'ran by itself:'} ${r.workflow || r.site || r.workflow_id || 'a robot'}${r.employee && r.pc ? ` (robot on ${r.pc})` : ''} — ${OUTCOME[r.outcome] || r.outcome || ''}${r.outcome === 'failed' && r.reason ? `: ${String(r.reason).slice(0, 120)}` : ''}`,
      profile_id: r.profile_id || null, profile_name: r.profile_name || null, source: 'robot',
    })),
    ...sends.map(r => ({ key: `w${r.id}`, at: r.sent_at, who: r.sent_by || (r.sent_from ? `this PC (${r.sent_from})` : 'this PC'), what: `${r.template_id ? 'sent her CV' : 'sent her video'} to ${r.agent || 'an agent'} on WhatsApp`, profile_id: r.profile_id, profile_name: null, source: 'whatsapp' })),
  ].filter(r => r.at).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, n)
  // Her name where the source has none (one query for the page).
  const missing = [...new Set(rows.filter(r => r.profile_id && !r.profile_name).map(r => r.profile_id))]
  if (missing.length) {
    const names = new Map((await db('profiles').whereIn('id', missing).select('id', 'full_name')).map(p => [p.id, p.full_name]))
    for (const r of rows) if (r.profile_id && !r.profile_name) r.profile_name = names.get(r.profile_id) || null
  }
  return { rows, next: rows.length === n ? rows[rows.length - 1].at : null }
}

/** The people to filter by: employees, and whoever appears in the list lately. */
export async function people(db) {
  const names = new Set()
  if (await has(db, 'users')) for (const u of await db('users').select('name')) if (u.name) names.add(u.name)
  if (await has(db, 'run_history')) for (const r of await db('run_history').distinct('employee').whereNotNull('employee').limit(200)) if (r.employee) names.add(r.employee)
  return [...names].sort((a, b) => a.localeCompare(b))
}

/** Only a role with "see reports" (Admin always): throws 404 off, 403 without it. */
export async function mayRecent(db, req) {
  if (!recentOn()) throw err('Recent is switched off on this PC', 404)
  const { permsFor } = await import('./staffRoles.js')
  const { perms } = await permsFor(db, req)
  if (!perms?.see_reports) throw err('Your role cannot see who did what. Ask the admin.', 403)
}
