/**
 * "Update all statuses" (backend services/statusSweep.js): Musaned, LMIS, then Wafid read once each, where they are
 * already signed in, and each girl's "last checked". Off on a PC: adal-off "status-sweep"; on the server:
 * ADAL_STATUS_SWEEP=0 (then nothing shows).
 */
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { off } from '../lib/offSwitch'

const NAMES = { musaned: 'Musaned', lmis: 'LMIS', wafid: 'Wafid' }
let shared = null
const subs = new Set()
let timer = null
const look = () => api.get('/status-sweep').then(r => { shared = r.data; subs.forEach(f => f(shared)) }).catch(() => {})
function keepLooking() {
  clearTimeout(timer)
  timer = setTimeout(() => { if (subs.size) { look().finally(keepLooking) } }, shared?.running ? 4000 : 60000)
}

/** The sweep as the server has it ({ on, running, site, sites, girls }), shared by the button and every card. */
export function useStatusSweep() {
  const [s, setS] = useState(shared)
  useEffect(() => {
    if (off('status-sweep')) return
    subs.add(setS)
    if (subs.size === 1) look().finally(keepLooking)
    return () => { subs.delete(setS) }
  }, [])
  return off('status-sweep') ? null : s
}

const when = (iso) => {
  if (!iso) return ''
  const d = new Date(iso), today = new Date().toDateString() === d.toDateString()
  return today ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

export function StatusSweepButton() {
  const s = useStatusSweep()
  if (!s?.on) return null
  const go = () => api.post('/status-sweep').then(r => {
    toast(r.data.busy ? `Already updating (${NAMES[r.data.site] || r.data.site})` : 'Updating every status: Musaned, then LMIS, then Wafid', { icon: '🔄', id: 'status-sweep' })
    look().finally(keepLooking)
  }).catch(e => toast.error(e.response?.data?.error || 'Could not start'))
  const last = Object.entries(s.sites || {}).map(([k, v]) => `${NAMES[k] || k} ${v.ok ? `✓ ${when(v.at)}` : `✗ ${v.why || ''}`}`).join(' · ')
  return (
    <span className="flex flex-wrap items-center gap-2" data-status-sweep>
      <button type="button" onClick={go} disabled={s.running}
        className="whitespace-nowrap rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-sm font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-60 dark:border-teal-700 dark:bg-teal-900/20 dark:text-teal-200">
        {s.running ? `Updating… ${NAMES[s.site] || ''}` : '🔄 Update all statuses'}
      </button>
      {last && <span className="text-xs text-slate-500" title="The last read of each site">{last}</span>}
    </span>
  )
}

/** A girl's last check, small (on her card). */
export function CheckedAt({ id }) {
  const s = useStatusSweep()
  if (!s?.on) return null
  const at = s.girls?.[id]
  return <span className="text-[10px] font-normal text-slate-400" data-checked-at>{at ? ` · checked ${when(at)}` : ' · not checked yet'}</span>
}
