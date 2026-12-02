import { useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'

/**
 * Settings → Portals: one password for the whole agency (backend services/agencyPassword.js). Every account below
 * whose password is left empty signs in with it; an account with its own password keeps that one. The password is
 * never shown again once saved: the server only says whether one is set.
 */
export default function AgencyPasswordSection({ status, onChange }) {
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (value) => {
    setBusy(true)
    try {
      const r = value ? await api.put('/portals/agency-password', { password: value }) : await api.delete('/portals/agency-password')
      toast.success(value ? 'Agency password saved' : 'Agency password removed')
      setPw('')
      onChange({ ...status, set: !!r.data?.set })
    } catch (e) { toast.error(e.response?.data?.error || 'Failed to save') }
    setBusy(false)
  }
  return (
    <section className="rounded-lg border border-slate-200 dark:border-slate-700 p-3">
      <h3 className="mb-1 text-sm font-semibold">Agency password</h3>
      <p className="mb-2 text-xs text-slate-500">
        {status.set ? 'Set. ' : 'Not set. '}Every account with an empty password uses it; an account with its own password keeps its own.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="password"
          autoComplete="new-password"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
          placeholder={status.set ? 'New agency password' : 'Agency password'}
          value={pw}
          onChange={e => setPw(e.target.value)}
        />
        <button type="button" disabled={busy || !pw.trim()} onClick={() => save(pw)}
          className="shrink-0 px-3 py-1.5 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-50">
          Save
        </button>
        {status.set && (
          <button type="button" disabled={busy} onClick={() => confirm('Remove the agency password? Accounts without their own password will have none.') && save('')}
            className="shrink-0 px-3 py-1.5 rounded-lg border border-red-300 text-red-600 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-900/20">
            Remove
          </button>
        )}
      </div>
    </section>
  )
}
