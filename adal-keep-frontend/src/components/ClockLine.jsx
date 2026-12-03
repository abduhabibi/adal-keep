import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'

// "Open until" (backend services/openClock.js; off: ADAL_CLOCK=0). A calm line 7, 3 and 1 days before the date; after it,
// a red line for the 3 grace days, then view-only (look and print). Adal's 5-digit code opens it again, no internet needed.
// No price, no pay screen.
const day = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

export default function ClockLine() {
  const [st, setSt] = useState(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => api.get('/clock', { adalNoCache: true, timeout: 8000 }).then(r => setSt(r.data)).catch(() => {})
  useEffect(() => {
    if (window.__ADAL_CLOUD || import.meta.env.VITE_ADMIN) return
    load(); const t = setInterval(load, 60000); return () => clearInterval(t)
  }, [])
  if (!st?.on || st.never || st.mode === 'open') return null
  if (st.mode === 'warn' && ![7, 3, 1].includes(st.daysLeft)) return null
  const send = async (e) => {
    e.preventDefault(); setBusy(true)
    try { const { data } = await api.post('/clock/code', { code }); toast.success(data.until ? `Open until ${day(data.until)}` : 'Open — it never ends'); setCode(''); setSt(data.state) }
    catch (err) { toast.error(err.response?.data?.error || 'That code did not work') }
    setBusy(false)
  }
  const red = st.mode !== 'warn'
  return (
    <div data-clock-line={st.mode} className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm ${red ? 'bg-rose-600 text-white' : 'bg-sky-50 text-sky-900 dark:bg-sky-900/30 dark:text-sky-100'}`}>
      <span className="font-semibold">
        {st.mode === 'warn' && <>Adal Keep is open until {day(st.until)} — call Adal {st.phone}</>}
        {st.mode === 'grace' && <>Adal Keep's open-until date ({day(st.until)}) has passed. From {day(st.graceEnds)} it can only be looked at. Call Adal {st.phone}.</>}
        {st.mode === 'view-only' && <>View-only: you can look and print, not change. Call Adal {st.phone} for the code.</>}
      </span>
      {red && st.hasCodes && (
        <form onSubmit={send} className="flex items-center gap-2">
          <input value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 5))} inputMode="numeric" placeholder="5-digit code" aria-label="Adal's 5-digit code"
            className="w-28 rounded-md px-2 py-1 text-center font-mono text-slate-900" />
          <button type="submit" disabled={busy || code.length !== 5} className="rounded-md bg-white/90 px-3 py-1 font-semibold text-rose-700 disabled:opacity-60">Open</button>
        </form>
      )}
    </div>
  )
}
