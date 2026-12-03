/**
 * The "?" in the top bar (the owner, 2026-12-03, #38): 3 to 5 plain lines about this page, in the language
 * chosen (lib/pageHelp.js). Esc or a click outside closes it. Off: ?adal_off=pagehelp.
 */
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { helpFor } from '../lib/pageHelp'
import { getLang } from '../lib/i18n'
import { off } from '../lib/offSwitch'

export default function PageHelp() {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const box = useRef(null)
  useEffect(() => { setOpen(false) }, [pathname])
  useEffect(() => {
    if (!open) return
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false) }
    const esc = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  if (off('pagehelp')) return null
  const lang = getLang()
  const { lines } = helpFor(pathname, lang)
  return (
    <div className="relative" ref={box}>
      <button type="button" onClick={() => setOpen(o => !o)} className="ak-icon-btn text-base font-bold" aria-label="Help for this page" aria-expanded={open} title="Help for this page" data-page-help>?</button>
      {open && (
        <div role="dialog" aria-label="Help" translate="no" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}
          className="absolute end-0 top-11 z-[120] w-[min(22rem,calc(100vw-2rem))] space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm leading-relaxed text-slate-700 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200" data-page-help-box>
          {lines.map((l, i) => <p key={i}>{l}</p>)}
        </div>
      )}
    </div>
  )
}
