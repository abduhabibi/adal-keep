/**
 * "What's new" after an update (the owner, 2026-12-03, #39): the release's note (backend src/whats-new.json), once
 * per new note on this window, in the person's language; "OK" closes it for good. An in-page note, never a window.
 * Off: ADAL_WHATS_NEW=0 on the PC / ?adal_off=whatsnew.
 */
import { useEffect, useState } from 'react'
import api from '../services/api'
import { getLang } from '../lib/i18n'
import { off } from '../lib/offSwitch'

const KEY = 'adal-whats-new-seen'
export default function WhatsNew() {
  const [note, setNote] = useState(null)
  useEffect(() => {
    if (off('whatsnew')) return
    api.get('/app/whats-new', { adalNoCache: true }).then(r => {
      const n = r.data
      let seen = null
      try { seen = localStorage.getItem(KEY) } catch {}
      if (!n?.id || !n.items?.length) return
      if (seen !== n.id) setNote(n)
    }).catch(() => {})
  }, [])
  if (!note) return null
  const lang = getLang()
  const done = () => { try { localStorage.setItem(KEY, note.id) } catch {} ; setNote(null) }
  const title = { en: "What's new", am: 'አዲስ ነገሮች', ar: 'ما الجديد' }[lang] || "What's new"
  return (
    <div className="fixed inset-0 z-[125] flex items-center justify-center bg-black/30 p-3" data-whats-new>
      <div role="dialog" aria-modal="true" aria-label={title} translate="no" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}
        className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-900">
        <h2 className="text-lg font-bold">{title}{note.date ? <span className="ms-2 text-sm font-normal text-slate-500">{note.date}</span> : null}</h2>
        <ul className="list-disc space-y-1.5 ps-5 text-sm leading-relaxed">{note.items.map((it, i) => <li key={i}>{it[lang] || it.en}</li>)}</ul>
        <button type="button" onClick={done} autoFocus className="w-full rounded-xl bg-teal-600 py-2.5 font-semibold text-white hover:bg-teal-700">OK</button>
      </div>
    </div>
  )
}
