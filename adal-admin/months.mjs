/**
 * months.mjs — the record of the months given to each agency (the owner, 2026-12-03): date, months, note, in Supabase
 * (supabase/keep-months-given.sql, Admin only). Written by Admin's "Add 6 months", the day-21 "Paid / OK", the months
 * typed by hand here, and Umar's clock (source 'clock', same table: { agency_id, pc_number, months, days, until_date,
 * note, source, given_by }). Shown in Control room → Months given. A failed write never stops the giving itself.
 * Off: ADAL_ADMIN_MONTHS_RECORD=0 (nothing written, nothing shown).
 */
export const monthsOn = (env = process.env) => env.ADAL_ADMIN_MONTHS_RECORD !== '0'
const DAYS_A_MONTH = 30.44
export const monthsOf = (days) => Math.round((Number(days) / DAYS_A_MONTH) * 100) / 100
const missing = (e) => /keep_months_given|does not exist|schema cache/i.test(String(e?.message || e))

/** A row to write, checked. */
export function rowOf({ agency_id = null, pc_number = null, months = null, days = null, until_date = null, note = '', source = 'admin', given_by = 'Adal' }) {
  const d = days != null && days !== '' ? Math.round(Number(days)) : null
  const m = months != null && months !== '' ? Math.round(Number(months) * 100) / 100 : d != null ? monthsOf(d) : NaN
  if (!(m > 0 && m <= 120)) throw new Error('Months: more than 0, at most 120')
  if (!agency_id && !/^\d{6}$/.test(String(pc_number || ''))) throw new Error('Which agency?')
  return { agency_id: agency_id || null, pc_number: pc_number ? String(pc_number) : null, months: m, days: d, until_date: until_date || null,
    note: String(note || '').slice(0, 300), source: ['admin', 'day21', 'clock'].includes(source) ? source : 'admin', given_by: String(given_by || 'Adal').slice(0, 60) }
}

/** Per agency: total months and the newest row. rows newest first. */
export function totals(rows) {
  const by = {}
  for (const r of rows) {
    const k = r.agency_id || r.pc_number
    const t = by[k] ||= { months: 0, count: 0, last: null }
    t.months = Math.round((t.months + Number(r.months || 0)) * 100) / 100; t.count++
    if (!t.last || r.given_at > t.last.given_at) t.last = r
  }
  return by
}

export function monthsApi({ rest }) {
  async function record(input) {
    if (!monthsOn()) return { off: true }
    await rest('POST', 'keep_months_given', rowOf(input), { Prefer: 'return=minimal' })
    return { ok: true }
  }
  // For the buttons that give time: never throws (the giving itself already happened).
  const recordQuietly = (input) => record(input).catch(e => { console.error('[months] not recorded:', missing(e) ? 'run supabase/keep-months-given.sql' : e.message); return { error: e.message } })
  return {
    record, recordQuietly,
    routes: {
      'GET /api/months': async (q) => {
        if (!monthsOn()) return { on: false, rows: [] }
        const f = q.agency ? `&or=(agency_id.eq.${encodeURIComponent(q.agency)}${/^\d{6}$/.test(q.pc || '') ? `,pc_number.eq.${q.pc}` : ''})` : ''
        try {
          const rows = await rest('GET', `keep_months_given?select=*&order=given_at.desc&limit=${q.agency ? 200 : 1000}${f}`)
          return { on: true, rows, totals: totals(rows) }
        } catch (e) { if (missing(e)) return { on: true, missing: true, rows: [] }; throw e }
      },
      // Months given by hand (the record only: the licence's own days stay with Plans / "Add 6 months").
      'POST /api/months/add': async (q, b) => record({ agency_id: b.agency || null, pc_number: b.pc || null, months: b.months, days: b.days, note: b.note, source: 'admin' }),
    },
  }
}
