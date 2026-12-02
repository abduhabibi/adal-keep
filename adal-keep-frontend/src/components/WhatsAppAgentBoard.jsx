import { useCallback, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { wa } from '../lib/whatsapp'
import { onDataChange } from '../lib/changes'

/**
 * Each agent with the girls whose CV is ready for them and has not gone to them yet (GET /whatsapp/agents/ready; off: ADAL_WA_AGENT_BOARD=0).
 * Tick some (or all), press Send: the same bulk send as everywhere else, to that agent only.
 */
const err = (e) => e?.response?.data?.error || e.message

export default function WhatsAppAgentBoard({ connected = true }) {
  const [data, setData] = useState(null)
  const [pick, setPick] = useState({})   // agent id -> Set of girl ids
  const [busy, setBusy] = useState(null)
  const load = useCallback(() => wa.get('/whatsapp/agents/ready').then(r => setData(r.data)).catch(() => setData({ enabled: false, agents: [] })), [])
  useEffect(() => { load(); return onDataChange(['whatsapp_sends', 'whatsapp_log', 'profiles'], load, 1500) }, [load])
  if (!data?.enabled || !data.agents.length) return null
  const toggle = (a, id) => setPick(p => { const s = new Set(p[a] || []); s.has(id) ? s.delete(id) : s.add(id); return { ...p, [a]: s } })
  const all = (a, ids) => setPick(p => ({ ...p, [a]: new Set((p[a]?.size === ids.length) ? [] : ids) }))
  const send = async (a) => {
    const ids = [...(pick[a.id] || [])]
    if (!ids.length) return
    setBusy(a.id)
    try { await wa.post('/whatsapp/bulk', { profile_ids: ids, agent_ids: [a.id] }, { timeout: 30000 }); toast.success(`Sending ${ids.length} to ${a.name}`); setPick(p => ({ ...p, [a.id]: new Set() })); setTimeout(load, 4000) }
    catch (e) { toast.error(err(e)) }
    setBusy(null)
  }
  return (
    <section className="panel space-y-3 p-4" data-agent-board>
      <h2 className="font-display text-lg font-bold">Ready for each agent</h2>
      {data.agents.map(a => {
        const ids = a.ready.map(g => g.id), chosen = pick[a.id] || new Set()
        return (
          <details key={a.id} open={a.ready.length > 0 && data.agents.length <= 3} className="rounded-xl border border-slate-200 dark:border-slate-700">
            <summary className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm font-semibold">
              <span translate="no">{a.name}</span><span className="text-xs text-slate-500">{a.ready.length} ready</span>
            </summary>
            {a.ready.length === 0 ? <p className="px-3 pb-3 text-xs text-slate-500">All sent</p> : (
              <div className="space-y-1 px-3 pb-3">
                <div className="flex items-center justify-between text-xs">
                  <button type="button" onClick={() => all(a.id, ids)} className="text-teal-700 hover:underline">{chosen.size === ids.length ? 'Clear' : 'Select all'}</button>
                  <button type="button" disabled={!chosen.size || busy === a.id || !connected} onClick={() => send(a)}
                    className="rounded-lg bg-teal-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50">{busy === a.id ? 'Sending…' : `Send ${chosen.size || ''}`.trim()}</button>
                </div>
                <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto text-sm dark:divide-slate-800">
                  {a.ready.map(g => (
                    <li key={g.id}><label className="flex cursor-pointer items-center gap-2 py-1.5">
                      <input type="checkbox" checked={chosen.has(g.id)} onChange={() => toggle(a.id, g.id)} />
                      <span className="min-w-0 flex-1 truncate" translate="no">{g.full_name}</span>
                      <span className="text-xs text-slate-400" translate="no">{g.passport_number || ''}</span>
                    </label></li>
                  ))}
                </ul>
              </div>
            )}
          </details>
        )
      })}
    </section>
  )
}
