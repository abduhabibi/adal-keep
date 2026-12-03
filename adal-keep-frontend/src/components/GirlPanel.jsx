import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { useGirlParts } from '../lib/girlParts'
import { gw, stageName } from '../lib/girlWords'
import { DATE_KEYS, dateWarnings, stageAge, isStuck, followDay } from '../lib/girlDates'

/**
 * Her tracker on her page (the owner 2026-12-03; backend services/girlTracker.js): her step and for how long, the
 * steps after Wafid with the 90 days of calls, the dates that run out, her country's documents, her family and
 * consent. Each part only while it is on (lib/girlParts.js).
 */
const box = 'panel p-4 sm:p-5'
const input = 'w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-600 dark:bg-slate-800'
const Line = ({ level, children, ...rest }) => (
  <p {...rest} className={`rounded-lg border-l-4 px-3 py-2 text-sm font-semibold ${level === 'red'
    ? 'border-l-red-500 bg-red-50 text-red-800 dark:bg-red-900/20 dark:text-red-200'
    : 'border-l-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-900/20 dark:text-amber-100'}`}>{level === 'red' ? '⛔' : '⚠️'} {children}</p>
)
const COUNTRY_ALIAS = [[/saudi|ksa|ሳዑዲ|السعودية/i, 'Saudi Arabia'], [/emirates|uae|dubai|ዱባይ|الإمارات/i, 'UAE'], [/jordan|ዮርዳኖስ|الأردن/i, 'Jordan'], [/kuwait|ኩዌት|الكويت/i, 'Kuwait'],
  [/qatar|ኳታር|قطر/i, 'Qatar'], [/oman|ኦማን|عمان/i, 'Oman'], [/bahrain|ባህሬን|البحرين/i, 'Bahrain'], [/leban|ሊባኖስ|لبنان/i, 'Lebanon']]
export const countryOf = (v, lists = {}) => { const s = String(v || '').trim(); if (!s) return ''; const hit = Object.keys(lists).find(k => k.toLowerCase() === s.toLowerCase()); return hit || COUNTRY_ALIAS.find(([re]) => re.test(s))?.[1] || '' }

/** One box of hers: kept when left; its own component, so a save elsewhere never wipes what is being typed here. */
function GirlField({ k, type = 'text', value, keep }) {
  return (
    <label className="block text-xs text-slate-500">{gw(k)}
      <input type={type} defaultValue={value || ''} data-girl={k} className={input} onBlur={e => { if ((value || '') !== e.target.value) keep({ [k]: e.target.value }) }} />
    </label>
  )
}

export default function GirlPanel({ profile, fields = [] }) {
  const on = useGirlParts()
  const id = profile?.id
  const [info, setInfo] = useState(null)
  const [stages, setStages] = useState(null)   // { now: { stage, since }, days, history }
  const [calls, setCalls] = useState([])
  const [note, setNote] = useState('')
  const [docs, setDocs] = useState(null)
  // Hidden unless the PC has ADAL_GIRL_PANEL=1 (the owner 2026-12-03: her steps only through the curved-line journey).
  const any = on('panel') && ['stagetimes', 'afterwafid', 'expiries', 'countrydocs', 'family'].some(on)
  useEffect(() => {
    if (!id || !any) return
    let live = true
    api.get(`/girls/${id}/info`).then(r => live && setInfo(r.data || {})).catch(() => live && setInfo({}))
    if (on('stagetimes')) Promise.all([api.get('/girls/stages'), api.get(`/girls/${id}/stages`)]).then(([a, b]) => live && setStages({ now: a.data.now?.[id], days: a.data.days || {}, history: b.data || [] })).catch(() => {})
    if (on('afterwafid')) api.get(`/girls/${id}/calls`).then(r => live && setCalls(r.data || [])).catch(() => {})
    if (on('countrydocs')) api.get('/girls/settings/country-docs').then(r => live && setDocs(r.data || {})).catch(() => {})
    return () => { live = false }
  }, [id, any]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!id || !any || !info) return null
  const keep = async (patch) => {
    setInfo(i => ({ ...i, ...patch }))
    try { await api.post(`/girls/${id}/info`, patch) } catch (e) { toast.error(e?.response?.data?.error || e.message) }
  }
  const field = (k, type) => <GirlField key={k} k={k} type={type} value={info[k]} keep={keep} />
  const warns = on('expiries') ? dateWarnings(info) : []
  const stuck = stages?.now && isStuck(stages.now.stage, stages.now.since, stages.days)
  const country = on('countrydocs') && docs ? (countryOf(info['doc:__country'], docs) || countryOf(profile.destination_country, docs)) : ''
  const has = (name) => fields.some(f => String(f.name).toLowerCase() === name.toLowerCase() && (f.files || []).length)
  const list = country ? docs[country] || [] : []
  const missing = list.filter(d => !has(d) && info[`doc:${d}`] !== '1')
  const day = on('afterwafid') ? followDay(info.arrival_date) : null
  const noConsent = on('family') && info.consent !== 'yes'
  const logCall = async () => {
    if (!note.trim()) return
    try { const r = await api.post(`/girls/${id}/calls`, { note }); setCalls(c => [r.data.call, ...c]); setNote(''); toast.success(gw('saved')) } catch (e) { toast.error(e?.response?.data?.error || e.message) }
  }
  return (
    <div className="space-y-3" data-girl-panel>
      {(warns.length > 0 || stuck || (country && missing.length > 0) || noConsent) && (
        <div className="space-y-1" data-girl-warnings>
          {warns.map(w => <Line key={w.key} level={w.level}>{gw(w.level === 'red' ? 'expired' : 'endsIn', { n: gw(`n_${w.key}`), d: w.date, x: w.days })}</Line>)}
          {stuck && <Line level="red" data-girl-stuck>{gw('stuck', { s: stageName(stages.now.stage), d: stageAge(stages.now.since) })}</Line>}
          {country && missing.length > 0 && <Line level="amber">{gw('stillNeeds', { n: missing.length })}: {missing.join(', ')}</Line>}
          {noConsent && <Line level="amber">{gw('noConsent')}</Line>}
        </div>
      )}
      {on('stagetimes') && stages?.now && (
        <details className={box} data-girl-steps>
          <summary className="cursor-pointer font-display font-bold">{gw('steps')}</summary>
          <div className="mt-2" />
          <p className="text-sm">{gw('inFor', { s: stageName(stages.now.stage), d: stageAge(stages.now.since) })}</p>
          <ol className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
            {stages.history.map(h => <li key={h.id} className="rounded-full bg-slate-100 px-2 py-0.5 dark:bg-slate-800">{stageName(h.stage)} · {String(h.started_at).slice(0, 10)}</li>)}
          </ol>
        </details>
      )}
      {on('afterwafid') && (
        <details className={box} data-girl-after open={day !== null && day <= 90}>
          <summary className="cursor-pointer font-display font-bold">{gw('afterWafid')}</summary>
          <div className="mt-2" />
          <div className="grid gap-2 sm:grid-cols-5">
            {['visa_done', 'contract_done', 'ticket_done', 'flight_date', 'arrival_date'].map(k => field(k, 'date'))}
          </div>
          {day !== null && (
            <div className="mt-3 space-y-2" data-girl-followup>
              <p className="text-sm font-semibold">{gw('followUp')} · {day > 90 ? gw('followDone') : gw('dayOf', { d: day })}</p>
              <div className="flex gap-2">
                <input value={note} onChange={e => setNote(e.target.value)} placeholder={gw('whatSaid')} className={input} data-girl-call-note />
                <button type="button" onClick={logCall} disabled={!note.trim()} data-girl-call-save className="shrink-0 rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40">{gw('logCall')}</button>
              </div>
              {calls.length ? (
                <ul className="space-y-1 text-sm" data-girl-calls>{calls.map(c => <li key={c.id}><span className="text-xs text-slate-500">{String(c.at).slice(0, 16).replace('T', ' ')}{c.by ? ` · ${c.by}` : ''}</span> — {c.note}</li>)}</ul>
              ) : <p className="text-xs text-slate-500">{gw('noCalls')}</p>}
            </div>
          )}
        </details>
      )}
      {on('expiries') && (
        <details className={box} data-girl-dates>
          <summary className="cursor-pointer font-display font-bold">{gw('dates')}</summary>
          <div className="mt-2" />
          <div className="grid gap-2 sm:grid-cols-4">{DATE_KEYS.map(k => field(k, 'date'))}</div>
        </details>
      )}
      {on('countrydocs') && docs && (
        <details className={box} data-girl-docs open={!!country && missing.length > 0}>
          <summary className="cursor-pointer font-display font-bold">{country ? gw('docsFor', { c: country }) : gw('docs')}{country ? ` · ${missing.length ? gw('stillNeeds', { n: missing.length }) : '✓'}` : ''}</summary>
          <div className="my-2 flex flex-wrap items-center justify-between gap-2">
            <select value={country} onChange={e => keep({ 'doc:__country': e.target.value })} className="rounded-lg border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-800" data-girl-country>
              <option value="">{gw('pickCountry')}</option>
              {Object.keys(docs).map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          {country && <>
            <p className={`mb-2 text-sm font-semibold ${missing.length ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>{missing.length ? gw('stillNeeds', { n: missing.length }) : `✓ ${gw('allIn')}`}</p>
            <ul className="grid gap-1 sm:grid-cols-2">
              {list.map(d => {
                const auto = has(d), done = auto || info[`doc:${d}`] === '1'
                return (
                  <li key={d}><label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={done} disabled={auto} data-girl-doc={d} onChange={e => keep({ [`doc:${d}`]: e.target.checked ? '1' : '' })} />
                    <span className={done ? '' : 'font-semibold'}>{d}</span>
                  </label></li>
                )
              })}
            </ul>
          </>}
        </details>
      )}
      {on('family') && (
        <details className={box} data-girl-family>
          <summary className="cursor-pointer font-display font-bold">{gw('family')}</summary>
          <div className="mt-2" />
          <div className="grid gap-2 sm:grid-cols-3">{['family_name', 'family_relation', 'family_phone'].map(k => field(k))}</div>
          <div className="mt-2 grid items-end gap-2 sm:grid-cols-3">
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={info.consent === 'yes'} data-girl-consent onChange={e => keep({ consent: e.target.checked ? 'yes' : '', ...(e.target.checked && !info.consent_date ? { consent_date: new Date().toISOString().slice(0, 10) } : {}) })} />{gw('consent')}</label>
            {field('consent_date', 'date')}
            {field('consent_note')}
          </div>
        </details>
      )}
    </div>
  )
}
