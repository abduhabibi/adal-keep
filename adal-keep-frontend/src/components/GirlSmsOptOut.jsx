import { useEffect, useState } from 'react'
import api from '../services/api'

/** On her page: no SMS to her (the per-girl opt-out of services/girlSms.js). Shows only when SMS to the girls is switched on. */
export default function GirlSmsOptOut({ profileId }) {
  const [out, setOut] = useState(null), [on, setOn] = useState(false)
  useEffect(() => {
    api.get('/girl-sms', { params: { limit: 1 } }).then(r => setOn(!!r.data?.settings?.enabled)).catch(() => {})
    api.get(`/girl-sms/optout/${profileId}`).then(r => setOut(!!r.data?.out)).catch(() => {})
  }, [profileId])
  if (!on || out === null) return null
  const flip = (v) => api.put(`/girl-sms/optout/${profileId}`, { out: v }).then(() => setOut(v)).catch(() => {})
  return <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300" data-girl-sms-optout><input type="checkbox" checked={out} onChange={e => flip(e.target.checked)} /> No SMS to her</label>
}
