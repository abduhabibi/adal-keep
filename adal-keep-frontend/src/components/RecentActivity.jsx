/**
 * "Recent" on the reports page (the owner, 2026-12-03: "who have done what"): newest first — who (the employee, or
 * "robot on <PC>"), what in plain words, which girl (her page), when; by employee and by day; "Older" for the next
 * page. Shown only to a role with "see reports" (the PC answers 403 to others, and this part is not shown).
 * Off: ADAL_REPORTS_RECENT=0 on the PC / ?adal_off=recent.
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../services/api'
import { off } from '../lib/offSwitch'

const when = (at) => { const t = new Date(at); return isNaN(t) ? String(at || '') : `${t.toLocaleDateString('en-CA')} ${t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` }

export default function RecentActivity() {
  const [rows, setRows] = useState(null)     // null: loading · false: not for this role / switched off
  const [next, setNext] = useState(null)
  const [people, setPeople] = useState([])
  const [who, setWho] = useState('')
  const [day, setDay] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ask = (before) => api.get('/reports/recent', { params: { who: who || undefined, day: day || undefined, before, people: people.length ? undefined : 1, limit: 50 }, adalNoCache: true })
  useEffect(() => {
    if (off('recent')) { setRows(false); return }
    let live = true
    setRows(r => (r === false ? r : null)); setError('')
    ask().then(x => { if (!live) return; setRows(x.data.rows); setNext(x.data.next); if (x.data.people) setPeople(x.data.people) })
      .catch(e => { if (!live) return; if ([403, 404].includes(e?.response?.status)) setRows(false); else { setRows([]); setError(e?.response?.data?.error || e.message) } })
    return () => { live = false }
  }, [who, day]) // eslint-disable-line react-hooks/exhaustive-deps
  if (rows === false) return null
  const older = async () => {
    setBusy(true)
    try { const x = await ask(next); setRows(r => [...r, ...x.data.rows]); setNext(x.data.next) } catch (e) { setError(e?.response?.data?.error || e.message) } finally { setBusy(false) }
  }
  return (
    <section className="panel space-y-3 p-4 print:shadow-none" data-report-recent>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Recent: who did what</h2>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <select value={who} onChange={e => setWho(e.target.value)} aria-label="Employee" className="field rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900">
            <option value="">Everyone</option>
            <option value="__robots__">Robots by themselves</option>
            {people.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <input type="date" value={day} onChange={e => setDay(e.target.value)} aria-label="Day" className="field rounded-lg border border-slate-300 px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900" />
          {(who || day) && <button type="button" onClick={() => { setWho(''); setDay('') }} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-600">All</button>}
        </div>
      </div>
      {error && <p className="text-sm text-amber-700">{error}</p>}
      {rows === null ? <p className="text-sm text-slate-500">Loading…</p> : !rows.length ? <p className="text-sm text-slate-500">Nothing done{day ? ' that day' : ''}{who ? ' by them' : ''} yet.</p> : (
        <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
          {rows.map(r => (
            <li key={r.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2" data-recent-row={r.source}>
              <span className="w-32 shrink-0 text-xs text-slate-500">{when(r.at)}</span>
              <span className="font-semibold" translate="no">{r.who}</span>
              <span className="min-w-0 flex-1">{r.what}</span>
              {r.profile_id ? <Link to={`/profiles/${r.profile_id}`} className="text-teal-700 underline dark:text-teal-400" translate="no">{r.profile_name || `#${r.profile_id}`}</Link> : null}
            </li>
          ))}
        </ul>
      )}
      {next && rows?.length > 0 && (
        <button type="button" onClick={older} disabled={busy} className="w-full rounded-lg border border-slate-300 py-2 text-sm font-medium disabled:opacity-60 dark:border-slate-600 print:hidden">{busy ? 'Loading…' : 'Older'}</button>
      )}
    </section>
  )
}
