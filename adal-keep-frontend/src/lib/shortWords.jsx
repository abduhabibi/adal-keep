/**
 * Only the words a person needs to act (the owner, 2026-12-01): short labels, no
 * explanations or examples on screen; one that is really needed sits behind a small ⓘ.
 * Off: ADAL_SHORT_WORDS=0, or ?adal_off=shortwords (the old words come back).
 */
import { useState } from 'react'
import api from '../services/api'
import { off } from './offSwitch'

const KEY = 'adal-short-words'
let on = (() => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } })()
api.get('/app/short-words').then(r => {
  const v = r.data?.on !== false
  try { localStorage.setItem(KEY, v ? '1' : '0') } catch {}
  on = v
}).catch(() => {})
export const shortOn = () => on && !off('shortwords')

/** The short words, or the old ones with the switch off. */
export const w = (short, long) => (shortOn() ? short : long)

/**
 * An explanation: hidden behind ⓘ (`info`), or gone (no `info`); the old line with the switch off.
 * <Say className="text-xs text-slate-500" info>Long text…</Say>
 */
export function Say({ children, className = '', info = false, as: Tag = 'p' }) {
  if (!shortOn()) return <Tag className={className}>{children}</Tag>
  return info ? <Info>{children}</Info> : null
}

/** A small ⓘ: a tap shows the text under it, a second tap hides it. */
export function Info({ children }) {
  const [open, setOpen] = useState(false)
  return (
    <span className="inline-block align-middle">
      <button type="button" aria-label="More" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full text-[13px] leading-none text-slate-400 hover:text-teal-600" data-info>ⓘ</button>
      {open && <span className="mt-1 block max-w-md rounded-lg bg-slate-50 px-3 py-2 text-xs font-normal text-slate-600 dark:bg-slate-800 dark:text-slate-300">{children}</span>}
    </span>
  )
}
