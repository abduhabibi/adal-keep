/**
 * Warnings on every page — the main PC, a Companion, a phone, Admin's windows:
 *   - no good backup for more than 48 hours (a bar until there is one; "Later"
 *     hides it for 12 hours);
 * (No licence or trial notices any more: the owner, 2026-12-01.)
 * From GET /api/safety (on a phone with the PC off: the online copy of it).
 */
import { useEffect, useState } from 'react'
import api from '../services/api'
import { backupWarning, ageText } from '../lib/safety'

const LATER = 'adal-backup-warning-later'
const laterUntil = () => { try { return Number(localStorage.getItem(LATER)) || 0 } catch { return 0 } }

export default function SafetyAlerts() {
  const [s, setS] = useState(null)
  const [now, setNow] = useState(Date.now())
  const [hiddenUntil, setHiddenUntil] = useState(laterUntil())
  const [asked, setAsked] = useState('')

  useEffect(() => {
    let gone = false
    const load = () => api.get('/safety').then(r => { if (!gone) { setS(r.data); setNow(Date.now()) } }).catch(() => {})
    load()
    const t = setInterval(load, 10 * 60 * 1000)
    const tick = setInterval(() => setNow(Date.now()), 60 * 1000)
    return () => { gone = true; clearInterval(t); clearInterval(tick) }
  }, [])

  const bw = backupWarning(s?.backup, now)
  const backUp = async () => {
    setAsked('…')
    try {
      const { data } = await api.post('/backup/run')
      setAsked(data?.message || (data?.busy ? 'A backup is going already.' : 'Backing up now.'))
    } catch (e) { setAsked(e?.response?.data?.error || e.message) }
  }

  return (
    <>
      {bw && now > hiddenUntil && (
        <div translate="no" role="alert" className="bg-amber-50 dark:bg-amber-900/30 border-b border-amber-200 dark:border-amber-800 px-4 py-2 text-sm text-amber-900 dark:text-amber-100 flex flex-wrap items-center gap-3">
          <span>
            ⚠️ <b>{bw.never ? 'No backup has been made yet.' : `No good backup for ${ageText(bw.hours)}.`}</b>{' '}
            {bw.never ? '' : `The last one was ${new Date(bw.since).toLocaleString()}. `}
            {s?.backup?.last_error ? `Last try failed: ${s.backup.last_error}. ` : ''}
            Keep the other office PC on and connected for a while — or press:
          </span>
          <button type="button" onClick={backUp} className="rounded-md bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700">Back up now</button>
          <button type="button" onClick={() => { const u = Date.now() + 12 * 3600 * 1000; try { localStorage.setItem(LATER, String(u)) } catch {} setHiddenUntil(u) }} className="text-amber-800 dark:text-amber-200 underline">Later</button>
          {asked && <span className="text-xs">{asked}</span>}
        </div>
      )}
    </>
  )
}
