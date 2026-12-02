import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import api from '../services/api'

/** "Make EPRO" on her profile: the agent who chose her is picked already; the PDF goes into her documents (EPRO). */
export default function MakeEproButton({ profileId, onMade }) {
  const navigate = useNavigate()
  const [on, setOn] = useState(false)
  const [open, setOpen] = useState(false)
  const [agents, setAgents] = useState([])
  const [agent, setAgent] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.get('/epro/agents', { adalNoCache: true }).then(r => { setOn(true); setAgents(r.data.agents || []) }).catch(() => setOn(false)) }, [])
  useEffect(() => { if (open) api.get(`/epro/for/${profileId}`, { adalNoCache: true }).then(r => { if (r.data.agent) setAgent(String(r.data.agent.id)) }).catch(() => {}) }, [open, profileId])
  if (!on) return null
  const make = async () => {
    setBusy(true)
    try {
      const { data } = await api.post(`/epro/make/${profileId}`, { agent_id: agent ? Number(agent) : null }, { timeout: 120000 })
      toast.success(`EPRO made with ${data.agent.name}'s design`)
      window.open(`/api/files/${data.file_id}/download`, '_blank', 'noopener')
      setOpen(false); onMade?.()
    } catch (e) { toast.error(e.response?.data?.error || 'Could not make the EPRO') }
    setBusy(false)
  }
  const chosen = agents.find(a => String(a.id) === agent)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rounded-lg bg-sky-700 px-3 py-2 text-sm font-semibold text-white hover:bg-sky-800">📝 Make EPRO</button>
      {open && createPortal(
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-3" role="dialog" aria-label="Make EPRO">
          <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-900">
            <h2 className="text-lg font-bold">Make EPRO</h2>
            <label className="block text-sm">Saudi agent
              <select value={agent} onChange={e => setAgent(e.target.value)} className="mt-1 w-full rounded-lg border p-2 dark:bg-slate-800">
                <option value="">— pick her agent —</option>
                {agents.map(a => <option key={a.id} value={a.id}>{a.name}{a.has_design ? '' : ' (no design yet)'}</option>)}
              </select>
            </label>
            {chosen && !chosen.has_design && <p className="text-xs text-amber-700">{chosen.name} has no EPRO design yet.</p>}
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy || !agent || (chosen && !chosen.has_design)} onClick={make} className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Making…' : 'Make EPRO'}</button>
              <button type="button" onClick={() => navigate(`/epro-designs${agent ? `?agent=${agent}` : ''}`)} className="rounded-lg border px-3 py-2 text-sm">Edit EPRO designs</button>
              <button type="button" onClick={() => setOpen(false)} className="ml-auto rounded-lg border px-3 py-2 text-sm">Close</button>
            </div>
          </div>
        </div>, document.body)}
    </>
  )
}
