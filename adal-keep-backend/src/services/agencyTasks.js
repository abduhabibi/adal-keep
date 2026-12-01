/**
 * agencyTasks.js — the agency manager makes a task only when there is a real next action (the owner,
 * 2026-12-01: "no tasks given when there's nothing to do"). It made "1 task(s)" every half hour:
 *   - "Generate CV for profile #N" for girls who have a CV already: it never told JEV she has one
 *     (cv_generated was always false, p.cv_count was never filled in), and for girls with no photo
 *     (a CV cannot be made from nothing).
 *   - "Message for profile #N" with no message: JEV only chooses send_message, it writes no text,
 *     so the task said nothing a person could do.
 * Now: her CV count is given to JEV, and a task is made only when its action is real; one log line
 * says why not. Off: ADAL_AGENCY_REAL_TASKS=0 (made as before). Any error: made, as before.
 */
export const realTasksOn = (env = process.env) => env.ADAL_AGENCY_REAL_TASKS !== '0'

/** How many CVs each girl has (generated, or a CV file on her profile): { [profileId]: n }. */
export async function cvCounts(db, ids) {
  const out = {}
  if (!ids.length) return out
  const add = (rows) => { for (const r of rows || []) out[r.profile_id] = (out[r.profile_id] || 0) + Number(r.n || 0) }
  await db('generated_cvs').whereIn('profile_id', ids).groupBy('profile_id').select('profile_id').count('* as n').then(add).catch(() => {})
  await db('profile_fields').join('files', 'files.profile_field_id', 'profile_fields.id').whereIn('profile_fields.profile_id', ids)
    .where('profile_fields.name', 'CV').groupBy('profile_fields.profile_id').select('profile_fields.profile_id as profile_id').count('* as n').then(add).catch(() => {})
  return out
}

/** Why this task of the agency manager has nothing to do ('' = make it). Pure. p: her row with files_present, cv_count. */
export function nothingToDo(d, p) {
  if (!p) return 'her profile is not there'
  if (d.next_action === 'make_cv') {
    if (Number(p.cv_count || 0) > 0) return 'she has a CV already'
    const files = p.files_present || []
    if (!files.includes('Photo')) return 'no photo on her profile yet (a CV needs it)'
    return ''
  }
  if (d.next_action === 'send_message') {
    if (!String(d.message || '').trim()) return 'no message to send (nothing was written for it)'
    return ''
  }
  return ''
}

/** → true when the task is to be made; else one log line. */
export function agencyTaskNeeded(d, p, log = (m) => console.log(m)) {
  if (!realTasksOn()) return true
  try {
    const why = nothingToDo(d, p)
    if (!why) return true
    log(`[agency] no ${d.next_action} task for ${p?.full_name || `#${d.profileId}`}: ${why}`)
    return false
  } catch { return true }
}
