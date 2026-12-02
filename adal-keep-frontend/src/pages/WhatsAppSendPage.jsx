/**
 * The WhatsApp page (the owner, 2026-12-02): the girls ready for agents — Musaned done, her CV made, nobody
 * chose her yet — with a search box and big select boxes; "Send to WhatsApp" opens the agents (ticks and
 * Select all) and Send. The sending, its records and taking it back when she is chosen are the agents' send
 * that was there (WhatsAppSendPicked). Each agent's own header text is set here once.
 * Off: ADAL_WA_PAGE=0 (lib/waPage.js).
 */
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import { wa } from '../lib/whatsapp'
import WhatsAppSendPicked from '../components/WhatsAppSendPicked'
import WhatsAppAgentProfiles from '../components/WhatsAppAgentProfiles'

const err = (e) => e?.response?.data?.error || (e?.response ? e.message : 'The PC with the WhatsApp link does not answer — is it on?')

export default function WhatsAppSendPage() {
  const [rows, setRows] = useState(null)
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState(() => new Map())
  const [sending, setSending] = useState(false)
  const [heads, setHeads] = useState(false)
  const [sentAt, setSentAt] = useState(0)   // the By agent part reloads after a send here
  const load = () => wa.get('/whatsapp/available').then(r => setRows(r.data || [])).catch(e => { setRows([]); toast.error(err(e)) })
  useEffect(() => { load() }, [])
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return (rows || []).filter(r => !s || `${r.full_name} ${r.passport_number || ''}`.toLowerCase().includes(s))
  }, [rows, q])
  const flip = (r) => setPicked(m => { const n = new Map(m); n.has(r.id) ? n.delete(r.id) : n.set(r.id, r); return n })
  const allShown = shown.length > 0 && shown.every(r => picked.has(r.id))
  return (
    <div className="mx-auto max-w-4xl space-y-4 pb-28" data-wa-page>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display text-2xl font-bold">WhatsApp</h1>
        <div className="flex gap-2 text-sm">
          <button type="button" onClick={() => setHeads(h => !h)} className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-600">Agents' headers</button>
          <Link to="/whatsapp-sent" className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-600">Sent</Link>
        </div>
      </div>
      {heads && <AgentHeaders />}
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search a name or passport" data-wa-search
        className="w-full rounded-xl border border-slate-300 px-4 py-3 text-base dark:border-slate-600 dark:bg-slate-900" />
      {rows === null ? <p className="text-slate-500">Loading…</p> : !shown.length ? (
        <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-slate-500 dark:bg-slate-900">{rows.length ? 'No one by that name' : 'No one is ready: a girl comes here when Musaned and her CV are done, and leaves when she is chosen.'}</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900">
          <li className="flex items-center gap-4 px-4 py-3">
            <input type="checkbox" className="h-7 w-7 cursor-pointer accent-emerald-600" checked={allShown} data-wa-all
              onChange={() => setPicked(m => { const n = new Map(m); shown.forEach(r => (allShown ? n.delete(r.id) : n.set(r.id, r))); return n })} />
            <span className="font-semibold">Select all ({shown.length})</span>
          </li>
          {shown.map(r => (
            <li key={r.id}>
              <label className="flex cursor-pointer items-center gap-4 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800">
                <input type="checkbox" className="h-7 w-7 cursor-pointer accent-emerald-600" checked={picked.has(r.id)} onChange={() => flip(r)} data-wa-girl={r.full_name} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold">{r.full_name}</span>
                  <span className="block truncate text-xs text-slate-500">{r.passport_number || ''}{r.sent_to?.length ? ` · sent to ${r.sent_to.join(', ')}` : ''}{r.failed ? ' · last send failed' : ''}</span>
                </span>
                <Link to={`/profiles/${r.id}`} onClick={e => e.stopPropagation()} className="text-xs text-teal-700 underline">Open</Link>
              </label>
            </li>
          ))}
        </ul>
      )}
      <WhatsAppAgentProfiles reloadKey={sentAt} onSent={load} />
      {picked.size > 0 && (
        <div className="fixed bottom-4 left-1/2 z-40 w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 space-y-2">
          {sending
            ? <div className="rounded-2xl bg-white p-2 shadow-2xl dark:bg-slate-900"><WhatsAppSendPicked picked={[...picked.values()]} onClose={() => { setSending(false); load(); setSentAt(Date.now()) }} /></div>
            : <button type="button" onClick={() => setSending(true)} data-wa-send-picked
                className="w-full rounded-2xl bg-emerald-600 py-4 text-lg font-bold text-white shadow-2xl hover:bg-emerald-700">💬 Send {picked.size} to WhatsApp</button>}
        </div>
      )}
    </div>
  )
}

/** Each agent's header text: written above her name on what goes to that agent. */
function AgentHeaders() {
  const [agents, setAgents] = useState(null)
  const [heads, setHeads] = useState({})
  useEffect(() => {
    wa.get('/whatsapp/agents').then(r => setAgents((r.data || []).filter(a => a.active))).catch(() => setAgents([]))
    wa.get('/whatsapp/agent-headers').then(r => setHeads(r.data || {})).catch(() => {})
  }, [])
  const save = (id) => wa.post(`/whatsapp/agent-headers/${id}`, { text: heads[id] || '' }).then(() => toast.success('Saved')).catch(e => toast.error(err(e)))
  if (agents === null) return <p className="text-sm text-slate-500">Loading…</p>
  if (!agents.length) return <p className="text-sm text-slate-500">No agents yet: Settings → Integrations → WhatsApp.</p>
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700" data-wa-headers>
      {agents.map(a => (
        <div key={a.id} className="flex flex-wrap items-center gap-2">
          <span className="w-40 shrink-0 truncate text-sm font-semibold">{a.name}</span>
          <input value={heads[a.id] || ''} onChange={e => setHeads(h => ({ ...h, [a.id]: e.target.value }))} placeholder="Header"
            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-900" data-wa-header={a.name} />
          <button type="button" onClick={() => save(a.id)} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white">Save</button>
        </div>
      ))}
    </div>
  )
}
