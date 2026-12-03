import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'

/**
 * Phone only (Settings → This phone): "This phone sends SMS to the girls". With it on, while the app is open the phone asks the PC for the next
 * status SMS (GET /girl-sms/next), sends it with its own SIM (adal-phone sendSms) and tells the PC how it went. Needs the agency's switch (Settings →
 * SMS to the girls) and the SEND_SMS permission, asked the first time. Nothing is sent when the app is closed. Off: this switch.
 */
const plugin = () => window.Capacitor?.Plugins?.AdalDiscovery
const KEY = 'adal-girl-sms-sender'
const isOn = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }

/** The loop: one message at a time, a pause between them. */
export function useGirlSmsLoop() {
  useEffect(() => {
    if (!plugin()?.sendSms) return
    let alive = true, busy = false
    const tick = async () => {
      if (!alive || busy || !isOn() || document.hidden) return
      busy = true
      try {
        const { data } = await api.get('/girl-sms/next', { adalNoCache: true, timeout: 15000 })
        const m = data?.message
        if (m?.id) {
          let ok = false, error = ''
          try { await plugin().sendSms({ to: m.to, text: m.text }); ok = true } catch (e) { error = e?.message || String(e) }
          await api.post(`/girl-sms/${m.id}/result`, { ok, error }).catch(() => {})
          if (!ok && /permission/i.test(error)) { try { localStorage.setItem(KEY, '0') } catch {}; toast.error('Allow SMS for Adal Keep, then turn it on again') }
        }
      } catch {}
      busy = false
    }
    const t = setInterval(tick, 20000); const first = setTimeout(tick, 5000)
    return () => { alive = false; clearInterval(t); clearTimeout(first) }
  }, [])
}

export default function GirlSmsSender() {
  const [on, setOn] = useState(isOn)
  const [pc, setPc] = useState(null)
  useEffect(() => { api.get('/girl-sms').then(r => setPc(r.data?.settings)).catch(() => setPc(false)) }, [])
  if (!plugin()?.sendSms || pc === false || pc === null || !pc.allowed) return null
  const flip = (v) => { try { localStorage.setItem(KEY, v ? '1' : '0') } catch {}; setOn(v) }
  return (
    <label className="mt-3 flex items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm font-semibold dark:border-slate-700" data-girl-sms-sender>
      <input type="checkbox" checked={on} onChange={e => flip(e.target.checked)} /> This phone sends SMS to the girls
      {!pc.enabled && <span className="text-xs font-normal text-slate-500">(off in Settings on the PC)</span>}
    </label>
  )
}
