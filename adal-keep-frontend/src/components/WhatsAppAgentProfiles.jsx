/**
 * The WhatsApp page, by agent (the owner, 2026-12-02: "show me which agents have which available profiles"):
 * under each agent's name and number, the ready girls not sent to that agent yet, with big select boxes and
 * "Send to <agent>" — the agents' send that was there (/whatsapp/bulk, that one agent). Names only, no photos.
 * Off: ADAL_WA_AGENT_PROFILES=0 (the list answers 404 and this part is not shown), or ?adal_off=waagents.
 */
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { wa } from '../lib/whatsapp'
import { off } from '../lib/offSwitch'

const err = (e) => e?.response?.data?.error || (e?.response ? e.message : 'The PC with the WhatsApp link does not answer — is it on?')

export default function WhatsAppAgentProfiles({ reloadKey = 0, onSent }) {
  const [agents, setAgents] = useState(null)   // null: loading · false: switched off
  const [picked, setPicked] = useState({})     // agent id → Set of profile ids
  const [busy, setBusy] = useState(null)       // the agent id being sent to
  const load = () => wa.get('/whatsapp/agent-profiles').then(r => setAgents(r.data || []))
    .catch(e => { if (e?.response?.status === 404) setAgents(false); else { setAgents([]); toast.error(err(e)) } })
  useEffect(() => { if (off('waagents')) setAgents(false); else load() }, [reloadKey])
  if (agents === false) return null
  const flip = (a, id) => setPicked(m => { const s = new Set(m[a] || []); s.has(id) ? s.delete(id) : s.add(id); return { ...m, [a]: s } })
  const wait = async () => {
    for (let i = 0; i < 900; i++) {
      await new Promise(ok => setTimeout(ok, 2000))
      const { data } = await wa.get('/whatsapp/bulk').catch(() => ({ data: { running: true } }))
      if (!data.running) return data
    }
  }
  const send = async (a) => {
    const ids = [...(picked[a.id] || [])].filter(id => a.profiles.some(p => p.id === id))
    if (!ids.length) return toast.error('Tick the girls to send')
    setBusy(a.id)
    try {
      const { data } = await wa.post('/whatsapp/bulk', { profile_ids: ids, agent_ids: [a.id] })
      if (data?.queued) toast.success(`${ids.length} CV${ids.length === 1 ? '' : 's'} to ${a.name}: sent as soon as the PC is on`, { duration: 7000 })
      else {
        toast.success(`Sending ${ids.length} CV${ids.length === 1 ? '' : 's'} to ${a.name}…`)
        const d = await wait()
        if (d) toast[d.failed ? 'error' : 'success'](d.failed ? `${d.sent} sent · ${d.failed} not sent — ${d.errors?.[0] || ''}` : `Sent to ${a.name}`, { duration: 8000 })
      }
      setPicked(m => ({ ...m, [a.id]: new Set() }))
      load(); onSent?.()
    } catch (e) { toast.error(err(e)) } finally { setBusy(null) }
  }
  return (
    <section className="space-y-3" data-wa-by-agent>
      <h2 className="font-display text-xl font-bold">By agent</h2>
      {agents === null ? <p className="text-slate-500">Loading…</p> : !agents.length ? (
        <p className="rounded-xl bg-slate-50 px-4 py-6 text-center text-slate-500 dark:bg-slate-900">No agents yet: Settings → Integrations → WhatsApp.</p>
      ) : agents.map(a => {
        const s = picked[a.id] || new Set()
        const all = a.profiles.length > 0 && a.profiles.every(p => s.has(p.id))
        return (
          <div key={a.id} className="rounded-xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900" data-wa-agent={a.name}>
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <span className="min-w-0">
                <span className="block truncate text-base font-bold">{a.name}</span>
                <span className="block truncate text-xs text-slate-500">{a.number ? `+${a.number}` : ''}{a.office ? ` · ${a.office}` : ''}</span>
              </span>
              <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">{a.profiles.length} to send</span>
            </div>
            {!a.profiles.length ? <p className="px-4 py-3 text-sm text-slate-500">Every ready girl was sent to {a.name}.</p> : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                <li className="flex items-center gap-4 px-4 py-3">
                  <input type="checkbox" className="h-7 w-7 cursor-pointer accent-emerald-600" checked={all} data-wa-agent-all={a.name}
                    onChange={() => setPicked(m => ({ ...m, [a.id]: all ? new Set() : new Set(a.profiles.map(p => p.id)) }))} />
                  <span className="font-semibold">Select all ({a.profiles.length})</span>
                </li>
                {a.profiles.map(p => (
                  <li key={p.id}>
                    <label className="flex cursor-pointer items-center gap-4 px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800">
                      <input type="checkbox" className="h-7 w-7 cursor-pointer accent-emerald-600" checked={s.has(p.id)} onChange={() => flip(a.id, p.id)} data-wa-agent-girl={p.full_name} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-semibold">{p.full_name}</span>
                        <span className="block truncate text-xs text-slate-500">{p.passport_number}</span>
                      </span>
                    </label>
                  </li>
                ))}
                {s.size > 0 && (
                  <li className="px-4 py-3">
                    <button type="button" disabled={busy !== null} onClick={() => send(a)} data-wa-agent-send={a.name}
                      className="w-full rounded-xl bg-emerald-600 py-3 text-base font-bold text-white hover:bg-emerald-700 disabled:opacity-60">
                      {busy === a.id ? 'Sending…' : `💬 Send ${s.size} to ${a.name}`}
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>
        )
      })}
    </section>
  )
}
