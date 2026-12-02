/**
 * waWatch.js — WhatsApp problems a person is told about (review 2026-12-02; off: ADAL_WA_DROP_NOTICE=0).
 *
 *  - Not connected for 3 minutes (the phone logged it out, the page died and starting again did not help, no QR scanned): ONE task in the 🔔 list
 *    "WhatsApp <account> is not connected", closed by itself when it is connected again. Before, the only sign was the WhatsApp page itself.
 *  - A bulk send that the PC's restart cut in the middle (the list of CVs was only in memory): a task says how many were not sent, with the
 *    names; nothing is sent by itself — a person sends them again (the ones already sent are never sent twice).
 */
import fs from 'fs'
import path from 'path'

export const dropNoticeOn = () => process.env.ADAL_WA_DROP_NOTICE !== '0'
const down = new Map()   // account -> since
export const _resetForTests = () => down.clear()

const titleOf = (key, label) => `WhatsApp ${label || key} is not connected`
const insertTask = (db, title, description) => db('tasks').insert({ type: 'automation', title, description, status: 'pending', assigned_to: 1, is_ai_created: true, created_at: new Date().toISOString() })

/** One look at one account. Returns 'up' | 'wait' | 'told' | 'noticed' | null (off). */
export async function noteState(db, key, status, { now = Date.now(), after = 3 * 60e3, label = '', error = '' } = {}) {
  if (!dropNoticeOn()) return null
  const title = titleOf(key, label)
  if (status === 'ready' || status === 'web') {
    down.delete(key)
    await db('tasks').where({ title, status: 'pending' }).update({ status: 'done' }).catch(() => {})
    return 'up'
  }
  if (!down.has(key)) down.set(key, now)
  if (now - down.get(key) < after) return 'wait'
  if (await db('tasks').where({ title, status: 'pending' }).first()) return 'told'
  await insertTask(db, title, `WhatsApp has been ${status === 'qr' || status === 'code' ? 'waiting to be linked' : 'off'} for ${Math.round((now - down.get(key)) / 60000)} minutes${error ? ` (${error})` : ''}. Open the WhatsApp page and connect it: CVs cannot be sent until then.`)
  return 'noticed'
}

// ---- a bulk send cut by a restart ----
export function saveBulk(file, state) { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ ...state, at: Date.now() })) } catch {} }
export function clearBulk(file) { try { fs.unlinkSync(file) } catch {} }
/** At the start: a bulk left in the file was cut in the middle — told once, the file removed. Returns the notice text or null. */
export async function interruptedBulk(db, file) {
  if (!dropNoticeOn()) return null
  let st; try { st = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return null }
  clearBulk(file)
  const left = (st.remaining || []).length
  if (!left) return null
  const names = (await db('profiles').whereIn('id', st.remaining.slice(0, 20)).select('full_name').catch(() => [])).map(r => r.full_name).join(', ')
  const title = `A WhatsApp send was cut by a restart: ${left} CV${left === 1 ? '' : 's'} not sent`
  if (!(await db('tasks').where({ title, status: 'pending' }).first())) await insertTask(db, title, `The PC restarted while CVs were being sent to agents. Not sent: ${names}${left > 20 ? ' …' : ''}. Send them again from the WhatsApp page (the ones already sent are never sent twice).`)
  return title
}
