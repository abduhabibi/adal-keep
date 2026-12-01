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
              toast((t) => (
                <button type="button" className="text-left text-sm font-semibold" onClick={() => { toast.dismiss(t.id); if (n.profile_id) navigate(`/profiles/${n.profile_id}`) }}>{n.title}</button>
              // (A sign-in code from the codes phone — no girl: a minute on the screen, to read and type it.)
              ), { id: `chosen-${n.id}`, duration: n.profile_id ? 3000 : 60000 })
            }
            beep()
            write(Math.max(...data.items.map(n => n.id)))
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
