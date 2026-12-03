import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import Card from './shared/Card'

/** Settings: SMS to the girls in Amharic when their status changes — off by default; the agency's phone sends them; the log of every message. */
export default function GirlSmsCard() {
  const [d, setD] = useState(null)
  const load = () => api.get('/girl-sms').then(r => setD(r.data)).catch(() => setD(false))
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [])
  if (!d || !d.settings?.allowed) return null
  const flip = (v) => api.put('/girl-sms', { enabled: v }).then(load).catch(e => toast.error(e.response?.data?.error || e.message))
  const COLOR = { sent: 'text-emerald-700', failed: 'text-red-600', skipped: 'text-slate-500', sending: 'text-sky-700', queued: 'text-amber-700' }
  return (
    <Card data-girl-sms>
      <h2 className="font-display text-lg font-bold mb-2">SMS to the girls</h2>
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={!!d.settings.enabled} onChange={e => flip(e.target.checked)} /> Send an SMS when her status changes</label>
      {d.log.length === 0 ? <p className="mt-3 text-xs text-slate-500">Nothing sent yet.</p> : (
        <ul className="mt-3 max-h-72 divide-y divide-slate-100 overflow-y-auto text-xs dark:divide-slate-800">
          {d.log.map(e => (
            <li key={e.id} className="py-1.5">
              <span className="font-semibold" translate="no">{e.name}</span> · {e.stage} · <span className={COLOR[e.status] || ''}>{e.status}{e.error ? ` — ${e.error}` : ''}</span>
              <span className="block text-slate-400">{new Date(e.at).toLocaleString()}{e.to ? ` · ${e.to}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
