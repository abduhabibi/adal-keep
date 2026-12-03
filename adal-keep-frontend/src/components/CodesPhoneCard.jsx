import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import Card from './shared/Card'

/** Settings: which phone is the agency's codes phone (the one whose SMS codes go to every PC). Off: ADAL_CODES_PHONE=0 on the PC. */
export default function CodesPhoneCard() {
  const [d, setD] = useState(null)
  const load = () => api.get('/codes-phone').then(r => setD(r.data)).catch(() => setD(false))
  useEffect(() => { load() }, [])
  if (!d) return null
  const pick = (p) => api.put('/codes-phone', { device: p.device, name: p.name || 'Phone' }).then(() => { toast.success('Codes phone set'); load() }).catch(e => toast.error(e.response?.data?.error || e.message))
  const any = () => api.delete('/codes-phone').then(() => { toast.success('Any phone'); load() }).catch(() => {})
  return (
    <Card data-codes-phone>
      <h2 className="font-display text-lg font-bold mb-2">Codes phone</h2>
      <p className="mb-3 text-sm">{d.current ? <>✅ <b translate="no">{d.current.name || 'A phone'}</b></> : 'Any phone'}</p>
      {d.seen.length === 0 ? <p className="text-xs text-slate-500">No phone has sent a code yet.</p> : (
        <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
          {d.seen.map(p => (
            <li key={p.device} className="flex items-center justify-between gap-2 py-2">
              <span translate="no">{p.name || 'Phone'} <span className="text-xs text-slate-400">{new Date(p.at).toLocaleString()}</span></span>
              {d.current?.device === p.device ? <span className="text-xs font-semibold text-teal-700">Codes phone</span> : <button type="button" onClick={() => pick(p)} className="rounded-lg bg-teal-600 px-3 py-1 text-xs font-semibold text-white">Use this</button>}
            </li>
          ))}
        </ul>
      )}
      {d.current && <button type="button" onClick={any} className="mt-3 text-xs text-slate-500 underline">Any phone</button>}
    </Card>
  )
}
