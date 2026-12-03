/**
 * One box for everything (the owner, 2026-12-03, #37): Ctrl+K (⌘K) opens it on any page — girls by name,
 * passport, labour ID or phone; agents; the offices that chose girls; brokers; employees. Arrows and Enter to
 * open, Esc to close. It takes Ctrl+K before the profiles pad does; off, Ctrl+K goes to the pad as before.
 * Off: ADAL_SEARCH_ALL=0 on the PC (the box says so) / ?adal_off=searchall (Ctrl+K as before).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import api from '../services/api'
import { off } from '../lib/offSwitch'

export default function SearchAll() {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [r, setR] = useState(null)
  const [error, setError] = useState('')
  const [at, setAt] = useState(0)
  const input = useRef(null)
  const navigate = useNavigate()
  useEffect(() => {
    if (off('searchall')) return
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault(); e.stopImmediatePropagation(); setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  useEffect(() => { if (open) setTimeout(() => input.current?.focus(), 0); else { setQ(''); setR(null); setError('') } }, [open])
  useEffect(() => {
    if (!open || q.trim().length < 2) { setR(null); return }
    let live = true
    const t = setTimeout(() => api.get('/search/all', { params: { q }, adalNoCache: true })
      .then(x => { if (live) { setR(x.data); setError(''); setAt(0) } })
      .catch(e => { if (live) setError(e?.response?.status === 404 ? 'Search everything is switched off on this PC.' : (e?.response?.data?.error || e.message)) }), 200)
    return () => { live = false; clearTimeout(t) }
  }, [q, open])
  const items = useMemo(() => !r ? [] : [
    ...r.girls.map(g => ({ group: 'Profiles', key: `g${g.id}`, label: g.full_name, sub: [g.passport_number, g.labor_id].filter(Boolean).join(' · '), to: `/profiles/${g.id}` })),
    ...r.agents.map(a => ({ group: 'Agents', key: `a${a.id}`, label: a.name, sub: a.number ? `+${a.number}` : '', to: '/whatsapp-send' })),
    ...r.offices.map(o => ({ group: 'Offices that chose girls', key: `o${o.name}`, label: o.name, sub: `${o.girls} girls`, to: `/profiles?q=${encodeURIComponent(o.name)}` })),
    ...r.brokers.map(b => ({ group: 'Brokers', key: `b${b.id}`, label: b.name, sub: '', to: `/brokers/${b.id}` })),
    ...r.employees.map(e => ({ group: 'Employees', key: `e${e.id}`, label: e.name, sub: '', to: '/employees' })),
  ], [r])
  if (!open) return null
  const go = (it) => { if (!it) return; setOpen(false); navigate(it.to) }
  const onKey = (e) => {
    if (e.key === 'Escape') setOpen(false)
    else if (e.key === 'ArrowDown') { e.preventDefault(); setAt(i => Math.min(items.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(i => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); go(items[at]) }
  }
  let last = ''
  return (
    <div className="fixed inset-0 z-[130] flex items-start justify-center bg-black/40 p-3 pt-[10vh]" onClick={() => setOpen(false)} data-search-all>
      <div className="w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-slate-900" role="dialog" aria-modal="true" aria-label="Search everything" onClick={e => e.stopPropagation()}>
        <input ref={input} value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search everything: name, passport, labor ID, agent, broker, employee…"
          role="combobox" aria-expanded={items.length > 0} aria-controls="search-all-list" aria-activedescendant={items[at] ? `sa-${items[at].key}` : undefined}
          className="w-full border-b border-slate-200 bg-transparent px-4 py-4 text-base outline-none dark:border-slate-700" />
        <div id="search-all-list" role="listbox" className="max-h-[60vh] overflow-y-auto py-1">
          {error ? <p className="px-4 py-3 text-sm text-amber-700">{error}</p>
            : q.trim().length < 2 ? <p className="px-4 py-3 text-sm text-slate-500">Type at least 2 letters.</p>
              : !r ? <p className="px-4 py-3 text-sm text-slate-500">Searching…</p>
                : !items.length ? <p className="px-4 py-3 text-sm text-slate-500">Nothing found.</p>
                  : items.map((it, i) => {
                    const head = it.group !== last ? (last = it.group) : null
                    return (
                      <div key={it.key}>
                        {head && <div className="px-4 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{head}</div>}
                        <button type="button" id={`sa-${it.key}`} role="option" aria-selected={i === at} onMouseEnter={() => setAt(i)} onClick={() => go(it)}
                          className={`flex w-full items-baseline gap-2 px-4 py-2 text-start ${i === at ? 'bg-teal-50 dark:bg-teal-900/30' : ''}`}>
                          <span className="min-w-0 flex-1 truncate font-medium" translate="no">{it.label}</span>
                          {it.sub && <span className="shrink-0 truncate text-xs text-slate-500" translate="no">{it.sub}</span>}
                        </button>
                      </div>
                    )
                  })}
        </div>
      </div>
    </div>
  )
}
