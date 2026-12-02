/**
 * "Send on WhatsApp" for one girl (her profile) or many (the list's selection), on the PC and the
 * phone (backend services/waProfile.js): pick a chat (brokers first, then recent chats, or a number),
 * tick what goes (CV + text ticked), see it, press Send. Nothing is ever sent before that press.
 * WhatsApp not connected, or the PC holding it off: said plainly. Off: ADAL_WA_SEND_PROFILE=0.
 */
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import toast from 'react-hot-toast'
import { wa } from '../lib/whatsapp'
import { waPageOn } from '../lib/waPage'
import WhatsAppSendPicked from './WhatsAppSendPicked'

const err = (e) => e?.response?.data?.error || (e?.response ? e.message : 'The PC with the WhatsApp link does not answer — is it on?')
const ALL = [['cv', 'CV (PDF)'], ['photo', 'Photo'], ['full_body', 'Full body photo'], ['passport', 'Passport'], ['text', 'Short text']]
const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n ? `${Math.max(1, Math.round(n / 1024))} KB` : '')

let onCache = null
function useOn() {
  const [on, setOn] = useState(onCache)
  useEffect(() => {
    if (onCache !== null) return
    wa.get('/whatsapp/send-profile/on').then(r => { onCache = r.data?.on !== false; setOn(onCache) }).catch(() => { onCache = false; setOn(false) })
  }, [])
  return on
}

/** The button; `ids` the girls (one: her profile). */
export default function SendProfileButton({ ids = [], className = '', label = '💬 Send on WhatsApp' }) {
  const on = useOn()
  const [open, setOpen] = useState(false)
  if (!on || !ids.length) return null
  return (
    <>
      <button type="button" data-wa-send-profile onClick={() => setOpen(true)}
        className={className || 'rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700'}>{label}</button>
      {open && createPortal(ids.length === 1 && waPageOn() ? <OneGirl id={ids[0]} onClose={() => setOpen(false)} /> : <SendDialog ids={ids} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

/**
 * One girl, with the WhatsApp page on (lib/waPage.js, the owner 2026-12-02): her agents first — ticks and
 * Select all, each agent's CV design and header, the agents' send as on the WhatsApp page — or any chat.
 */
function OneGirl({ id, onClose }) {
  const [mode, setMode] = useState('agents')
  const [name, setName] = useState('')
  useEffect(() => { wa.get(`/profiles/${id}/whatsapp/items`).then(r => setName(r.data?.name || '')).catch(() => {}) }, [id])
  if (mode === 'chat') return <SendDialog ids={[id]} onClose={onClose} />
  return (
    <div className="fixed inset-0 z-[96] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div className="w-full max-w-md space-y-3 rounded-t-2xl bg-white p-4 shadow-2xl dark:bg-slate-900 sm:rounded-2xl" onClick={e => e.stopPropagation()} data-wa-one>
        <div className="flex gap-2 text-sm">
          <span className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white">Agents</span>
          <button type="button" onClick={() => setMode('chat')} className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-600">Any chat</button>
        </div>
        <WhatsAppSendPicked picked={[{ id, full_name: name }]} onClose={onClose} />
      </div>
    </div>
  )
}

function SendDialog({ ids, onClose }) {
  const one = ids.length === 1
  const [chats, setChats] = useState(null)        // { connected, why, brokers, chats }
  const [q, setQ] = useState('')
  const [to, setTo] = useState(null)              // { chat_id, name } | { number, name }
  const [items, setItems] = useState(null)        // her items (one girl)
  const [pick, setPick] = useState(new Set(['cv', 'text']))
  const [text, setText] = useState('')
  const [job, setJob] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    wa.get('/whatsapp/send-profile/chats').then(r => setChats(r.data)).catch(e => setChats({ connected: false, why: err(e), brokers: [], chats: [] }))
    if (one) wa.get(`/profiles/${ids[0]}/whatsapp/items`).then(r => {
      setItems(r.data.items)
      setPick(new Set(r.data.default.filter(k => r.data.items.find(i => i.key === k)?.has)))
      setText(r.data.items.find(i => i.key === 'text')?.text || '')
    }).catch(e => toast.error(err(e)))
  }, [ids.join(',')])
  useEffect(() => {
    if (!job?.running) return
    const t = setInterval(() => wa.get('/whatsapp/send-profile').then(r => {
      setJob(r.data)
      if (!r.data.running) {
        const ok = (r.data.results || []).filter(x => x.ok).length
        if (ok) toast.success(`${ok} of ${r.data.total} sent to ${r.data.to}`)
        for (const x of (r.data.results || []).filter(x => !x.ok)) toast.error(`${x.name}: ${x.error}`, { duration: 8000 })
      }
    }).catch(() => {}), 1500)
    return () => clearInterval(t)
  }, [job?.running])

  const list = useMemo(() => {
    if (!chats) return []
    const s = q.trim().toLowerCase()
    const all = [...chats.brokers.map(b => ({ ...b, chat_id: b.id, tag: 'Broker' })), ...chats.chats.map(c => ({ ...c, chat_id: c.id, tag: c.kind === 'group' ? 'Group' : '' }))]
    return (s ? all.filter(c => `${c.name} ${c.number || ''}`.toLowerCase().includes(s)) : all).slice(0, 60)
  }, [chats, q])
  const digits = q.replace(/\D/g, '')
  const hasOf = (k) => !one || !items || !!items.find(i => i.key === k)?.has
  const chosen = ALL.filter(([k]) => pick.has(k) && hasOf(k))

  const send = async () => {
    setBusy(true)
    try {
      const { data } = await wa.post('/whatsapp/send-profile', { profile_ids: ids, to, items: chosen.map(([k]) => k), text: one ? text : '' })
      setJob({ running: true, total: data.total, done: 0, to: data.to, results: [] })
    } catch (e) { toast.error(err(e)) } finally { setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-[96] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl dark:bg-slate-900 sm:rounded-2xl" onClick={e => e.stopPropagation()} data-wa-dialog>
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
          <p className="font-semibold">Send on WhatsApp{one ? '' : ` · ${ids.length} girls`}</p>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg px-2 text-lg">×</button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-sm">
          {chats && !chats.connected && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200" data-wa-not-connected>{chats.why || 'WhatsApp is not connected'}</p>}
          {/* 1. To */}
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">To</p>
            {to ? (
              <div className="flex items-center justify-between rounded-lg border border-emerald-300 px-3 py-2" data-wa-to>
                <span className="font-semibold">{to.name}</span>
                <button type="button" className="text-xs text-slate-500 underline" onClick={() => setTo(null)}>Change</button>
              </div>
            ) : <>
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search chats and brokers, or a number" autoFocus
                className="w-full rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-600 dark:bg-slate-800" />
              <ul className="mt-1 max-h-48 overflow-y-auto">
                {!chats && <li className="px-2 py-1 text-slate-400">Loading…</li>}
                {digits.length >= 9 && <li><button type="button" className="w-full rounded px-2 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800" onClick={() => setTo({ number: digits, name: `+${digits}` })}>📞 +{digits}</button></li>}
                {list.map(c => (
                  <li key={c.chat_id}><button type="button" data-wa-chat={c.name} className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800"
                    onClick={() => setTo({ chat_id: c.chat_id, name: c.name })}>
                    <span className="truncate">{c.name || c.number}</span>{c.tag && <span className="shrink-0 text-[10px] text-slate-400">{c.tag}</span>}
                  </button></li>
                ))}
              </ul>
            </>}
          </div>
          {/* 2. What */}
          <div>
            <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">What</p>
            <div className="grid grid-cols-2 gap-1">
              {ALL.map(([k, l]) => {
                const it = items?.find(i => i.key === k)
                return (
                  <label key={k} className={`flex items-center gap-2 rounded px-2 py-1 ${hasOf(k) ? '' : 'opacity-40'}`}>
                    <input type="checkbox" data-wa-item={k} disabled={!hasOf(k)} checked={pick.has(k) && hasOf(k)} onChange={e => setPick(s => { const n = new Set(s); e.target.checked ? n.add(k) : n.delete(k); return n })} />
                    <span>{l}{it?.size ? <span className="text-[10px] text-slate-400"> · {kb(it.size)}</span> : null}</span>
                  </label>
                )
              })}
            </div>
          </div>
          {/* 3. As it will go */}
          {chosen.length > 0 && (
            <div data-wa-preview>
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-slate-500">Preview</p>
              <div className="space-y-1 rounded-lg bg-emerald-50 p-3 dark:bg-emerald-900/20">
                {chosen.filter(([k]) => k !== 'text').map(([k, l]) => <p key={k}>📎 {l}{one && items?.find(i => i.key === k)?.name ? ` — ${items.find(i => i.key === k).name}` : ''}</p>)}
                {pick.has('text') && (one
                  ? <textarea value={text} onChange={e => setText(e.target.value)} rows={5} className="w-full rounded border border-emerald-200 bg-white p-2 text-sm dark:border-emerald-800 dark:bg-slate-900" />
                  : <p className="text-slate-600 dark:text-slate-300">Each girl's name, age, religion, experience and salary</p>)}
              </div>
            </div>
          )}
          {job && <p className="text-slate-600 dark:text-slate-300" data-wa-job>{job.running ? `Sending ${job.done} of ${job.total}…` : `Done: ${(job.results || []).filter(x => x.ok).length} of ${job.total} sent to ${job.to}`}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-4 py-3 dark:border-slate-800">
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-600">{job && !job.running ? 'Close' : 'Cancel'}</button>
          <button type="button" data-wa-send disabled={busy || !to || !chosen.length || !chats?.connected || job?.running || (job && !job.running)} onClick={send}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy ? '…' : `Send${one ? '' : ` ${ids.length}`}`}</button>
        </div>
      </div>
    </div>
  )
}
