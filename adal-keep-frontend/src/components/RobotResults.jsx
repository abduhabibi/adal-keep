/**
 * The robots' results (backend services/robotResults.js), on the Robot history page: each site's success rate over
 * the last 14 days, its last days, the average time of a run that worked, and why runs failed, in plain words.
 * Off on a PC: adal-off "robot-results"; on the server ADAL_ROBOT_RESULTS=0.
 */
import { useEffect, useState } from 'react'
import api from '../services/api'
import { off } from '../lib/offSwitch'

const mins = (s) => s == null ? '—' : s < 90 ? `${s} s` : `${Math.round(s / 60)} min`
const tone = (r) => r == null ? 'text-slate-400' : r >= 80 ? 'text-emerald-700 dark:text-emerald-300' : r >= 50 ? 'text-amber-700 dark:text-amber-300' : 'text-red-600 dark:text-red-400'

export default function RobotResults() {
  const [data, setData] = useState(null)
  const [open, setOpen] = useState(null)
  // Taken off the Robot history page (the owner, 2026-12-03: "remove how the robots did from robot history"): shown
  // only with adal-off "robot-results-removed" (the removal switched off). The route stays.
  const shown = off('robot-results-removed') && !off('robot-results')
  useEffect(() => { if (shown) api.get('/robot-results', { adalNoCache: true }).then(r => setData(r.data)).catch(() => {}) }, [])
  if (!shown || !data?.on || !data.sites?.length) return null
  return (
    <section className="panel rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800" data-robot-results>
      <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">How the robots did <span className="text-sm font-normal text-slate-400">· last {data.days} days</span></h2>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {data.sites.map(s => (
          <button key={s.site} type="button" onClick={() => setOpen(o => o === s.site ? null : s.site)} aria-expanded={open === s.site}
            className="rounded-xl border border-slate-200 p-3 text-left hover:border-teal-400 dark:border-slate-700">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-white">{s.site}</span>
              <span className={`text-lg font-bold ${tone(s.rate)}`}>{s.rate == null ? '—' : `${s.rate}%`}</span>
            </div>
            <p className="text-xs text-slate-500">{s.done} worked · {s.failed} failed · a run takes {mins(s.avg_s)}</p>
            {s.reasons[0] && <p className="mt-1 truncate text-xs text-red-600 dark:text-red-400" title={s.reasons[0].reason}>Most often: {s.reasons[0].reason} ({s.reasons[0].n})</p>}
            {open === s.site && (
              <div className="mt-2 space-y-2 border-t border-slate-100 pt-2 text-xs dark:border-slate-700">
                {s.reasons.length > 0 && <ul className="space-y-0.5">{s.reasons.map(r => <li key={r.reason}>✗ {r.reason} — {r.n}</li>)}</ul>}
                <ul className="space-y-0.5 text-slate-600 dark:text-slate-300">{s.days.slice(0, 7).map(d => <li key={d.day}>{d.day}: <span className={tone(d.rate)}>{d.rate == null ? '—' : `${d.rate}%`}</span> ({d.done} ✓ · {d.failed} ✗)</li>)}</ul>
              </div>
            )}
          </button>
        ))}
      </div>
    </section>
  )
}
