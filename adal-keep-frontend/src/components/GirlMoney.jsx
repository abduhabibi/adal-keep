/**
 * Money per girl on her page (the owner, 2026-12-03): her costs (broker commission, medical fee, Musaned fee,
 * other costs), what the agent paid for her, and the profit, per currency. Shown only to a role with "see money"
 * (the PC checks every call). The kinds can be renamed, added and put away here. Off: ADAL_MONEY=0 / ?adal_off=money.
 */
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { moneyMay, CURRENCIES, fmtMoney } from '../lib/money'
import { off } from '../lib/offSwitch'

const err = (e) => e?.response?.data?.error || e.message

// Taken off her page (the owner, 2026-12-03: "remove the money stuff in the profiles"): nothing is shown, the data and
// the routes stay. Back on this window with ?adal_off=moneyhide (the hiding switched off).
export default function GirlMoney(props) {
  if (!off('moneyhide')) return null
  return <GirlMoneyShown {...props} />
}

function GirlMoneyShown({ profileId }) {
  const [may, setMay] = useState(false)
  const [data, setData] = useState(null)
  const [types, setTypes] = useState([])
  const [form, setForm] = useState({ type_id: '', amount: '', currency: 'ETB', note: '' })
  const [kinds, setKinds] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = () => Promise.all([api.get(`/profiles/${profileId}/money`), api.get('/money/types?all=1')])
    .then(([m, t]) => { setData(m.data); setTypes(t.data || []) }).catch(e => { setData({ lines: [], totals: {} }); toast.error(err(e)) })
  useEffect(() => { moneyMay().then(ok => { setMay(ok); if (ok) load() }) }, [profileId]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!may) return null
  const active = types.filter(t => t.active)
  const add = async (e) => {
    e.preventDefault()
    if (!form.type_id) return toast.error('Choose the kind of money')
    setBusy(true)
    try { await api.post(`/profiles/${profileId}/money`, form); setForm(f => ({ ...f, amount: '', note: '' })); await load(); toast.success('Saved') }
    catch (e2) { toast.error(err(e2)) } finally { setBusy(false) }
  }
  const remove = async (l) => {
    if (!window.confirm(`Remove ${l.type_name} ${fmtMoney(l.amount, l.currency)}?`)) return
    try { await api.delete(`/money/lines/${l.id}`); await load() } catch (e) { toast.error(err(e)) }
  }
  const totals = Object.entries(data?.totals || {})
  return (
    <section className="panel space-y-3 p-4 sm:p-6" data-girl-money>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Money</h2>
        <button type="button" onClick={() => setKinds(k => !k)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-600">Kinds of money</button>
      </div>
      {kinds && <MoneyKinds types={types} onChange={load} />}
      {data === null ? <p className="text-sm text-slate-500">Loading…</p> : (<>
        {totals.length > 0 && (
          <div className={`grid gap-2 ${totals.length > 1 ? 'sm:grid-cols-2' : ''}`} data-money-totals>
            {totals.map(([c, t]) => (
              <div key={c} className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800">
                <div className="flex justify-between gap-3"><span>Costs</span><span className="whitespace-nowrap">{fmtMoney(t.cost, c)}</span></div>
                <div className="flex justify-between gap-3"><span>Received from the agent</span><span className="whitespace-nowrap">{fmtMoney(t.income, c)}</span></div>
                <div className={`flex justify-between gap-3 font-bold ${t.profit < 0 ? 'text-red-600' : 'text-emerald-700 dark:text-emerald-400'}`}><span>Profit</span><span className="whitespace-nowrap">{fmtMoney(t.profit, c)}</span></div>
              </div>
            ))}
          </div>
        )}
        {!data.lines.length ? <p className="text-sm text-slate-500">No money written for her yet.</p> : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm dark:divide-slate-800 dark:border-slate-700">
            {data.lines.map(l => (
              <li key={l.id} className="flex items-center gap-3 px-3 py-2">
                <span className="w-24 shrink-0 text-xs text-slate-500">{l.day}</span>
                <span className="min-w-0 flex-1 truncate">{l.type_name}{l.note ? <span className="text-slate-500"> · {l.note}</span> : null}</span>
                <span className={l.kind === 'income' ? 'font-semibold text-emerald-700 dark:text-emerald-400' : 'font-semibold'}>{l.kind === 'income' ? '+' : '−'}{fmtMoney(l.amount, l.currency)}</span>
                <button type="button" onClick={() => remove(l)} aria-label="Remove" title="Remove" className="rounded px-1.5 text-slate-400 hover:text-red-600">✕</button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <select value={form.type_id} onChange={e => setForm(f => ({ ...f, type_id: e.target.value }))} aria-label="Kind of money" className="field min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900">
            <option value="">Kind of money…</option>
            {active.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <input value={form.amount} onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} inputMode="decimal" placeholder="Amount" aria-label="Amount" className="field w-28 rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" />
          <select value={form.currency} onChange={e => setForm(f => ({ ...f, currency: e.target.value }))} aria-label="Currency" className="field rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900">
            {CURRENCIES.map(c => <option key={c}>{c}</option>)}
          </select>
          <input value={form.note} onChange={e => setForm(f => ({ ...f, note: e.target.value }))} placeholder="Note" aria-label="Note" className="field min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" />
          <button type="submit" disabled={busy} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy ? 'Saving…' : 'Add'}</button>
        </form>
      </>)}
    </section>
  )
}

/** The kinds of money: rename, add (a cost or money received), put away. */
function MoneyKinds({ types, onChange }) {
  const [names, setNames] = useState({})
  const [fresh, setFresh] = useState({ name: '', kind: 'cost' })
  const save = (t, patch) => api.patch(`/money/types/${t.id}`, patch).then(() => { toast.success('Saved'); onChange() }).catch(e => toast.error(err(e)))
  const add = () => api.post('/money/types', fresh).then(() => { setFresh({ name: '', kind: 'cost' }); onChange() }).catch(e => toast.error(err(e)))
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700" data-money-kinds>
      {types.map(t => (
        <div key={t.id} className="flex flex-wrap items-center gap-2">
          <input value={names[t.id] ?? t.name} onChange={e => setNames(n => ({ ...n, [t.id]: e.target.value }))} aria-label="Name" className="field min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1.5 dark:border-slate-600 dark:bg-slate-900" />
          <span className="w-20 text-xs text-slate-500">{t.kind === 'income' ? 'received' : 'cost'}</span>
          <button type="button" onClick={() => save(t, { name: names[t.id] ?? t.name })} className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white">Save</button>
          <button type="button" onClick={() => save(t, { active: !t.active })} className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-600">{t.active ? 'Put away' : 'Use again'}</button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 dark:border-slate-800">
        <input value={fresh.name} onChange={e => setFresh(f => ({ ...f, name: e.target.value }))} placeholder="New kind" aria-label="New kind" className="field min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1.5 dark:border-slate-600 dark:bg-slate-900" />
        <select value={fresh.kind} onChange={e => setFresh(f => ({ ...f, kind: e.target.value }))} aria-label="Cost or received" className="field rounded-lg border border-slate-300 px-2 py-1.5 dark:border-slate-600 dark:bg-slate-900">
          <option value="cost">Cost</option><option value="income">Received</option>
        </select>
        <button type="button" onClick={add} className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white">Add</button>
      </div>
    </div>
  )
}
