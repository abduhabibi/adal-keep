import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Card from './shared/Card'
import api from '../services/api'
import { off } from '../lib/offSwitch'
import { pcsTabOn } from '../lib/pcsTab'

/**
 * A new agency's setup checklist (backend services/setupChecklist.js): agency details, portal accounts, employees,
 * WhatsApp, backup, office PCs — each done or not, with a link to where it is done. Once everything is done it folds
 * to one line. Off: adal-off "setup-checklist" (here) or ADAL_SETUP_CHECKLIST=0 (the PC).
 */
const linkOf = (tab) => tab === 'employees' ? '/employees' : `/settings?tab=${tab === 'pcs' && !pcsTabOn() ? 'agency' : tab}`

export default function SetupChecklistCard() {
  const [c, setC] = useState(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (off('setup-checklist')) return
    api.get('/setup-checklist').then(r => setC(r.data)).catch(() => {})
  }, [])
  if (!c?.on || !c.items?.length) return null
  const needed = c.items.filter(i => !i.done && !i.optional)
  const all = !needed.length
  return (
    <Card>
      <button type="button" onClick={() => setOpen(o => !o)} className="flex w-full items-center justify-between text-left">
        <h2 className="font-display text-lg font-bold">Setup checklist</h2>
        <span className={`text-sm font-semibold ${all ? 'text-emerald-600' : 'text-amber-600'}`}>
          {all ? '✓ All set' : `${c.items.length - needed.length} of ${c.items.length} done`}
        </span>
      </button>
      {(open || !all) && (
        <ul className="mt-3 space-y-1.5">
          {c.items.map(i => (
            <li key={i.key} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className={i.done ? 'text-emerald-600' : i.unknown ? 'text-slate-400' : 'text-amber-600'}>{i.done ? '✓' : i.unknown ? '?' : '○'}</span>{' '}
                <span className="font-medium">{i.title}</span>
                <span className="block truncate text-xs text-slate-500">{i.detail}</span>
              </span>
              {!i.done && <Link to={linkOf(i.tab)} className="shrink-0 text-xs font-semibold text-teal-600 hover:underline">Set up</Link>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
