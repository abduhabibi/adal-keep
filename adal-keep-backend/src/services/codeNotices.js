/**
 * codeNotices.js — the 🔑 sign-in code notices (codeRouter.sendToAgency): one at a time and removable (the owner,
 * 2026-12-02: "make the lmis codes to have removing button, and make the recent one always forget when new comes").
 *
 *   - A new code for a site and account: the older ones of that site and account go everywhere at once — the tasks
 *     row (copied to the agency's PCs: the toast and the tasks list), the 🔔 notification (its own row, read by the
 *     agency's phones: Android's notification goes with it) — so only the newest is ever shown.
 *   - ✕ on any of them removes it the same way, on every PC and phone of the agency.
 *   - Every change: a live message { t: 'code-gone', ids } and a push (a phone looks again and drops what is gone).
 * Any site's code (LMIS, Musaned, Wafid, Tasheer …). Off: ADAL_CODE_NOTICE_ONE=0 (as before: toast and tasks row only).
 */
export const oneCodeOn = (env = process.env) => env.ADAL_CODE_NOTICE_ONE !== '0'
export const CODE_TYPE = 'sign_in_code'
const isCodeTask = (t) => /^chosen\|0\|CODE /.test(t.description || '')
/** "🔑 LMIS · nuzla · code 482913" → "🔑 LMIS · nuzla · code " (the site and account; the code apart). */
export const codeOwner = (title) => { const t = String(title || ''); const i = t.lastIndexOf('· code '); return i < 0 ? t : t.slice(0, i + 7) }

async function codeTasks(db) {
  return (await db('tasks').where('description', 'like', 'chosen|0|CODE %').select('id', 'title', 'description').catch(() => [])).filter(isCodeTask)
}
async function codeNotes(db) {
  return db('notifications').where('type', CODE_TYPE).select('id', 'title').catch(() => [])
}

let tell = async (db, gone) => {
  import('./liveChannel.js').then(L => L.broadcast({ t: 'code-gone', ids: gone })).catch(() => {})
  import('./fcmPush.js').then(F => F.pushToPhones(db, { type: 'code-gone' })).catch(() => {})
  import('./cloudSync.js').then(C => C.pushKeysSoon(db, ['/notifications', '/tasks'])).catch(() => {})
}
export const _setTellForTest = (f) => { tell = f }

/** A new code's notice (its tasks row made): the older ones of its site and account go; its 🔔 row made. → gone ids. */
export async function newCodeNotice(db, { taskId, title }) {
  if (!oneCodeOn()) return []
  const owner = codeOwner(title)
  const gone = (await codeTasks(db)).filter(t => t.id !== taskId && codeOwner(t.title) === owner).map(t => t.id)
  if (gone.length) await db('tasks').whereIn('id', gone).del()
  const notes = (await codeNotes(db)).filter(n => codeOwner(n.title) === owner).map(n => n.id)
  if (notes.length) await db('notifications').whereIn('id', notes).del()
  const now = new Date().toISOString()
  await db('notifications').insert({ company_id: 1, type: CODE_TYPE, title, body: 'Type it into the site. Tap ✕ when it is used.', created_day: now.slice(0, 10), created_at: now, updated_at: now }).catch(e => console.warn('[codes] 🔔:', e.message))
  if (gone.length || notes.length) console.log(`[codes] ${owner.replace(/^🔑 /, '').replace(/ · code $/, '')}: ${gone.length + notes.length} older code notice(s) gone — only the newest shows`)
  await tell(db, gone)
  return gone
}

/** ✕: a code notice (its tasks row, or its 🔔 row) and its twin removed. → removed task ids. */
export async function removeCodeNotice(db, { taskId = null, notificationId = null } = {}) {
  let title = null
  if (taskId) title = (await db('tasks').where('id', Number(taskId)).first('title', 'description'))?.title
  if (!title && notificationId) title = (await db('notifications').where({ id: Number(notificationId), type: CODE_TYPE }).first('title'))?.title
  if (!title) return []
  const gone = (await codeTasks(db)).filter(t => t.title === title).map(t => t.id)
  if (gone.length) await db('tasks').whereIn('id', gone).del()
  await db('notifications').where({ type: CODE_TYPE, title }).del().catch(() => {})
  await tell(db, gone)
  return gone
}

/** The code notices there are now (a window drops its toasts of the others). */
export async function codeNoticeIds(db) { return (await codeTasks(db)).map(t => t.id) }
