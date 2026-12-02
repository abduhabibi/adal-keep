import { useEffect, useState } from 'react'
import api from '../services/api'

/**
 * Who changed what (backend services/auditLog.js; off: ADAL_AUDIT_LOG=0): the newest changes first — who, from where,
 * what, which fields (names only, never values). For an employee who may manage staff. profileId: only hers.
 */
export default function AuditList({ profileId = null, title = 'Who changed what' }) {
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [more, setMore] = useState(true)
  const load = (before) => api.get('/audit', { params: { limit: 100, ...(profileId ? { profile_id: profileId } : {}), ...(before ? { before } : {}) }, adalNoCache: true })
    .then(r => { if (r.data.enabled === false) { setRows([]); setErr('The record of changes is turned off on this PC.'); return } setRows(x => [...(before ? x || [] : []), ...r.data.rows]); setMore(r.data.rows.length === 100) })
    .catch(e => { setErr(e.response?.data?.error || 'Could not load the changes'); setRows([]) })
  useEffect(() => { load() }, [profileId])
  return (
    <div data-audit="" className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
      <h2 className="mb-2 text-base font-bold text-slate-800 dark:text-slate-100">{title}</h2>
      {err && <p className="text-sm text-amber-700">{err}</p>}
      {rows == null && <p className="text-sm text-slate-500">Loading…</p>}
      {rows?.length === 0 && !err && <p className="text-sm text-slate-500">No changes recorded yet.</p>}
      {rows?.length > 0 && (
        <div className="max-h-[60vh] overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-white dark:bg-slate-900"><tr className="text-slate-500"><th className="py-1 pr-2">When</th><th className="pr-2">Who</th><th className="pr-2">From</th><th className="pr-2">What</th><th>Fields</th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className={`border-t border-slate-100 dark:border-slate-800 ${r.method === 'DELETE' ? 'text-rose-700 dark:text-rose-300' : ''}`}>
                  <td className="whitespace-nowrap py-1 pr-2">{new Date(r.at).toLocaleString()}</td>
                  <td className="pr-2">{r.who}</td><td className="pr-2">{r.via}</td>
                  <td className="pr-2">{r.profile_id ? <a className="underline" href={`/profiles/${r.profile_id}`}>{r.what}</a> : r.what}</td>
                  <td className="text-slate-500">{(r.fields || []).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {more && <button type="button" className="mt-2 text-xs underline" onClick={() => load(rows[rows.length - 1].id)}>Older</button>}
        </div>
      )}
    </div>
  )
}
