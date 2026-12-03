import { useEffect, useRef, useState } from 'react'

/**
 * The Profiles list's one row (the owner 2026-12-03: "simplify the whole thing, the search is covering everything,
 * simplify and diminish"): a big search that understands everything (lib/smartSearch.js) with what it understood as
 * small chips under it, a small sort icon, Scan and + Add profile, and a "⋯" menu with the rest (Excel, Import, Board,
 * Update all statuses, Check now and the robots' last check). The old toolbar: ?adal_off=oldtoolbar.
 */
export default function ProfilesToolbar({ query, setQuery, chips = [], onDropChip, sorts = [], sort, onSort, right, menu, found }) {
  const [open, setOpen] = useState(null)   // 'sort' | 'menu'
  const box = useRef(null)
  useEffect(() => {
    if (!open) return
    const close = (e) => { if (!box.current?.contains(e.target)) setOpen(null) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(null) }
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  const pop = 'absolute right-0 top-full z-40 mt-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900'
  return (
    <div className="mb-4" ref={box} data-profiles-toolbar>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400">⌕</span>
          <input value={query} onChange={e => setQuery(e.target.value)} data-smart-search
            placeholder="Name, passport, phone, broker, age 21-30, married, Saudi Arabia…"
            className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-9 text-sm shadow-sm dark:border-slate-600 dark:bg-slate-900" />
          {query && <button type="button" aria-label="Clear" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full px-2 text-slate-400 hover:text-slate-700">✕</button>}
        </div>
        <div className="relative">
          <button type="button" title="Sort" aria-label="Sort" data-sort-menu onClick={() => setOpen(o => o === 'sort' ? null : 'sort')}
            className="h-10 w-10 rounded-xl border border-slate-300 text-base dark:border-slate-600">⇅</button>
          {open === 'sort' && (
            <div className={`${pop} w-56`} role="menu">
              {sorts.map(([v, l]) => (
                <button key={v} type="button" role="menuitem" data-sort={v} onClick={() => { onSort(v); setOpen(null) }}
                  className={`block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800 ${sort === v ? 'font-semibold text-teal-700 dark:text-teal-300' : ''}`}>{sort === v ? '✓ ' : ''}{l}</button>
              ))}
            </div>
          )}
        </div>
        {right}
        <div className="relative">
          <button type="button" title="More" aria-label="More" data-more-menu onClick={() => setOpen(o => o === 'menu' ? null : 'menu')}
            className="h-10 w-10 rounded-xl border border-slate-300 text-lg leading-none dark:border-slate-600">⋯</button>
          {open === 'menu' && <div className={`${pop} flex w-72 flex-col items-stretch gap-1 [&_button]:w-full [&_button]:justify-start`} role="menu" data-more-items>{menu}</div>}
        </div>
      </div>
      {(chips.length > 0 || found) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs" data-search-chips>
          {chips.map((c, i) => (
            <span key={`${c.kind}-${i}`} data-chip={c.kind} className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-1 font-semibold text-teal-800 dark:bg-teal-900/30 dark:text-teal-200">
              {c.label}
              <button type="button" aria-label={`Remove ${c.label}`} onClick={() => onDropChip(c)} className="text-teal-600 hover:text-teal-900">✕</button>
            </span>
          ))}
          {found}
        </div>
      )}
    </div>
  )
}

/** "1–100 of 108 · next ›": no numbered pages. */
export function QuietPager({ page, pages, total, per, onPage }) {
  if (pages <= 1) return null
  const from = (page - 1) * per + 1, to = Math.min(total, page * per)
  return (
    <p className="mt-4 text-center text-xs text-slate-500" data-quiet-pager>
      {page > 1 && <button type="button" className="mr-2 hover:underline" onClick={() => onPage(page - 1)}>‹ back</button>}
      {from}–{to} of {total}{' '}
      {page < pages && <button type="button" className="ml-2 font-semibold text-teal-700 hover:underline dark:text-teal-300" onClick={() => onPage(page + 1)} data-pager-next>· next ›</button>}
    </p>
  )
}
