/**
 * nightChecks.js — the read-only checks at night (the owner, 2026-12-03: "a daily automatic Musaned status check for
 * all girls … a night queue: read-only checks run at night, the times set in Settings, so the PCs are free during the
 * day"). Once a night, at the time set (Settings → Robots at night; 01:00 by default), "Update all statuses" runs by
 * itself (statusSweep.js): Musaned's whole Employment Requests list once (every girl's Musaned status — a chosen girl
 * moves to her stage), LMIS's list once, the Wafid tab's girls one passport at a time — one site after the other,
 * read only, where each is already signed in. "Night only" (off by default): the 5-minute Musaned and LMIS reads wait
 * for the night window too; a person's Check now still runs at once.
 * Settings row night_checks = { on, from: 'HH:MM', to: 'HH:MM', only: bool }; night_checks_day = the last night it ran.
 * Off: ADAL_NIGHT_CHECKS=0 (nothing at night, nothing held by day).
 */
export const nightOn = (env = process.env) => env.ADAL_NIGHT_CHECKS !== '0'
export const DEFAULTS = { on: true, from: '01:00', to: '05:00', only: false }
const KEY = 'night_checks', DAY = 'night_checks_day'

export async function readNight(db) {
  try { return { ...DEFAULTS, ...JSON.parse((await db('settings').where('key', KEY).first())?.value || '{}') } } catch { return { ...DEFAULTS } }
}
async function put(db, key, value) {
  const now = new Date().toISOString()
  if (await db('settings').where('key', key).first()) await db('settings').where('key', key).update({ value, updated_at: now })
  else await db('settings').insert({ key, value, created_at: now, updated_at: now })
}
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
export async function saveNight(db, v = {}) {
  const cur = await readNight(db)
  const next = { on: v.on ?? cur.on, from: HHMM.test(v.from || '') ? v.from : cur.from, to: HHMM.test(v.to || '') ? v.to : cur.to, only: v.only ?? cur.only }
  next.on = !!next.on; next.only = !!next.only
  await put(db, KEY, JSON.stringify(next))
  return next
}

const mins = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }
/** Is this local time inside the night window (it may cross midnight)? */
export function inWindow(d, from, to) {
  const t = d.getHours() * 60 + d.getMinutes(), a = mins(from), b = mins(to)
  return a <= b ? t >= a && t < b : t >= a || t < b
}
/** The night a time belongs to (its evening's date): a window crossing midnight is one night. */
export function nightOf(d, from) {
  const x = new Date(d)
  if (d.getHours() * 60 + d.getMinutes() < mins(from)) x.setDate(x.getDate() - 1)
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
}

/** Held by day ("night only" on, outside the window)? For the 5-minute Musaned and LMIS reads. */
export async function nightBlocks(db, now = new Date()) {
  if (!nightOn()) return false
  const s = await readNight(db)
  return s.on && s.only && !inWindow(now, s.from, s.to)
}

/** One look: inside the window and not run this night → the sweep. → what it did. */
export async function nightTick(db, { now = new Date(), sweep = null } = {}) {
  if (!nightOn()) return 'off'
  const s = await readNight(db)
  if (!s.on || !inWindow(now, s.from, s.to)) return 'not now'
  const night = nightOf(now, s.from)
  if ((await db('settings').where('key', DAY).first())?.value === night) return 'done tonight'
  await put(db, DAY, night)   // (taken first: one run a night, whatever the sweep says)
  const run = sweep || (async (d) => (await import('./statusSweep.js')).runSweep(d))
  console.log(`[night] the night's read-only checks (${s.from}–${s.to}): Musaned, LMIS, Wafid`)
  const r = await run(db)
  return r?.busy ? 'a sweep was going' : 'ran'
}

let timer = null
export function startNightChecks(db) {
  if (timer || !nightOn()) return
  const go = async () => { try { if (!(await import('./mainPC.js')).isFollower()) await nightTick(db) } catch (e) { console.warn('[night]', e.message) } }
  timer = setInterval(go, 60e3); timer.unref?.()
  console.log('[night] the read-only checks run at night, at the time set in Settings (off: ADAL_NIGHT_CHECKS=0)')
}
