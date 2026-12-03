/**
 * Reports (the owner, 2026-12-03, #15): girls reaching each stage month by month, per broker, per agent, the
 * average days each step takes, and the money totals (only for a role that may see money). Plain bars, Print
 * and Excel. Off: ADAL_REPORTS=0 on the PC (the page says so) / ?adal_off=reports (no menu entry).
 */
import { useEffect, useRef, useState } from 'react'
import api from '../services/api'
import ExcelButton from '../components/ExcelButton'
import RecentActivity from '../components/RecentActivity'
import { fmtMoney } from '../lib/money'

const COLORS = ['#0f766e', '#2563eb', '#d97706', '#9333ea', '#dc2626']
const monthName = (ym) => { const [y, m] = ym.split('-'); return new Date(Date.UTC(+y, +m - 1, 1)).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' }) }

export default function ReportsPage() {
  const [months, setMonths] = useState(12)
  const [r, setR] = useState(null)
  const [error, setError] = useState('')
  const wide = useRef(null)   // the month table: the newest months in sight (narrow windows scroll left for older ones)
  useEffect(() => { const el = wide.current; if (el) el.scrollLeft = document.documentElement.dir === 'rtl' ? -el.scrollWidth : el.scrollWidth }, [r])
  useEffect(() => {
    setR(null); setError('')
    api.get('/reports/summary', { params: { months }, adalNoCache: true }).then(x => setR(x.data))
      .catch(e => setError(e?.response?.status === 404 ? 'Reports are switched off on this PC.' : (e?.response?.data?.error || e.message)))
  }, [months])

  const sheets = () => r && [
    { name: 'By month', rows: [['Stage', ...r.months.map(monthName)], ...r.per_month.map(s => [s.label, ...s.counts])] },
    { name: 'Days per step', rows: [['From', 'To', 'Girls', 'Average days'], ...r.step_days.map(s => [s.from, s.to, s.girls, s.avg_days ?? ''])] },
    { name: 'By broker', rows: [['Broker', 'Girls', 'On Musaned', 'Chosen', 'Medical'], ...r.per_broker.map(b => [b.name, b.girls, b.musaned, b.chosen, b.medical])] },
    { name: 'By agent', rows: [['Agent', 'Girls', 'On Musaned', 'Chosen', 'Medical'], ...r.per_agent.map(b => [b.name, b.girls, b.musaned, b.chosen, b.medical])] },
    ...(r.money ? [{ name: 'Money', rows: [['Currency', 'Girls', 'Costs', 'Received from the agent', 'Profit'], ...Object.entries(r.money).map(([c, m]) => [c, m.girls, m.cost, m.income, m.profit])] }] : []),
  ]

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-16" data-reports-page>
      {/* Print: only the report, not the menu or the bars around it. */}
      <style>{'@media print { aside, header, nav, .ak-side, .print\\:hidden { display: none !important } main { margin: 0 !important; padding: 0 !important } }'}</style>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-2xl font-bold">Reports</h1>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <select value={months} onChange={e => setMonths(+e.target.value)} aria-label="Months" className="field rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900">
            {[3, 6, 12, 24].map(n => <option key={n} value={n}>Last {n} months</option>)}
          </select>
          <button type="button" onClick={() => window.print()} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium dark:border-slate-600">Print</button>
          {r && <ExcelButton name="Adal Keep reports" rows={() => sheets()} />}
        </div>
      </div>
      {error ? <p className="rounded-xl bg-amber-50 px-4 py-6 text-center text-amber-800 dark:bg-amber-900/20 dark:text-amber-200">{error}</p>
        : !r ? <p className="text-slate-500">Loading…</p> : (<>
          <p className="text-sm text-slate-500">{r.total_girls} girls in all.</p>
          <Box title="Girls reaching each stage, month by month">
            <div className="overflow-x-auto" ref={wide}>
              <table className="w-full text-sm" data-report="months">
                <thead><tr><th className="py-1 pe-3 text-start">Stage</th>{r.months.map(m => <th key={m} className="px-0.5 py-1 text-center text-xs font-medium text-slate-500">{monthName(m)}</th>)}</tr></thead>
                <tbody>{r.per_month.map((s, i) => {
                  const top = Math.max(1, ...s.counts)
                  return (
                    <tr key={s.key}>
                      <td className="whitespace-nowrap py-1 pe-3 font-medium">{s.label}</td>
                      {s.counts.map((n, j) => (
                        <td key={j} className="px-0.5 py-1 align-bottom text-center">
                          <div className="mx-auto flex h-12 w-5 items-end"><div className="w-full rounded-t" style={{ height: `${(n / top) * 100}%`, minHeight: n ? 3 : 0, background: COLORS[i % COLORS.length] }} /></div>
                          <div className="text-xs">{n || ''}</div>
                        </td>
                      ))}
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
          </Box>
          <Box title="Average days each step takes">
            <Bars rows={r.step_days.map(s => ({ label: `${s.from} → ${s.to}`, value: s.avg_days, note: s.avg_days == null ? 'no girl yet' : `${s.avg_days} days · ${s.girls} girls` }))} />
          </Box>
          <div className="grid gap-5 md:grid-cols-2">
            <Box title="By broker"><Tally rows={r.per_broker} who="Broker" /></Box>
            <Box title="By agent (the office that chose her)"><Tally rows={r.per_agent} who="Agent" /></Box>
          </div>
          {/* Who did what, newest first (components/RecentActivity.jsx; only a role with "see reports"; off: ?adal_off=recent). */}
          <RecentActivity />
          {r.money && (
            <Box title="Money">
              {!Object.keys(r.money).length ? <p className="text-sm text-slate-500">No money written yet.</p> : (
                <div className={`grid gap-2 ${Object.keys(r.money).length > 1 ? 'sm:grid-cols-2' : ''}`}>{Object.entries(r.money).map(([c, m]) => (
                  <div key={c} className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800" data-report-money={c}>
                    <div className="flex justify-between gap-3"><span>Girls</span><span>{m.girls}</span></div>
                    <div className="flex justify-between gap-3"><span>Costs</span><span className="whitespace-nowrap">{fmtMoney(m.cost, c)}</span></div>
                    <div className="flex justify-between gap-3"><span>Received from the agent</span><span className="whitespace-nowrap">{fmtMoney(m.income, c)}</span></div>
                    <div className={`flex justify-between gap-3 font-bold ${m.profit < 0 ? 'text-red-600' : 'text-emerald-700'}`}><span>Profit</span><span className="whitespace-nowrap">{fmtMoney(m.profit, c)}</span></div>
                  </div>
                ))}</div>
              )}
            </Box>
          )}
        </>)}
    </div>
  )
}

const Box = ({ title, children }) => (
  <section className="panel space-y-3 p-4 print:shadow-none"><h2 className="font-semibold">{title}</h2>{children}</section>
)
function Bars({ rows }) {
  const top = Math.max(1, ...rows.map(r => r.value || 0))
  return (
    <div className="space-y-2">{rows.map(r => (
      <div key={r.label} className="text-sm">
        <div className="flex justify-between gap-2"><span>{r.label}</span><span className="text-slate-500">{r.note}</span></div>
        <div className="h-3 rounded bg-slate-100 dark:bg-slate-800"><div className="h-3 rounded bg-teal-600" style={{ width: `${((r.value || 0) / top) * 100}%` }} /></div>
      </div>
    ))}</div>
  )
}
function Tally({ rows, who }) {
  if (!rows.length) return <p className="text-sm text-slate-500">Nobody yet.</p>
  const top = Math.max(1, ...rows.map(r => r.girls))
  return (
    <table className="w-full text-sm">
      <thead><tr className="text-slate-500"><th className="py-1 text-start font-medium">{who}</th><th className="py-1 text-end font-medium">Girls</th><th className="py-1 text-end font-medium">Chosen</th></tr></thead>
      <tbody>{rows.slice(0, 30).map(r => (
        <tr key={r.name}>
          <td className="py-1 pe-2"><div className="truncate">{r.name}</div><div className="h-1.5 rounded bg-teal-600/70" style={{ width: `${(r.girls / top) * 100}%` }} /></td>
          <td className="py-1 text-end">{r.girls}</td><td className="py-1 text-end">{r.chosen}</td>
        </tr>
      ))}</tbody>
    </table>
  )
}
