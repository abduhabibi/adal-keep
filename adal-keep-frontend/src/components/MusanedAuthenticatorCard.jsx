/**
 * Settings → Portals → Musaned authenticator: per Musaned account, the QR code
 * the authenticator app was set up with — dropped here or chosen from the
 * files (a picture or screenshot), or the key typed. Adal Keep then types
 * Musaned's 6-digit code itself; with the reCAPTCHA passing by itself, the
 * sign-in needs nobody. The key stays locked on this PC.
 */
import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import Card from './shared/Card'
import Button from './shared/Button'
import { onPhone } from '../lib/phoneMode'
import { w, Say } from '../lib/shortWords'

const err = (e) => e?.response?.data?.error || e.message

/**
 * Every account's Musaned code, asked of this PC every 2 s — the very code the
 * profile page shows and Adal Keep types (a page left open never shows a stale one).
 */
export function useMusanedCodes() {
  const [all, setAll] = useState(null)
  const load = useRef(null)
  useEffect(() => {
    let alive = true
    // No account has an authenticator here: there is no code to follow, asked again every 30 s.
    let none = false, n = 0
    load.current = () => api.get('/musaned/authenticators').then(r => { none = !Object.values(r.data || {}).some(v => v?.code); if (alive) setAll(r.data || {}) }).catch(() => {})
    load.current()
    const t = setInterval(() => { if (none && ++n % 15) return; load.current() }, 2000)
    return () => { alive = false; clearInterval(t) }
  }, [])
  return [all, () => load.current?.()]
}

const copyCode = (code) => navigator.clipboard?.writeText(code).then(() => toast.success(`Musaned code ${code} copied`, { duration: 1500 })).catch(() => toast.error('Could not copy'))

/** The account's code now: click to copy. The same as on the profile page. */
function LiveCode({ info }) {
  const code = String(info.code || ''), left = info.left || 30
  return (
    <button type="button" onClick={() => copyCode(code)} title="Click to copy"
      className="mt-2 flex w-full flex-wrap items-center gap-3 rounded-lg bg-emerald-50/60 px-3 py-2 text-left hover:bg-emerald-100/70 dark:bg-emerald-900/10 dark:hover:bg-emerald-900/30">
      <span className="text-xs text-slate-600 dark:text-slate-300">Authenticator: <b>{info.label || 'Musaned'}</b></span>
      <span className="font-mono text-xl font-bold tracking-[0.25em] text-emerald-700 dark:text-emerald-300">{code.slice(0, 3)} {code.slice(3)}</span>
      <span className="relative h-1.5 w-16 overflow-hidden rounded-full bg-emerald-100 dark:bg-emerald-900/40">
        {/* Shrinks with transform (the graphics chip), not width: a width that
            animated re-laid the whole Settings page every frame (Portals stuttered). */}
        <span className="absolute inset-0 origin-left bg-emerald-500 transition-transform duration-1000 ease-linear" style={{ transform: `scaleX(${Math.max(0, Math.min(1, left / 30))})` }} />
      </span>
      <span className="text-[11px] text-slate-500">{left}s · 📋{w('', ' click to copy')}</span>
    </button>
  )
}

export function Account({ a, has, onChange }) {
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState('')
  const input = useRef(null)
  // A phone: the code first; adding or changing the authenticator behind one button (no dropping there).
  const phone = onPhone()
  const [open, setOpen] = useState(false)
  const send = async (file, text = '') => {
    setBusy(true)
    try {
      const body = new FormData()
      if (file) body.append('image', file); else body.append('key', text)
      const { data } = await api.post(`/musaned/accounts/${a.id}/authenticator`, body, { headers: { 'Content-Type': 'multipart/form-data' } })
      toast.success(w(`${a.name}: saved — code ${data.code}`, `${a.name}: authenticator saved${data.label ? ` (${data.label})` : ''} — the code now is ${data.code}; it should match your app`), { duration: 10000 })
      setKey(''); onChange()
    } catch (e) { toast.error(err(e), { duration: 8000 }) }
    setBusy(false)
  }
  const remove = async () => {
    if (!confirm(w(`Remove the authenticator of ${a.name}?`, `Remove the authenticator of ${a.name}? Musaned codes are then typed by a person again.`))) return
    try { await api.delete(`/musaned/accounts/${a.id}/authenticator`); onChange() } catch (e) { toast.error(err(e)) }
  }
  return (
    <li className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-semibold">{a.name} <span className="font-normal text-slate-400">{a.username}</span></span>
        {has
          ? <span className="flex shrink-0 items-center gap-2 text-xs"><span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300">🔑 {w('Auto', 'Code typed by Adal Keep')}</span><button type="button" onClick={remove} className="text-red-600 hover:underline">Remove</button></span>
          : <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500 dark:bg-slate-800">{w('Typed by a person', 'A person types the code')}</span>}
      </div>
      {has && <LiveCode info={has} />}
      {phone && !open && (
        <button type="button" onClick={() => setOpen(true)} className="mt-2 text-xs font-semibold text-teal-700 hover:underline dark:text-teal-300">
          {has ? w('Change', 'Change the authenticator') : w('＋ Add authenticator', '＋ Add the authenticator (its QR picture or key)')}
        </button>
      )}
      {phone && open && (
        <div className="mt-2 space-y-2 rounded-lg border border-slate-200 p-3 text-xs dark:border-slate-700">
          <Button size="sm" variant="secondary" className="w-full" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Reading…' : w('📷 QR picture', '📷 Choose the QR picture')}</Button>
          <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) send(f) }} />
          <div className="text-center text-slate-400">{w('or key', 'or the key')}</div>
          <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="JBSW Y3DP EHPK 3PXP…" autoComplete="off"
            className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 font-mono text-sm dark:border-slate-600 dark:bg-slate-800" />
          <div className="flex gap-2">
            <Button size="sm" className="flex-1" disabled={busy || key.trim().length < 16} onClick={() => send(null, key)}>Save</Button>
            <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>Close</Button>
          </div>
          <Say className="text-slate-500" info>The office PC reads the QR, so it must be on for this.</Say>
        </div>
      )}
      {!phone && <div
        onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) send(f) }}
        onPaste={(e) => { const f = [...(e.clipboardData?.files || [])][0]; if (f) send(f) }}
        className={`mt-2 flex flex-wrap items-center gap-2 rounded-lg border-2 border-dashed p-3 text-xs transition ${over ? 'border-teal-500 bg-teal-50 dark:bg-teal-900/20' : 'border-slate-200 dark:border-slate-700'}`}>
        <span className="text-slate-500">{busy ? 'Reading…' : w(<>Drop <b>QR picture</b> or</>, <>Drop the authenticator <b>QR picture</b> here, or</>)}</span>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>{w('📁 Choose', '📁 Choose from files')}</Button>
        <input ref={input} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) send(f) }} />
        <span className="text-slate-400">{w('or key:', 'or the key:')}</span>
        <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="JBSW Y3DP EHPK 3PXP…" autoComplete="off"
          className="min-w-[10rem] flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs dark:border-slate-600 dark:bg-slate-800" />
        <Button size="sm" disabled={busy || key.trim().length < 16} onClick={() => send(null, key)}>Save</Button>
      </div>}
    </li>
  )
}

/** Settings → Integrations: each Musaned account's code right now, to read and type. */
export function MusanedCodesCard() {
  const [accounts, setAccounts] = useState(null)
  const [codes, reload] = useMusanedCodes()
  const has = codes || {}
  const load = () => {
    api.get('/musaned/accounts').then(r => setAccounts(r.data || [])).catch(() => setAccounts([]))
    reload()
  }
  useEffect(() => { load() }, [])
  if (!accounts) return null
  return (
    <Card>
      <h2 className="font-display text-lg font-bold mb-3 flex items-center gap-2" translate="no">Musaned code</h2>
      {accounts.length
        ? <ul className="space-y-2">{accounts.map(a => (
            <li key={a.id} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
              <span className="text-sm font-semibold">{a.name} <span className="font-normal text-slate-400">{a.username}</span></span>
              {has[a.id]
                ? <LiveCode info={has[a.id]} />
                : <p className="mt-1 text-xs text-slate-500">{w('No authenticator — add in Portals', 'No authenticator yet: add it in Settings → Portals.')}</p>}
            </li>
          ))}</ul>
        : <p className="text-sm text-slate-400">No Musaned account yet.</p>}
    </Card>
  )
}

export default function MusanedAuthenticatorCard() {
  const [accounts, setAccounts] = useState(null)
  const [codes, reload] = useMusanedCodes()
  const has = codes || {}
  const load = () => {
    api.get('/musaned/accounts').then(r => setAccounts(r.data || [])).catch(() => setAccounts([]))
    reload()
  }
  useEffect(() => { load() }, [])
  if (!accounts) return null
  return (
    <Card>
      <h2 className="font-display text-lg font-bold mb-3 flex items-center gap-2" translate="no">Musaned authenticator</h2>
      {onPhone() ? <Say className="text-sm text-slate-500 mb-3">
        Each Musaned account's 6-digit code right now (it changes every 30 seconds): tap it to copy. Adal Keep types it by itself when it signs in to Musaned.
      </Say> : <>{w(<p className="text-sm text-slate-500 mb-3" translate="no">QR code or key of each account's authenticator</p>, null)}<Say className="text-sm text-slate-500 mb-3" info>
        Give Adal Keep the authenticator's QR code — in Google Authenticator: ⋮ → <b>Transfer codes → Export codes</b>, tick Musaned, and screenshot the QR (or the QR Musaned showed when it was set up) — and Adal Keep types Musaned's 6-digit code itself.
        When the “I'm not a robot” box passes by itself, signing in to Musaned then needs nobody. The key is kept locked on this PC, and in the agency's locked copy for its own phones.
      </Say></>}
      {accounts.length
        ? <ul className="space-y-2">{accounts.map(a => <Account key={a.id} a={a} has={has[a.id] || null} onChange={load} />)}</ul>
        : <p className="text-sm text-slate-400">{w('No Musaned account yet', "No Musaned account yet — add one in a profile's AI actions (Musaned).")}</p>}
    </Card>
  )
}
