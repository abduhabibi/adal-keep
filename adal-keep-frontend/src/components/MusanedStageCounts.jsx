import { useEffect, useState } from 'react'
import api from '../services/api'

// How many girls are on each Musaned contract stage, and in all (GET /automations/stage-counts: one grouped count on the server,
// ADAL_STAGE_COUNTS=0 off). Asked every 8 s while the window is shown, so a girl the chosen check moves shows on her new stage a moment later.
const TABS = [['epro', 'EPRO Approval'], ['epro_approved', 'EPRO Approved'], ['fmol', 'FMOL Approval'], ['fmol_approved', 'FMOL Approved'], ['embassy', 'Sent to Saudi Embassy'], ['visa_issued', 'Visa Issued'], ['arrived', 'Arrived KSA']]

export default function MusanedStageCounts() {
  const [d, setD] = useState(null)
  useEffect(() => {
    if (window.__ADAL_CLOUD || import.meta.env.VITE_ADMIN) return
    let alive = true, timer
    const look = async () => {
      try { if (!document.hidden) { const r = await api.get('/automations/stage-counts', { adalNoCache: true, timeout: 8000 }); if (alive) setD(r.data) } } catch {}
      if (alive) timer = setTimeout(look, 8000)
    }
    look()
    return () => { alive = false; clearTimeout(timer) }
  }, [])
  if (!d?.enabled || !d.total) return null
  return (
    <div data-stage-counts="" className="mb-3 flex flex-wrap items-center gap-1.5 text-xs" aria-label="Girls on each Musaned stage">
      {TABS.map(([k, label]) => (
        <span key={k} className="rounded-full border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
          {label} <span className="tabular-nums font-bold">({d.counts?.[k] || 0})</span>
        </span>
      ))}
      <span className="rounded-full bg-indigo-100 px-2.5 py-1 font-bold text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-200">Total ({d.total})</span>
    </div>
  )
}
