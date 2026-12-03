/**
 * The Profiles list's one row (the owner, 2026-12-03: "simplify the whole thing, the search is covering everything,
 * simplify and diminish"): a big search box that understands everything (lib/smartSearch.js), what it understood as
 * small chips under it (× takes one out), a small sort menu, Scan and + Add profile, and "⋯" with the rest
 * (Excel, Import, Board, Update all statuses, Check now and the robots' last check). Off: ?adal_off=simplelist.
 */
import { useEffect, useRef, useState } from 'react'

const SORTS = [['updated_at', 'Recent'], ['full_name', 'Name'], ['passport_left', 'Passport expires soonest']]

export default function ProfilesToolbar({ query, setQuery, chips, onDrop, sort, setSort, right, menu }) {
  return (
    <div className="space-y-1.5" data-profiles-toolbar>
      <div className="flex flex-wrap items-center gap-2">
        {/* The search first and widest; the buttons go under it only on a narrow window. */}
        <div className="relative min-w-[14rem] flex-1">
          <svg className="pointer-events-none absolute start-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input value={query} onChange={e => setQuery(e.target.value)} type="search" data-profiles-search
            placeholder="Search: name, passport, phone, broker, agent, 25, 21-30, married, muslim, wafid, today…"
            aria-label="Search profiles" className="field w-full !rounded-xl !py-2.5 !ps-10 text-base" />
        </div>
        <SortMenu sort={sort} setSort={setSort} />
        {right}
        <Menu>{menu}</Menu>
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-search-chips>
          {chips.map((c, i) => (
            <span key={`${c.kind}${i}`} className="inline-flex items-center gap-1 rounded-full bg-teal-50 py-0.5 pe-1 ps-2.5 text-xs font-medium text-teal-800 dark:bg-teal-900/30 dark:text-teal-200" data-chip={c.kind}>
              {c.label}
              <button type="button" onClick={() => onDrop(c)} aria-label={`Remove ${c.label}`} title="Remove" className="rounded-full px-1 text-teal-600 hover:bg-teal-100 dark:hover:bg-teal-800">×</button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function useAway(open, setOpen) {
  const box = useRef(null)
  useEffect(() => {
    if (!open) return
    // A click inside a dialog that something in the menu opened (Import from Excel) is not "away".
    const away = (e) => { if (!box.current?.contains(e.target) && !e.target.closest?.('[role="dialog"]')) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open, setOpen])
  return box
}

function SortMenu({ sort, setSort }) {
  const [open, setOpen] = useState(false)
  const box = useAway(open, setOpen)
  return (
    <div className="relative" ref={box}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-label="Sort" aria-expanded={open} title={`Sort: ${SORTS.find(s => s[0] === sort)?.[1] || 'Recent'}`} data-sort-menu
        className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
        <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M3 6h13M3 12h9M3 18h5M17 8v12m0 0l-3-3m3 3l3-3" /></svg>
      </button>
      {open && (
        <div role="menu" className="absolute end-0 top-11 z-50 w-56 rounded-xl border border-slate-200 bg-white p-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
          {SORTS.map(([k, label]) => (
            <button key={k} type="button" role="menuitemradio" aria-checked={sort === k} onClick={() => { setSort(k); setOpen(false) }}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-start text-sm hover:bg-slate-50 dark:hover:bg-slate-800 ${sort === k ? 'font-semibold text-teal-700 dark:text-teal-300' : ''}`}>
              {label}{sort === k ? ' ✓' : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** "⋯": the rest of the buttons. Kept on the page while closed (hidden), so what they opened stays open. */
function Menu({ children }) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(null)   // where the panel opens: under the button, always inside the window
  const box = useAway(open, setOpen)
  const flip = (e) => {
    const r = e.currentTarget.getBoundingClientRect(), w = Math.min(352, window.innerWidth - 32)
    setAt({ top: r.bottom + 6, left: Math.max(16, Math.min(r.right - w, window.innerWidth - w - 16)), width: w })
    setOpen(o => !o)
  }
  return (
    <div className="relative" ref={box}>
      <button type="button" onClick={flip} aria-label="More" aria-expanded={open} title="More: Excel, Import, Board, statuses, Check now" data-more-menu
        className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 text-xl leading-none text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">⋯</button>
      <div role="menu" style={at || undefined} className={`fixed z-50 space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900 [&_button]:w-full [&_button]:justify-center ${open ? '' : 'hidden'}`} data-more-panel>
        {children}
      </div>
    </div>
  )
}
