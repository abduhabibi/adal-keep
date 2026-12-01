import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { onPhone } from '../lib/phoneMode'
import { onServerPc, statusLine } from '../lib/noInnerBrowser'

/**
 * A run without any browser inside Adal Keep (lib/noInnerBrowser.js): one status line and, when the run
 * needs a person, "Open the robot window" — the robot's own window comes on the screen of the PC doing
 * the run, on this click only (never by itself). The phone: the status only.
 */
export function openRobotWindow(runId) {
  // The office's own choice of window (Yusuf's POST /automations/robot-window: the PC whose window
  // pressed it, else this PC's Adal Robots); this run's route until that one is there.
  const id = /^\d+$/.test(String(runId)) ? Number(runId) : undefined
  return api.post('/automations/robot-window', { run_id: id })
    .catch(e => { if (e?.response?.status === 404) return api.post(`/automations/${runId}/robot-window`); throw e })
    .then(({ data }) => {
    if (data?.ok) toast.success(onServerPc() ? 'The robot window is in front' : `The robot window is open on ${data.pc}`)
    else toast(data?.why || 'No robot window now', { icon: 'ℹ️' })
    return data
  }).catch(e => { toast.error(e?.response?.data?.error || 'Could not open the robot window'); return null })
}

export default function RobotWindow({ runId, run = null, line = '', onClose }) {
  const [where, setWhere] = useState(null)
  const [busy, setBusy] = useState(false)
  const [st, setSt] = useState(run)
  useEffect(() => { setSt(run) }, [run])
  // The run itself when it was not given (the sidebar, a sign-in card): its status, every 4 s.
  useEffect(() => {
    if (run || !/^\d+$/.test(String(runId))) return
    let alive = true
    const load = () => api.get(`/automations/${runId}`).then(r => { if (alive) setSt(r.data?.run || r.data) }).catch(() => {})
    load(); const t = setInterval(load, 4000)
    return () => { alive = false; clearInterval(t) }
  }, [runId, run])
  useEffect(() => {
    if (onPhone()) return
    let alive = true
    api.get(`/automations/${runId}/robot-window`).then(r => { if (alive) setWhere(r.data) }).catch(() => {})
    return () => { alive = false }
  }, [runId, st?.status])
  const needsYou = st?.status === 'paused'
  // The short words for the one thing a person does most (the box); anything else as the run says it.
  const text = st?.status === 'paused' && /captcha|robot/i.test(st?.pause_reason || '') ? statusLine(st) : (line || statusLine(st))
  const label = !where || onServerPc() ? 'Open the robot window' : `Open the robot window on ${where.pc}`
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-900" data-robot-status>
      <p className={`text-sm font-semibold ${needsYou ? 'text-amber-700 dark:text-amber-400' : 'text-slate-700 dark:text-slate-200'}`}>
        {needsYou ? '🖐 ' : st?.status === 'running' ? '⚙️ ' : ''}{text}
      </p>
      {(needsYou || st?.status === 'running') && !onPhone() && (
        <button type="button" disabled={busy} data-robot-window
          onClick={async () => { setBusy(true); await openRobotWindow(runId); setBusy(false) }}
          className="mt-2 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
          {busy ? '…' : label}
        </button>
      )}
      {onClose && <button type="button" onClick={onClose} className="mt-2 ml-2 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold dark:border-slate-600">Close</button>}
    </div>
  )
}
