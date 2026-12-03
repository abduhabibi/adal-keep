import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { useAuth } from '../context/AuthContext'

// Nobody at the PC for the set minutes (Settings; default never since 2026-12-03; backend routes/idleSignOut.js): the signed-in employee is
// signed out — the next person signs in with their own password. Off: ADAL_IDLE_SIGNOUT=0 (minutes 0).
const EVENTS = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel', 'scroll']
export default function IdleSignOut() {
  const { activeEmployee, setActiveEmployee, setCurrentUser } = useAuth()
  const [minutes, setMinutes] = useState(0)
  const last = useRef(Date.now())
  useEffect(() => {
    if (window.__ADAL_CLOUD || import.meta.env.VITE_ADMIN) return
    const look = () => api.get('/idle-signout', { adalNoCache: true }).then(r => setMinutes(Number(r.data?.minutes) || 0)).catch(() => {})
    look(); const t = setInterval(look, 5 * 60000); return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (!minutes || !activeEmployee?.id) return
    const seen = () => { last.current = Date.now() }
    seen()
    for (const e of EVENTS) window.addEventListener(e, seen, { passive: true })
    const t = setInterval(async () => {
      if (Date.now() - last.current < minutes * 60000) return
      last.current = Date.now()
      const serial = (() => { try { return localStorage.getItem('adal_device_serial') } catch { return null } })()
      try { await api.post('/employees/device-logout', { deviceSerial: serial }) } catch {}
      try { await api.post('/auth/logout') } catch {}
      setActiveEmployee(null); setCurrentUser?.(null)
      try { window.dispatchEvent(new Event('adal-staff-changed')) } catch {}
      toast(`Signed out: nobody was at the PC for ${minutes} minutes.`, { icon: '🔒', duration: 8000 })
    }, 15000)
    return () => { clearInterval(t); for (const e of EVENTS) window.removeEventListener(e, seen) }
  }, [minutes, activeEmployee?.id])
  return null
}

/** Settings: the minutes (who may change settings). */
export function IdleSignOutSetting() {
  const [m, setM] = useState(null)
  useEffect(() => { api.get('/idle-signout', { adalNoCache: true }).then(r => setM(r.data.minutes)).catch(() => {}) }, [])
  if (m == null) return null
  const save = async (v) => { try { const r = await api.put('/idle-signout', { minutes: v }); setM(r.data.minutes); toast.success('Saved') } catch (e) { toast.error(e.response?.data?.error || 'Could not save') } }
  return (
    <div data-idle-signout="" className="rounded-xl border border-slate-200 bg-white p-4 text-sm dark:border-slate-700 dark:bg-slate-900">
      <b>Sign out when nobody is at the PC</b>
      <p className="mt-1 text-xs text-slate-500">The signed-in employee is signed out after this long with no mouse, key or touch.</p>
      <select value={m} onChange={e => save(Number(e.target.value))} className="mt-2 rounded-lg border p-2 dark:bg-slate-800">
        {[[0, 'Never'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        {![0, 10, 15, 30, 60, 120, 240].includes(m) && <option value={m}>{m} minutes</option>}
      </select>
    </div>
  )
}
