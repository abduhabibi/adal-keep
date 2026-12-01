/**
 * liveChanges.js — a change made by the PC itself (a robot, the chosen check, a file the AI read, a download taken in) reaches the phones
 * and the other PCs at once, like one made by a person (2026-12-01, the owner: "every edit on a PC shows on the phone too, live").
 *
 * The data path: every change goes into this PC's database; cloudSync puts the answers it touched online (the agency's online copy) and the
 * live channel tells the phones which keys changed. A change made through the API (a person's click, a phone's call, Adal Admin) already
 * triggered that (main.js: pushSoon after every successful write). Changes made INSIDE the PC — no API request — waited for the minute's
 * sweep. This watches the database's own writes to profiles, profile_fields and files: a write on one profile (found by its id) refreshes
 * that profile's answers and the lists within a second; a write whose profile cannot be told refreshes the profile list and the dashboard.
 * Debounced (600 ms in cloudSync) and compared by hash there: a change that changed nothing online uploads nothing.
 * ADAL_LIVE_CHANGES=0: only the API's changes and the minute's sweep, as before.
 */
export const liveChangesOn = () => process.env.ADAL_LIVE_CHANGES !== '0'

const WRITE = /^\s*(update|insert\s+into|delete\s+from)\s+[`"[]?(profiles|profile_fields|files)[`"\]]?\b/i
const ONLY_OPENED = /\b(last_opened|opened_at|last_seen)\b/i   // "she was opened" is not a change of her

/** { profile: <id> } | { any: true } | null for one statement of knex's 'query' event. Pure. */
export function changeOf(sql = '', bindings = []) {
  const m = WRITE.exec(String(sql))
  if (!m || ONLY_OPENED.test(sql)) return null
  if (/^profiles$/i.test(m[2]) && /where\s+[`"[]?(profiles\.)?id[`"\]]?\s*=\s*\?/i.test(sql)) {
    const id = Number(bindings[bindings.length - 1])
    if (Number.isInteger(id) && id > 0) return { profile: id }
  }
  const col = /\bprofile_id\b[`"\]]?\s*=\s*\?/i.exec(sql)
  if (col && /where/i.test(sql)) {
    const id = Number(bindings[bindings.length - 1])
    if (Number.isInteger(id) && id > 0) return { profile: id }
  }
  return { any: true }
}

/** Watch this database; `push` / `pushKeys` are cloudSync's (tests give mocks). Returns the stop function. */
export function watchWrites(db, { push, pushKeys } = {}) {
  if (!liveChangesOn() || typeof db?.on !== 'function') return () => {}
  const onQuery = async (q) => {
    const c = changeOf(q?.sql, q?.bindings)
    if (!c) return
    try {
      if (!push) { const m = await import('./cloudSync.js'); push = m.pushSoon; pushKeys = m.pushKeysSoon }
      if (c.profile) push(db, `/profiles/${c.profile}`)
      else pushKeys(db, ['/profiles', '/dashboard'])
    } catch {}
  }
  db.on('query', onQuery)
  return () => db.removeListener?.('query', onQuery)
}
