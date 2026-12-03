/**
 * chosenNotify.js — a girl chosen (or her request moved on) is told at once (the owner, 2026-11-30).
 *
 * The contracts check reads Employment Requests; the moment it saves a girl who is newly chosen or whose stage changed
 * (EPRO APPROVAL, EPRO APPROVED, FMOL ..., VISA ISSUED, ARRIVED KSA ...), announceChosen() makes ONE notice for that change:
 *  - a row in the tasks list (the 🔔 list, so it stays findable; its description 'chosen|<profile id>|<stage>' is the key: the same
 *    change never makes a second notice, however often the check reads it);
 *  - the windows of every PC take it from GET /api/tasks/chosen and show the 3-second toast (components/ChosenToasts.jsx);
 *  - the paired phones: a live-channel message { t: 'chosen' } and a Firebase data push { type: 'chosen' } with the name and stage.
 * A cancelled or rejected request makes no notice. ADAL_CHOSEN_NOTIFY=0: none of this (and the check shows its progress as before).
 */
export const chosenNotifyOn = () => process.env.ADAL_CHOSEN_NOTIFY !== '0'

export const noticeKey = (profileId, stage) => `chosen|${profileId}|${String(stage || '').toUpperCase()}`
const worth = (stage) => stage && !/CANCEL|REJECT/i.test(stage)

/** One notice for this change; null when it is not worth one or was told before. `phone` / `live` are the phone channels (tests give mocks). */
export async function announceChosen(db, p, stage, { first = false, made = false, phone = null, live = null } = {}) {
  if (!chosenNotifyOn() || !p?.id || !worth(stage)) return null
  const key = noticeKey(p.id, stage)
  if (await db('tasks').where({ profile_id: p.id, description: key }).first()) return null
  const name = p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || `profile ${p.id}`
  const title = made ? `🎉 New chosen girl: ${name} — profile made · ${stage}` : `🎉 ${name}: ${first ? 'newly chosen' : 'now'} · ${stage}`
  const [id] = await db('tasks').insert({ type: 'automation', title, description: key, status: 'pending', profile_id: p.id, assigned_to: 1, is_ai_created: true, created_at: new Date().toISOString() })
  const notice = { id: Number(id?.id ?? id), profile_id: p.id, name, stage, title }
  const tell = async () => {
    try { await (live || (async (m) => (await import('./liveChannel.js')).broadcast(m)))({ t: 'chosen', ...notice }) } catch {}
    try { await (phone || (async (d) => (await import('./fcmPush.js')).pushToPhones(db, d)))({ type: 'chosen', profile_id: p.id, name, stage, title }) } catch (e) { console.warn('[chosen] phone push:', e.message) }
  }
  tell()   // not waited for: the check goes on reading
  import('./girlSms.js').then(m => m.onStage(db, p, stage)).catch(() => {})   // her own SMS, only if switched on (services/girlSms.js)
  console.log(`[chosen] ${name} — ${stage}${first ? ' (newly chosen)' : ''}: notice #${notice.id}`)
  return notice
}

/** The notices after `after` (an id), newest 50, and the biggest id (a window that has none stored starts from there). */
export async function chosenFeed(db, after = 0) {
  const rows = await db('tasks').where('description', 'like', 'chosen|%').andWhere('id', '>', Number(after) || 0).orderBy('id', 'desc').limit(50).select('id', 'title', 'profile_id', 'created_at')
  const max = (await db('tasks').where('description', 'like', 'chosen|%').max({ m: 'id' }).first())?.m || 0
  return { max: Number(max), items: rows.reverse() }
}
