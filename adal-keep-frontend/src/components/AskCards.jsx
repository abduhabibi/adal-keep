import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { beep } from './AttentionBar'

// "Create her CV now?" then, once she has one, "Send her to Musaned now?" (services/askCvFirst.js, the owner 2026-12-01):
// nothing is made or sent by itself. Every window and the phone app show the open questions; the first answer counts.
export default function AskCards() {
  const [items, setItems] = useState([])
  const [busy, setBusy] = useState(null)
  useEffect(() => {
    if (window.__ADAL_CLOUD || import.meta.env.VITE_ADMIN) return
    let alive = true, timer, seen = new Set()
    const look = async () => {
      try {
        if (!document.hidden) {
          const { data } = await api.get('/tasks/ask', { adalNoCache: true, timeout: 8000 })
          if (!alive) return
          if (data.enabled === false) { setItems([]); timer = setTimeout(look, 60000); return }
          const list = data.items || []
          if (list.some(q => !seen.has(q.id))) beep()
          seen = new Set(list.map(q => q.id))
          setItems(list)
        }
      } catch {}
      if (alive) timer = setTimeout(look, 5000)
    }
    look()
    return () => { alive = false; clearTimeout(timer) }
  }, [])
  const say = async (q, yes) => {
    setBusy(q.id)
    try {
      const { data } = await api.post(`/tasks/ask/${q.id}`, { yes }, { timeout: 120000 })
      if (yes) toast.success(data.text || 'Done.')
      setItems(list => list.filter(x => x.id !== q.id))
    } catch (e) { toast.error(e.response?.data?.error || e.message) }
    setBusy(null)
  }
  if (!items.length) return null
  return (
    <div data-ask-cards="" className="fixed bottom-4 right-4 z-50 flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2">
      {items.slice(0, 3).map(q => (
        <div key={q.id} className="rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-800">
          <div className="font-semibold text-slate-800 dark:text-slate-100">{q.title}</div>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={busy === q.id} onClick={() => say(q, true)} className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white disabled:opacity-60">
              {busy === q.id ? (q.kind === 'cv' ? 'Making her CV…' : 'Sending…') : 'Yes'}
            </button>
            <button type="button" disabled={busy === q.id} onClick={() => say(q, false)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-slate-700 dark:border-slate-600 dark:text-slate-200">Not now</button>
          </div>
        </div>
      ))}
    </div>
  )
}
