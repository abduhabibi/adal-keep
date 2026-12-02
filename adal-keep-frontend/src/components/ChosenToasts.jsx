import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import api from '../services/api'
import { beep } from './AttentionBar'

// A girl chosen or moved on (services/chosenNotify.js): every window shows each notice once, 3 seconds, a click opens her profile.
// The notice also stays in the 🔔 list. A window that never saw one starts from the newest (old notices are not replayed).
const KEY = 'adal-chosen-seen'
const read = () => { try { const v = localStorage.getItem(KEY); return v == null ? null : Number(v) } catch { return null } }
const write = (n) => { try { localStorage.setItem(KEY, String(n)) } catch {} }
// The 🔑 code toasts on the screen (their ✕, and gone once a newer code comes — backend codeNotices.js).
const codesShown = new Set()
let codesOn = true

export default function ChosenToasts() {
  const navigate = useNavigate()
  useEffect(() => {
    if (window.__ADAL_CLOUD || import.meta.env.VITE_ADMIN) return
    let alive = true, timer
    const look = async () => {
      try {
        if (!document.hidden) {
          const seen = read()
          const { data } = await api.get('/tasks/chosen', { params: { after: seen ?? 0 }, adalNoCache: true, timeout: 8000 })
          if (!alive) return
          if (data.enabled === false) { timer = setTimeout(look, 60000); return }
          if (seen == null) write(data.max)   // first time in this window: start from now
          else if (data.items?.length) {
            for (const n of data.items) {
              const code = !n.profile_id && /^🔑/.test(n.title || '')
              if (code) codesShown.add(n.id)
              toast((t) => (
                <span className="flex items-center gap-2">
                  <button type="button" className="text-left text-sm font-semibold" onClick={() => { toast.dismiss(t.id); if (n.profile_id) navigate(`/profiles/${n.profile_id}`) }}>{n.title}</button>
                  {/* ✕: the code gone on every PC and phone of the agency (backend codeNotices.js). */}
                  {code && codesOn && <button type="button" aria-label="Remove this code" title="Remove (every PC and phone)" data-code-x
                    className="shrink-0 rounded px-1.5 text-base leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    onClick={() => { toast.dismiss(t.id); codesShown.delete(n.id); api.delete(`/codes/notices/${n.id}`).catch(() => {}) }}>✕</button>}
                </span>
              // (A sign-in code from the codes phone — no girl: a minute on the screen, to read and type it.)
              ), { id: `chosen-${n.id}`, duration: n.profile_id ? 3000 : 60000 })
            }
            beep()
            write(Math.max(...data.items.map(n => n.id)))
          }
          // Only the newest code shows: one older (or removed on another PC or phone) leaves this window too.
          if (codesShown.size) {
            const r = await api.get('/codes/notices', { adalNoCache: true, timeout: 8000 }).catch(() => null)
            codesOn = r?.data?.on !== false
            if (r?.data?.on) { const now = new Set(r.data.ids || []); for (const id of [...codesShown]) if (!now.has(id)) { toast.dismiss(`chosen-${id}`); codesShown.delete(id) } }
          }
        }
      } catch {}
      if (alive) timer = setTimeout(look, 5000)
    }
    look()
    return () => { alive = false; clearTimeout(timer) }
  }, [])
  return null
}
