import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import api from '../services/api'

/**
 * EPRO designs — one per Saudi agent (the WhatsApp agents), like a CV template: its page (HTML + CSS), header,
 * signature and stamp (backend services/eproDesigns.js; off: ADAL_EPRO_DESIGNS=0). The pictures are kept exactly as
 * chosen. On the page: {{full_name}}, {{passport_number}}, {{nationality}}, {{date_of_birth}}, {{religion}},
 * {{employer_name}}, {{contract_number}}, {{visa_number}}, {{labor_id}}, {{agent_name}}, {{musaned_office}},
 * {{agency_name}}, {{today}}, and the pictures {{photo}}, {{header}}, {{signature}}, {{stamp}}; {{#x}}…{{/x}} shows only when x has a value.
 */
const PICS = [['header', 'Header'], ['signature', 'Signature'], ['stamp', 'Stamp']]
const asDataUri = (file) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file) })

export default function EproDesignsPage() {
  const [params, setParams] = useSearchParams()
  const [agents, setAgents] = useState(null)
  const [off, setOff] = useState(false)
  const [d, setD] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [preview, setPreview] = useState('')
  const timer = useRef(null)
  const agentId = Number(params.get('agent')) || null

  const load = () => api.get('/epro/agents', { adalNoCache: true }).then(r => setAgents(r.data.agents || [])).catch(e => { if (e.response?.status === 404) setOff(true); setAgents([]) })
  useEffect(() => { load() }, [])
  useEffect(() => {
    if (!agentId) { setD(null); return }
    api.get(`/epro/designs/${agentId}`, { adalNoCache: true }).then(r => { setD(r.data); setDirty(false) }).catch(() => setD(null))
  }, [agentId])
  useEffect(() => {
    if (!d || !agentId) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      api.post(`/epro/designs/${agentId}/preview`, { html_content: d.html_content, css_content: d.css_content, header: d.header || '', signature: d.signature || '', stamp: d.stamp || '' }, { responseType: 'text' })
        .then(r => setPreview(String(r.data))).catch(() => {})
    }, 400)
    return () => clearTimeout(timer.current)
  }, [d, agentId])

  const set = (k, v) => { setD(x => ({ ...x, [k]: v })); setDirty(true) }
  const save = async () => {
    try { setD((await api.put(`/epro/designs/${agentId}`, { html_content: d.html_content, css_content: d.css_content, header: d.header || '', signature: d.signature || '', stamp: d.stamp || '' })).data); setDirty(false); toast.success('Saved'); load() }
    catch (e) { toast.error(e.response?.data?.error || 'Could not save') }
  }
  if (off) return <div className="p-6 text-sm text-slate-500">EPRO designs are turned off on this PC.</div>
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800 dark:text-slate-100">EPRO designs</h1>
        <p className="text-sm text-slate-500">Each Saudi agent has its own EPRO: its header, its signature and stamp. "Make EPRO" on a girl uses the design of the agent who chose her.</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <div className="space-y-1">
          {agents == null && <p className="text-sm text-slate-500">Loading…</p>}
          {agents?.length === 0 && <p className="text-sm text-slate-500">No Saudi agents yet: add them on the WhatsApp page.</p>}
          {agents?.map(a => (
            <button key={a.id} type="button" onClick={() => setParams({ agent: a.id })}
              className={`block w-full rounded-lg border px-3 py-2 text-left text-sm ${a.id === agentId ? 'border-violet-500 bg-violet-50 dark:bg-violet-900/20' : 'border-slate-200 dark:border-slate-700'}`}>
              <b>{a.name}</b>{a.musaned_office && <span className="block text-xs text-slate-500">{a.musaned_office}</span>}
              <span className={`text-xs ${a.has_design ? 'text-teal-600' : 'text-amber-600'}`}>{a.has_design ? 'Has its EPRO design' : 'No design yet'}</span>
            </button>
          ))}
        </div>
        {d && (
          <div className="grid gap-4 xl:grid-cols-2">
            <div className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                {PICS.map(([k, label]) => (
                  <div key={k} className="rounded-lg border border-slate-200 p-2 text-xs dark:border-slate-700">
                    <b>{label}</b>
                    {d[k] ? <img src={d[k]} alt={label} className="my-1 h-16 w-full object-contain" /> : <div className="my-1 flex h-16 items-center justify-center text-slate-400">none</div>}
                    <label className="cursor-pointer text-violet-600 underline">Choose<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async e => { const f = e.target.files?.[0]; if (f) set(k, await asDataUri(f)) }} /></label>
                    {d[k] && <button type="button" className="ml-2 text-slate-500 underline" onClick={() => set(k, '')}>Remove</button>}
                  </div>
                ))}
              </div>
              <label className="block text-xs font-semibold">Page (HTML)
                <textarea value={d.html_content || ''} onChange={e => set('html_content', e.target.value)} rows={14} className="mt-1 w-full rounded-lg border p-2 font-mono text-xs dark:bg-slate-900" /></label>
              <label className="block text-xs font-semibold">Style (CSS)
                <textarea value={d.css_content || ''} onChange={e => set('css_content', e.target.value)} rows={8} className="mt-1 w-full rounded-lg border p-2 font-mono text-xs dark:bg-slate-900" /></label>
              <button type="button" disabled={!dirty && !d.is_default} onClick={save} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Save this agent's EPRO</button>
            </div>
            <iframe title="EPRO preview" srcDoc={preview} className="h-[80vh] w-full rounded-lg border bg-white" sandbox="" />
          </div>
        )}
      </div>
    </div>
  )
}
