/**
 * Every day, the agencies past 21 days (the owner, 2026-12-01: "make adal admin to tell me when an
 * agency is over 21 days, every day for every agency"): each agency whose first PC started more than
 * 21 days ago — its name, the day count and its last PC beat — as a banner and a list in Admin, again
 * every day, until the owner marks it "paid / OK". From that mark it counts again: 182 days, or the
 * days the owner chooses. It only tells: nothing here locks anything (locking is the Lock button only).
 * Off: ADAL_ADMIN_DAY21=0 (no banner, no list).
 */
import fs from 'node:fs'
import path from 'node:path'

const DAY = 86400000
export const day21On = (env = process.env) => env.ADAL_ADMIN_DAY21 !== '0'
export const FIRST_DAYS = 21, PAID_DAYS = 182

/** Days since, whole days. */
export const daysSince = (at, now = Date.now()) => { const t = Date.parse(at || ''); return isNaN(t) ? null : Math.floor((now - t) / DAY) }

/**
 * The list for today: [{ name, pc_number, days, since, last_beat, mark }] — over its limit, most days first.
 * agencies: mainAgencies() rows ({ name, pc_number, first_seen, created_at, last_seen, ids }); beats: { agency_id: at }.
 */
export function dueToday(agencies, marks = {}, beats = {}, now = Date.now()) {
  const out = []
  for (const a of agencies) {
    const key = a.pc_number || a.id
    const mark = marks[key] || null
    const since = mark?.at || a.first_seen || a.created_at
    const days = daysSince(since, now)
    const limit = mark ? (Number(mark.days) > 0 ? Number(mark.days) : PAID_DAYS) : FIRST_DAYS
    if (days == null || days <= limit) continue
    const lastBeat = (a.ids || [a.id]).map(id => beats[id]).filter(Boolean).sort().pop() || a.last_seen || null
    out.push({ key, name: a.name || '', pc_number: a.pc_number || null, days, since, limit, started: a.first_seen || a.created_at || null, last_beat: lastBeat, mark })
  }
  return out.sort((x, y) => y.days - x.days)
}

export function day21Api({ dir, rest, mainAgencies, now = () => Date.now() }) {
  const FILE = path.join(dir, 'day21-marks.json')
  const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { return {} } }
  const write = (o) => { fs.writeFileSync(FILE + '.new', JSON.stringify(o, null, 1)); fs.renameSync(FILE + '.new', FILE) }
  async function beats(agencies) {
    const ids = agencies.flatMap(a => a.ids || [a.id]).filter(Boolean)
    if (!ids.length) return {}
    const meta = await rest('GET', `keep_meta?key=eq./_pc&agency_id=in.(${ids.join(',')})&select=agency_id,data`).catch(() => [])
    return Object.fromEntries((meta || []).filter(m => m.data?.at).map(m => [m.agency_id, m.data.at]))
  }
  return {
    routes: {
      'GET /api/day21': async () => {
        if (!day21On()) return { on: false, due: [] }
        const agencies = await mainAgencies()
        return { on: true, today: new Date(now()).toISOString().slice(0, 10), due: dueToday(agencies, read(), await beats(agencies), now()) }
      },
      // "Paid / OK": counted again from today, 182 days (or the days chosen).
      'POST /api/day21/mark': async (q, b) => {
        if (!day21On()) throw new Error('The day-21 notice is switched off (ADAL_ADMIN_DAY21=0)')
        const key = String(b.pc || b.key || '')
        if (!key) throw new Error('Which agency?')
        const days = Math.round(Number(b.days) || PAID_DAYS)
        if (days < 1 || days > 3660) throw new Error('Days: 1 to 3660')
        const all = read()
        all[key] = { at: new Date(now()).toISOString(), days, note: String(b.note || '').slice(0, 200) }
        write(all)
        return { ok: true, mark: all[key] }
      },
    },
  }
}
