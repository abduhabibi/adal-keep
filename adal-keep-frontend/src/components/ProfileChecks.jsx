import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../services/api'
import { profileWarnings } from '../lib/profileChecks'
import { checkOn } from '../lib/profileChecksOn'
import { girlOn } from '../lib/girlParts'
import { gw } from '../lib/girlWords'

/** Her passport and age, said plainly at the top of her page and on the form (off: ?adal_off=passportwarn). */
export function ProfileWarnings({ profile, className = '' }) {
  if (!profile || !checkOn('passportwarn')) return null
  const list = profileWarnings(profile)
  if (!list.length) return null
  return (
    <div role="status" data-profile-warnings className={`space-y-1 ${className}`}>
      {list.map(w => (
        <p key={w.kind} className={`rounded-lg border-l-4 px-3 py-2 text-sm font-semibold ${w.level === 'red'
          ? 'border-l-red-500 bg-red-50 text-red-800 dark:bg-red-900/20 dark:text-red-200'
          : 'border-l-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-900/20 dark:text-amber-100'}`}>
          {w.level === 'red' ? '⛔' : '⚠️'} {w.text}
        </p>
      ))}
    </div>
  )
}

/** The passport number typed on the form: another profile has it already → said, with a link (off: ?adal_off=dupwarn). */
export function SamePassport({ number, selfId }) {
  const [same, setSame] = useState(null)
  const pn = String(number || '').trim().toUpperCase()
  useEffect(() => {
    setSame(null)
    if (!checkOn('dupwarn') || pn.length < 6) return
    let alive = true
    const t = setTimeout(() => {
      api.get('/profiles', { params: { q: pn }, timeout: 8000 }).then(r => {
        const rows = Array.isArray(r.data) ? r.data : r.data?.profiles || r.data?.rows || []
        const hit = rows.find(p => String(p.passport_number || '').trim().toUpperCase() === pn && String(p.id) !== String(selfId || ''))
        if (alive) setSame(hit || null)
      }).catch(() => {})
    }, 400)
    return () => { alive = false; clearTimeout(t) }
  }, [pn, selfId])
  if (!same) return null
  return (
    <p data-same-passport className="mt-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-100">
      ⚠️ This passport already has a profile: <Link to={`/profiles/${same.id}`} className="font-semibold underline">{same.full_name || `#${same.id}`}</Link>
    </p>
  )
}

/**
 * The same girl by her name (any order) and date of birth, though her passport differs or is not typed yet
 * (the owner 2026-12-03, item 18; backend /girls/same; off: ADAL_DUP_NAME_DOB=0, ?adal_off=dupnamedob).
 */
export function SameGirl({ name, dob, selfId }) {
  const [same, setSame] = useState([])
  const n = String(name || '').trim(), d = String(dob || '').trim()
  useEffect(() => {
    setSame([])
    if (!girlOn('dupnamedob') || n.split(/\s+/).length < 2 || d.length < 8) return
    let alive = true
    const t = setTimeout(() => api.get('/girls/same', { params: { name: n, dob: d, self: selfId || '' }, timeout: 8000 }).then(r => { if (alive) setSame(r.data || []) }).catch(() => {}), 500)
    return () => { alive = false; clearTimeout(t) }
  }, [n, d, selfId])
  if (!same.length) return null
  return (
    <p data-same-girl className="mt-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-100">
      ⚠️ {gw('sameGirl')} {same.map((p, i) => <span key={p.id}>{i ? ', ' : ' '}<Link to={`/profiles/${p.id}`} className="font-semibold underline">{p.full_name}{p.passport_number ? ` (${p.passport_number})` : ''}</Link></span>)}
    </p>
  )
}
