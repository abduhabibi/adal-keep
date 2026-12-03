/**
 * Settings → Portals → Robots at night (backend services/nightChecks.js): when the read-only checks run (Musaned,
 * LMIS, Wafid — every girl's status), and "night only" to keep the PCs free by day. Off: ADAL_NIGHT_CHECKS=0.
 */
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'

export default function NightChecksCard() {
  const [s, setS] = useState(null)
  useEffect(() => { api.get('/night-checks').then(r => setS(r.data)).catch(() => {}) }, [])
  if (!s?.enabled) return null
  const save = (v) => api.put('/night-checks', v).then(r => { setS(x => ({ ...x, ...r.data })); toast.success('Saved', { id: 'night' }) }).catch(() => toast.error('Could not save', { id: 'night' }))
  const box = 'rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-900'
  return (
    <section className="panel p-4 sm:p-6" data-night-checks>
      <h2 className="font-display text-lg font-bold">🌙 Robots at night</h2>
      <p className="mt-1 text-sm text-slate-500">Every night every girl's status is read — Musaned, then LMIS, then Wafid — read only, where each is already signed in. Nothing is pressed or sent.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!s.on} onChange={e => save({ on: e.target.checked })} /> On</label>
        <label className="flex items-center gap-2">From <input type="time" className={box} value={s.from} onChange={e => save({ from: e.target.value })} /></label>
        <label className="flex items-center gap-2">to <input type="time" className={box} value={s.to} onChange={e => save({ to: e.target.value })} /></label>
        <label className="flex items-center gap-2" title="The 5-minute Musaned and LMIS reads also wait for the night. Check now still works at once."><input type="checkbox" checked={!!s.only} onChange={e => save({ only: e.target.checked })} /> Night only (PCs free by day)</label>
      </div>
      <p className="mt-2 text-xs text-slate-400">{s.last_night ? `Last ran: the night of ${s.last_night}` : 'Not run yet'}</p>
    </section>
  )
}
