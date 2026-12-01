/**
 * WhatsApp chats, made for the phone (2026-12-01, the owner: "send, edit and delete messages from the phone"):
 * the chats of the WhatsApp linked to the office PC, one chat's messages, a box to send; your own messages can be
 * changed (WhatsApp allows it for about 15 minutes) or deleted for everyone. The phone reaches the PC through its
 * live link; with the PC off it says so (nothing is kept on the phone).
 */
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { wa } from '../lib/whatsapp'
import PageHeader from '../components/shared/PageHeader'
import Card from '../components/shared/Card'
import Button from '../components/shared/Button'

const err = (e) => e?.response?.data?.error || (e?.response?.status === 503 || e?.response?.status === 504 ? 'The office PC does not answer — it must be on for WhatsApp.' : e.message)
const when = (s) => s ? new Date(s * 1000).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : ''

function Chats() {
  const [list, setList] = useState(null)
  const [q, setQ] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { wa.get('/whatsapp/chats').then(r => setList(r.data)).catch(e => setError(err(e))) }, [])
  const shown = (list || []).filter(c => !q || String(c.name).toLowerCase().includes(q.toLowerCase()))
  return (
    <div className="mx-auto max-w-2xl p-4">
      <PageHeader title="WhatsApp chats" subtitle={<Link to="/whatsapp" className="text-teal-700 underline">Connection</Link>} />
      {error && <Card><p className="text-sm text-red-600">{error}</p></Card>}
      {!error && !list && <p className="text-sm text-slate-500">Opening your chats…</p>}
      {list && <>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find a chat" className="mb-3 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900" />
        <Card className="divide-y divide-slate-100 !p-0 dark:divide-slate-800">
          {shown.map(c => (
            <Link key={c.id} to={`/whatsapp/chats/${encodeURIComponent(c.id)}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/50">
              <span className="min-w-0 truncate font-medium">{c.group ? '👥 ' : ''}{c.name || c.id.split('@')[0]}</span>
              <span className="shrink-0 text-xs text-slate-400">{when(c.at)}</span>
            </Link>
          ))}
          {!shown.length && <p className="px-4 py-3 text-sm text-slate-500">No chat.</p>}
        </Card>
      </>}
    </div>
  )
}

function Chat({ id }) {
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(null)   // { id, text }
  const end = useRef(null)
  const nav = useNavigate()
  const path = `/whatsapp/chats/${encodeURIComponent(id)}`
  const load = () => wa.get(`${path}/messages`, { params: { limit: 50 } }).then(r => { setD(r.data); setError('') }).catch(e => setError(err(e)))
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load() }, 8000); return () => clearInterval(t) }, [id])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [d?.messages?.length])
  const send = async () => {
    if (!text.trim() || busy) return
    setBusy(true)
    try { await wa.post(`${path}/send`, { text }); setText(''); await load() } catch (e) { toast.error(err(e)) } finally { setBusy(false) }
  }
  const saveEdit = async () => {
    setBusy(true)
    try { await wa.post(`/whatsapp/messages/${encodeURIComponent(editing.id)}/edit`, { text: editing.text }); setEditing(null); await load() } catch (e) { toast.error(err(e)) } finally { setBusy(false) }
  }
  const remove = async (m) => {
    if (!window.confirm('Delete this message for everyone?')) return
    try { await wa.post(`/whatsapp/messages/${encodeURIComponent(m.id)}/delete`, { everyone: true }); await load() } catch (e) { toast.error(err(e)) }
  }
  return (
    <div className="mx-auto flex max-w-2xl flex-col p-4" style={{ minHeight: 'calc(100dvh - 80px)' }}>
      <div className="mb-3 flex items-center gap-3">
        <button type="button" onClick={() => nav('/whatsapp/chats')} className="rounded-lg px-2 py-1 text-teal-700 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Back to the chats">←</button>
        <h1 className="min-w-0 truncate text-lg font-bold">{d?.name || id.split('@')[0]}</h1>
      </div>
      {error && <Card><p className="text-sm text-red-600">{error}</p></Card>}
      <div className="flex-1 space-y-2">
        {(d?.messages || []).map(m => (
          <div key={m.id} className={`flex ${m.mine ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.mine ? 'bg-emerald-100 dark:bg-emerald-900/40' : 'bg-white shadow-sm dark:bg-slate-800'}`}>
              {editing?.id === m.id ? (
                <div className="flex flex-col gap-2">
                  <textarea value={editing.text} onChange={e => setEditing({ ...editing, text: e.target.value })} rows={2} className="w-64 max-w-full rounded-lg border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-900" />
                  <div className="flex gap-2"><Button size="sm" onClick={saveEdit} disabled={busy}>Save</Button><Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button></div>
                </div>
              ) : (
                <>
                  <p className="whitespace-pre-wrap break-words">{m.text || (m.media ? '📎 a file' : `(${m.type})`)}</p>
                  <p className="mt-1 flex items-center justify-end gap-3 text-[11px] text-slate-400">
                    {m.mine && m.type === 'chat' && <button type="button" className="hover:text-teal-700" onClick={() => setEditing({ id: m.id, text: m.text })}>Edit</button>}
                    {m.mine && <button type="button" className="hover:text-red-600" onClick={() => remove(m)}>Delete</button>}
                    <span>{when(m.at)}</span>
                  </p>
                </>
              )}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <div className="sticky bottom-0 mt-3 flex gap-2 bg-[var(--ak-bg,transparent)] py-2">
        <textarea value={text} onChange={e => setText(e.target.value)} rows={1} placeholder="Message"
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
          className="flex-1 resize-none rounded-2xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-900" />
        <Button onClick={send} disabled={busy || !text.trim()}>Send</Button>
      </div>
    </div>
  )
}

export default function WhatsAppChatsPage() {
  const { id } = useParams()
  return id ? <Chat id={decodeURIComponent(id)} /> : <Chats />
}
