import { useEffect, useState } from 'react'
import api from '../services/api'

/**
 * Settings → This PC: how many robots this PC runs at once (backend capacity.js, measured by Adal Robots from this
 * PC's processor threads, its memory and the robot browser's own memory a tab; looked at again every 2 minutes).
 */
export default function RobotCapacity() {
  const [c, setC] = useState(null)
  useEffect(() => {
    const load = () => api.get('/automations/capacity', { adalNoCache: true }).then(r => setC(r.data)).catch(() => setC(null))
    load()
    const t = setInterval(load, 60000)
    return () => clearInterval(t)
  }, [])
  if (!c?.n) return null
  return (
    <div className="panel mb-3 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-800">
      <p className="text-sm font-semibold">🤖 {c.line}</p>
      <p className="mt-1 text-xs text-slate-500">
        Each robot works in its own tab of the robot window. Limit: {c.why}{c.tabMB ? ` · about ${c.tabMB} MB a robot${c.measured ? ' (measured)' : ''}` : ''}. When the processor or memory gets tight, no new robot starts until it eases; the ones working go on.
      </p>
    </div>
  )
}
