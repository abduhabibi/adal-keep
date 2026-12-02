import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { off } from '../lib/offSwitch'

/**
 * One password for the agency (the owner, 2026-12-02): every portal account below with no password of its own logs in
 * with it (backend services/agencyPassword.js — locked in the vault, never sent back, only "set" or not).
 * Off: ADAL_AGENCY_PASSWORD=0 on the PC (the route answers 404, nothing shows) or ?adal_off=agencypw here.
 */
export default function AgencyPasswordCard() {
  const [state, setState] = useState(null)   // { set } | null (off or not answered)
  const [pw, setPw] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (off('agencypw')) return
    api.get('/portals/agency-password').then(r => setState(r.data?.on ? r.data : null)).catch(() => setState(null))
  }, [])
  if (!state) return null
  const save = async (value) => {
    setBusy(true)
    try {
      const { data } = await api.post('/portals/agency-password', { password: value })
      setState(data); setPw('')
      toast.success(data.set ? 'Agency password saved' : 'Agency password removed')
    } catch (e) { toast.error(e?.response?.data?.error || e.message) } finally { setBusy(false) }
  }
  return (
    <section data-agency-password className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <h3 className="text-sm font-semibold">One password for the agency</h3>
      <p className="mb-2 text-xs text-slate-500">Used by every account below that has no password of its own.
        {state.set ? <span className="ml-1 font-semibold text-emerald-700 dark:text-emerald-400" data-agency-password-set>✓ Set</span> : <span className="ml-1">Not set.</span>}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input type={show ? 'text' : 'password'} value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password"
          placeholder={state.set ? 'New password' : 'Password'} data-agency-password-input
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-800" />
        <button type="button" onClick={() => setShow(s => !s)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600">{show ? 'Hide' : 'Show'}</button>
        <button type="button" disabled={busy || !pw.trim()} onClick={() => save(pw)} data-agency-password-save
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40">Save</button>
        {state.set && <button type="button" disabled={busy} onClick={() => save('')} className="text-xs text-slate-500 underline">Remove</button>}
      </div>
    </section>
  )
}
