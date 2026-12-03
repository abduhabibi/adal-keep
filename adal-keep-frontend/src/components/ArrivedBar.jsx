import { useState } from 'react'
import toast from 'react-hot-toast'
import { useArrived, markArrived } from '../lib/arrived'
import { gw } from '../lib/girlWords'
import { wafidFit } from '../lib/simpleActions'

/**
 * "✈️ Arrived" for a girl past Wafid; once arrived: the line with Undo (lib/arrived.js; off: ADAL_ARRIVED=0).
 * On her page and at the end of her AI actions.
 */
export default function ArrivedBar({ profileId, phase, compact = false }) {
  const arrived = useArrived()
  const [busy, setBusy] = useState(false)
  if (!arrived.on || !profileId) return null
  const yes = arrived.has(profileId)
  if (!yes && !wafidFit(phase)) return null
  const press = async (v) => {
    setBusy(true)
    try { await markArrived(profileId, v) } catch (e) { toast.error(e?.response?.data?.error || e.message) } finally { setBusy(false) }
  }
  if (yes) return (
    <div role="status" data-arrived-line className={`flex flex-wrap items-center gap-3 rounded-lg border-l-4 border-l-sky-500 bg-sky-50 px-3 py-2 text-sm dark:bg-sky-900/20 ${compact ? 'mt-3' : ''}`}>
      <span className="font-semibold text-sky-800 dark:text-sky-200">✈️ {gw('arrived')}</span>
      <span className="text-slate-500">{gw('noRobot')}</span>
      <button type="button" disabled={busy} onClick={() => press(false)} data-arrived-undo className="ml-auto text-xs font-semibold text-slate-600 underline dark:text-slate-300">{gw('undo')}</button>
    </div>
  )
  return (
    <div className={compact ? 'mt-3 flex justify-end' : 'flex justify-end'}>
      <button type="button" disabled={busy} onClick={() => press(true)} data-arrived-mark
        className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50">{gw('markArrived')}</button>
    </div>
  )
}
