import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import Card from './shared/Card'
import api from '../services/api'
import { off } from '../lib/offSwitch'

/**
 * The agency's own details after the first start (backend routes/agencyDetails.js): the owner's name and the phones
 * can be changed; the agency's name is shown only. Off: adal-off "agency-details" or ADAL_AGENCY_DETAILS=0.
 */
const FIELDS = [['owner_name', 'Owner / manager name'], ['phone1', 'Agency phone'], ['phone2', 'Owner phone'], ['phone3', 'Other phone (optional)']]

export default function AgencyDetailsCard() {
  const [d, setD] = useState(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (off('agency-details')) return
    api.get('/agency-details').then(r => setD(r.data)).catch(() => {})
  }, [])
  if (!d?.on || !d.exists) return null
  const save = async () => {
    setSaving(true)
    try {
      await api.put('/agency-details', Object.fromEntries(FIELDS.map(([k]) => [k, d[k] || ''])))
      toast.success('Agency details saved')
    } catch (e) { toast.error(e.response?.data?.error || 'Failed to save') }
    setSaving(false)
  }
  const inp = 'w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm'
  return (
    <Card>
      <h2 className="font-display text-lg font-bold mb-1">Agency details</h2>
      <p className="mb-3 text-sm text-slate-500">{d.name}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map(([k, label]) => (
          <label key={k} className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700 dark:text-slate-300">{label}</span>
            <input className={inp} type={k === 'owner_name' ? 'text' : 'tel'} value={d[k] || ''} onChange={e => setD({ ...d, [k]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="mt-3 flex justify-end">
        <button type="button" disabled={saving} onClick={save} className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </Card>
  )
}
