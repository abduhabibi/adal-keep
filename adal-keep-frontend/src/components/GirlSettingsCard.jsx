import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import Card from './shared/Card'
import { useGirlParts } from '../lib/girlParts'
import { gw, stageName } from '../lib/girlWords'

/**
 * Settings → Steps & documents (the owner 2026-12-03): the days a girl may stay in each step before she shows as
 * "stuck" (item 10), and each country's documents (item 13). Each half only while its part is on.
 */
export default function GirlSettingsCard() {
  const on = useGirlParts()
  const [days, setDays] = useState(null)
  const [docs, setDocs] = useState(null)
  const [newC, setNewC] = useState('')
  useEffect(() => {
    if (on('stagetimes')) api.get('/girls/settings/stage-days').then(r => setDays(r.data)).catch(() => {})
    if (on('countrydocs')) api.get('/girls/settings/country-docs').then(r => setDocs(Object.fromEntries(Object.entries(r.data || {}).map(([c, l]) => [c, l.join('\n')])))).catch(() => {})
  }, [on('stagetimes'), on('countrydocs')]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!on('stagetimes') && !on('countrydocs')) return null
  const saveDays = async () => {
    try { const r = await api.post('/girls/settings/stage-days', days); setDays(r.data.days); toast.success(gw('saved')) } catch (e) { toast.error(e?.response?.data?.error || e.message) }
  }
  const saveDocs = async () => {
    const body = Object.fromEntries(Object.entries(docs).map(([c, t]) => [c, t.split('\n').map(x => x.trim()).filter(Boolean)]))
    try { await api.post('/girls/settings/country-docs', body); toast.success(gw('saved')) } catch (e) { toast.error(e?.response?.data?.error || e.message) }
  }
  const field = 'rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-800'
  return (
    <Card>
      {on('stagetimes') && days && (
        <section data-girl-stage-days className="mb-6">
          <h2 className="mb-3 font-display text-lg font-bold">{gw('stageDays')}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {Object.entries(days).map(([k, v]) => (
              <label key={k} className="text-xs text-slate-500">{stageName(k)}
                <input type="number" min="1" max="365" value={v} data-stage-days={k} onChange={e => setDays(d => ({ ...d, [k]: e.target.value }))} className={`${field} block w-full`} />
              </label>
            ))}
          </div>
          <button type="button" onClick={saveDays} data-stage-days-save className="mt-3 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white">{gw('save')}</button>
        </section>
      )}
      {on('countrydocs') && docs && (
        <section data-girl-country-docs>
          <h2 className="mb-1 font-display text-lg font-bold">{gw('countryDocs')}</h2>
          <p className="mb-3 text-xs text-slate-500">{gw('onePerLine')}</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries(docs).map(([c, t]) => (
              <label key={c} className="text-sm font-semibold">{c}
                <textarea rows={8} value={t} data-country-docs={c} onChange={e => setDocs(d => ({ ...d, [c]: e.target.value }))} className={`${field} mt-1 block w-full font-normal`} />
              </label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <input value={newC} onChange={e => setNewC(e.target.value)} placeholder={gw('country')} className={field} />
            <button type="button" disabled={!newC.trim() || docs[newC.trim()] != null} onClick={() => { setDocs(d => ({ ...d, [newC.trim()]: '' })); setNewC('') }} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-40 dark:border-slate-600">{gw('addCountry')}</button>
            <button type="button" onClick={saveDocs} data-country-docs-save className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white">{gw('save')}</button>
          </div>
        </section>
      )}
    </Card>
  )
}
