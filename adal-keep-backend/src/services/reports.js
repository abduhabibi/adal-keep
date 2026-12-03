/**
 * The reports page (the owner, 2026-12-03, #15): girls reaching each stage month by month, per broker, per agent
 * (the recruitment office that chose her on Musaned), the average days each step takes, and the money totals
 * (only for a role that may see money). Read only, a few queries for all of it (no query per girl or month).
 * Stages and the day each is reached: registered (created), on Musaned (its first finished "add candidate" run),
 * chosen (chosen_at), medical (the Wafid appointment day), Tasheer (its appointment day).
 * Off: ADAL_REPORTS=0 → 404.
 */
export const reportsOn = (env = process.env) => env.ADAL_REPORTS !== '0'
const err = (msg, status) => Object.assign(new Error(msg), { status })
export const STAGES = [
  { key: 'registered', label: 'Registered' },
  { key: 'musaned', label: 'On Musaned' },
  { key: 'chosen', label: 'Chosen' },
  { key: 'medical', label: 'Medical' },
  { key: 'tasheer', label: 'Tasheer' },
]
const dayOf = (v) => { if (!v) return null; const s = String(v); const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`; const t = new Date(s); return isNaN(t) ? null : t.toISOString().slice(0, 10) }
const monthsBack = (n, now = new Date()) => Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (n - 1 - i), 1)); return d.toISOString().slice(0, 7) })
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5

export async function summary(db, { months = 12, may_money = false, now = new Date() } = {}) {
  if (!reportsOn()) throw err('Reports are switched off on this PC', 404)
  const n = Math.min(Math.max(Number(months) || 12, 1), 36)
  const cols = new Set((await db.raw('PRAGMA table_info(profiles)')).map(c => c.name))
  const want = ['id', 'created_at', 'chosen_at', 'wafid_appt_date', 'tasheer_date', 'broker_id', 'musaned_pro'].filter(c => cols.has(c))
  const [profiles, runs, brokers] = await Promise.all([
    db('profiles').select(want),
    db.schema.hasTable('automation_queue').then(h => (h ? db('automation_queue').where({ workflow_id: 'musaned_add_candidate', status: 'done' }).groupBy('profile_id').select('profile_id', db.raw('MIN(COALESCE(finished_at, updated_at, created_at)) as at')) : [])),
    db.schema.hasTable('brokers').then(h => (h ? db('brokers').select('id', 'name') : [])),
  ])
  const musaned = new Map(runs.map(r => [r.profile_id, dayOf(r.at)]))
  const girls = profiles.map(p => ({
    p,
    at: { registered: dayOf(p.created_at), musaned: musaned.get(p.id) || null, chosen: dayOf(p.chosen_at), medical: dayOf(p.wafid_appt_date), tasheer: dayOf(p.tasheer_date) },
  }))
  const ms = monthsBack(n, now), idx = new Map(ms.map((m, i) => [m, i]))
  const per_month = STAGES.map(s => ({ ...s, counts: ms.map(() => 0) }))
  for (const g of girls) STAGES.forEach((s, i) => { const d = g.at[s.key]; const at = d && idx.get(d.slice(0, 7)); if (at != null) per_month[i].counts[at]++ })

  const bName = new Map(brokers.map(b => [b.id, b.name]))
  const tally = (keyOf) => {
    const m = new Map()
    for (const g of girls) {
      const k = keyOf(g.p); if (!k) continue
      const t = m.get(k) || { name: k, girls: 0, musaned: 0, chosen: 0, medical: 0 }
      t.girls++; if (g.at.musaned) t.musaned++; if (g.at.chosen) t.chosen++; if (g.at.medical) t.medical++
      m.set(k, t)
    }
    return [...m.values()].sort((a, b) => b.girls - a.girls || a.name.localeCompare(b.name))
  }
  const per_broker = tally(p => (p.broker_id ? bName.get(p.broker_id) || `Broker ${p.broker_id}` : 'No broker'))
  const per_agent = tally(p => String(p.musaned_pro || '').trim() || null)

  const step_days = STAGES.slice(1).map((s, i) => {
    const from = STAGES[i].key
    const d = girls.map(g => (g.at[from] && g.at[s.key] ? daysBetween(g.at[from], g.at[s.key]) : null)).filter(x => x != null && x >= 0 && x < 1000)
    return { from: STAGES[i].label, to: s.label, girls: d.length, avg_days: d.length ? Math.round((d.reduce((a, b) => a + b, 0) / d.length) * 10) / 10 : null }
  })

  let money = null
  if (may_money) {
    const { perGirl, moneyOn } = await import('./money.js')
    if (moneyOn()) {
      money = {}
      for (const g of await perGirl(db)) for (const [c, t] of Object.entries(g.totals)) {
        const m = (money[c] ||= { cost: 0, income: 0, profit: 0, girls: 0 })
        m.cost += t.cost; m.income += t.income; m.profit += t.profit; m.girls++
      }
      for (const m of Object.values(money)) for (const k of ['cost', 'income', 'profit']) m[k] = Math.round(m[k] * 100) / 100
    }
  }
  return { months: ms, per_month, per_broker, per_agent, step_days, money, total_girls: girls.length }
}
