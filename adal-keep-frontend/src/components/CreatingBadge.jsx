import { useEffect, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useCreationJobs } from '../lib/creationJobs'
import { dismissOn, isDismissed, dismiss } from '../lib/dismissNotice'

/**
 * A small item on every page while a new profile is being made (the reading runs on the server, the page may be left). Click: back to it.
 * Once read (✓ … read — finish the profile), a click or its ✕ puts it away for good (lib/dismissNotice.js; off: ?adal_off=dismissnotice):
 * a click still opens that reading on the new-profile page, the ✕ is done with it there too.
 */
export default function CreatingBadge() {
  const jobs = useCreationJobs()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [, redraw] = useState(0)
  useEffect(() => { const f = () => redraw(n => n + 1); window.addEventListener('adal-dismissed', f); window.addEventListener('storage', f); return () => { window.removeEventListener('adal-dismissed', f); window.removeEventListener('storage', f) } }, [])
  const live = jobs.filter(j => !j.failed && !(j.done && isDismissed('pill', j.upload)))
  if (!live.length || pathname === '/profiles/new') return null
  const reading = live.filter(j => !j.done).length
  const text = reading
    ? `Creating ${reading} profile${reading > 1 ? 's' : ''}… ${live.find(j => !j.done)?.step_text || ''}`
    : `${live.length} passport${live.length > 1 ? 's' : ''} read — finish the profile`
  const away = !reading && dismissOn()
  const read = () => live.filter(j => j.done).map(j => j.upload)
  return (
    <div className="fixed bottom-4 left-4 z-40 flex max-w-[80vw] items-center rounded-full bg-sky-600 text-xs font-semibold text-white shadow-lg"
      style={{ marginBottom: 'env(safe-area-inset-bottom)' }}>
      <button type="button" data-creating-badge="" onClick={() => { if (away) dismiss('pill', read()); navigate('/profiles/new') }}
        className={`flex min-w-0 items-center gap-2 rounded-full py-2 pl-4 hover:bg-sky-700 ${away ? 'pr-2' : 'pr-4'}`}>
        {reading ? <span className="h-2 w-2 animate-pulse rounded-full bg-white" /> : <span>✓</span>}
        <span className="truncate">{text}</span>
      </button>
      {away && <button type="button" data-creating-badge-close="" aria-label="Close" title="Close"
        onClick={() => { dismiss('pill', read()); dismiss('notice', read()) }} className="mr-1 rounded-full px-2 py-1 text-sm leading-none hover:bg-sky-700">✕</button>}
    </div>
  )
}
