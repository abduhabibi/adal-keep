import { Say } from '../lib/shortWords'
import { useEffect, useState } from 'react'
import api, { joinInfo, rememberJoin, forgetJoin } from '../services/api'
import { byItself } from '../lib/windowNote'
import { userLoginOn, savedLogin, resume } from '../lib/userLogin'

/**
 * Opened from another computer (an Adal Companion PC, a branch PC, a laptop):
 * it types the main PC's number (5 digits, in the main PC's Settings — the one
 * phones are added with) and is in at once. Nobody at the main PC approves
 * anything. Typed once — the key stays in this browser.
 *
 * Over the page, never instead of it (asked on 2026-11-25: the window went white
 * and reloaded): a Companion that joined before comes back in behind a small line,
 * what was typed stays; only when the number must be typed does it cover the page.
 */
let lastIn = 0   // came in, and the PC says no again: not asked over and over
// Never signed out by itself (2026-12-01, the owner: "no PC ever signs a person out unless they press Log out"): a window
// that came in before keeps its number and its person, whatever the other PC answers (off, moved, another PC keeps the data
// now); it says so in a small line, tries again every 20 s, and an Adal Companion's window works on its own copy meanwhile.
// Only a window that never came in, or one taken off the list on purpose, is asked for the number.
// Off: localStorage adal_keep_signed_in=0 or VITE_ADAL_KEEP_SIGNED_IN=0 (as before: a refused number is typed again).
const keepSignedIn = () => { try { if (localStorage.getItem('adal_keep_signed_in') === '0') return false } catch {} return import.meta.env.VITE_ADAL_KEEP_SIGNED_IN !== '0' }
const ownCopy = () => { if (location.host !== '127.0.0.1:47801') { import('../lib/companionOnline').then(m => { if (m.inCompanion()) location.replace(m.ownCopyAt(location.pathname)) }).catch(() => {}) } }
export default function PcAccessGate({ onIn, onOut, onAsk }) {
  const inNow = () => { lastIn = Date.now(); if (byItself() || !onIn) location.reload(); else onIn() }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [number, setNumber] = useState('')
  // Coming back by itself (a Companion that joined before): no form, just a moment.
  const [quiet, setQuiet] = useState(() => !!joinInfo().number || (!!onAsk && userLoginOn()))
  const [away, setAway] = useState(false)
  const [found, setFound] = useState(null)   // { pcs: [{ pc, name, host }], here }   // came in before, the other PC does not let it in now

  const send = async (n, { auto = false } = {}) => {
    setBusy(true); setError('')
    let name = ''
    try { name = localStorage.getItem('adal_pc_name') || '' } catch {}
    const j = joinInfo()
    try {
      const { data } = await api.post('/pc-access/number', { number: n, name: name || 'Office PC', device: j.device || undefined, cid: j.cid || undefined })
      rememberJoin({ ...j, number: n }, data?.key)
      if (location.hash) history.replaceState(history.state, '', location.pathname + location.search)
      inNow()
    } catch (er) {
      if (er.response?.data?.suspended) { window.dispatchEvent(new Event('adal-suspended')); return }
      // The main PC not answering for a moment (restarting, an update): tried again, nothing typed.
      if (auto && (!er.response || er.response.status >= 500)) { setTimeout(() => send(n, { auto: true }), 5000); return }
      // Came in before: never typed again by itself — the person stays, the number stays, tried again in 20 s.
      if (auto && keepSignedIn()) {
        setAway(true)
        if (er.response?.status === 403 || er.response?.status === 409) ownCopy()
        setTimeout(() => send(n, { auto: true }), 20000)
        return
      }
      // A number that is not this main PC's any more: typed again.
      if (er.response?.status === 403) forgetJoin()
      setQuiet(false); setNumber(n); setError(er.response?.data?.error || er.message); setBusy(false)
      // A number none here knows: the PCs found on this network, by name — never a number (2026-12-01).
      if (er.response?.status === 403) api.get('/pc-access/nearby').then(r => setFound(r.data)).catch(() => {})
    }
  }
  // Signed in with a username (lib/userLogin.js): in again with the kept sign-in, never a number;
  // the PC off or saying no: the small line, tried again in 20 s — the sign-in is never forgotten.
  const again = async () => {
    let name = ''
    try { name = localStorage.getItem('adal_pc_name') || '' } catch {}
    const r = await resume(api.post, name || 'Office PC')
    if (r.key || r.user) { if (r.key) rememberJoin(joinInfo(), r.key); return inNow() }
    if (r.suspended) return window.dispatchEvent(new Event('adal-suspended'))
    if (r.signedOut) return onAsk?.()   // Admin signed every device out: the agency's sign-in page
    setAway(true)
    if (r.status === 403 || r.status === 409 || r.status === 401) ownCopy()
    setTimeout(again, 20000)
  }
  useEffect(() => {
    if (onAsk && userLoginOn()) {
      if (!savedLogin()) { onAsk(); return }
      const t = setTimeout(again, Date.now() - lastIn < 30000 ? 10000 : 0)
      return () => clearTimeout(t)
    }
    const look = () => api.get('/pc-access/status').then(r => {
      if (r.data.state === 'approved') return inNow()
      if (r.data.state === 'suspended') return window.dispatchEvent(new Event('adal-suspended'))
      // Taken off the main PC's list there: typed again, never by itself.
      const n = r.data.state === 'removed' ? '' : (joinInfo().number || '').replace(/\D/g, '')
      if (n.length >= 5) send(n, { auto: true })
      else setQuiet(false)
    }).catch(() => {
      const n = (joinInfo().number || '').replace(/\D/g, '')
      if (n.length >= 5) send(n, { auto: true }); else setQuiet(false)
    })
    const t = setTimeout(look, Date.now() - lastIn < 30000 ? 10000 : 0)
    return () => clearTimeout(t)
  }, [])
  useEffect(() => { if (!quiet) onOut?.() }, [quiet])   // eslint-disable-line react-hooks/exhaustive-deps

  if (quiet) return (
    <div role="status" data-reconnecting="" className="fixed left-1/2 top-2 z-[9997] -translate-x-1/2 rounded-full bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white shadow-lg">{away ? 'Office PC not reachable — working on this PC' : 'Connecting to the other office PC again…'}</div>
  )
  const signIn = (e) => { e.preventDefault(); send(number) }
  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-slate-50 dark:bg-slate-900 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-800 p-6 shadow-xl text-center space-y-4 animate-fade-up">
        <div className="text-5xl">🔐</div>
        <form onSubmit={signIn} className="space-y-3">
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">PC number</h1>
          <Say className="text-sm text-slate-500 dark:text-slate-400" info>The other PC's number (5 digits, in its Settings → Office PC, e.g. 47040).</Say>
          <input value={number} onChange={e => setNumber(e.target.value.replace(/\D/g, '').slice(0, 6))} autoFocus required
            inputMode="numeric" placeholder="••••••"
            className="w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-3 text-center font-mono text-2xl tracking-[0.4em]" />
          {error && <p className="text-sm text-red-600">{error}</p>}
          {error && found && (
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {found.pcs?.length ? <>PCs found on this network: {found.pcs.map(p => `${p.pc || p.name} (${p.host})`).join(', ')}. The number is in Adal Keep → Settings on that PC.</> : 'No other Adal Keep PC answers on this network.'}
              {found.here ? <> This one is {found.here}.</> : null}
            </p>
          )}
          <button disabled={busy || number.length < 5} className="w-full rounded-xl bg-teal-600 hover:bg-teal-700 py-3 font-bold text-white disabled:opacity-50">
            {busy ? 'Opening…' : 'Open Adal Keep'}
          </button>
        </form>
      </div>
    </div>
  )
}

/** On the main PC: "Computer X wants to open Adal Keep" — Yes / No. */
export function PcAccessRequests() {
  const [list, setList] = useState([])
  const [busy, setBusy] = useState(null)
  const off = import.meta.env.VITE_PHONE === '1' || import.meta.env.VITE_ADMIN === '1' || import.meta.env.VITE_DEMO === '1'
  useEffect(() => {
    if (off) return
    let alive = true
    const load = () => api.get('/pc-access/pending').then(r => alive && setList(r.data || [])).catch(() => {})
    load()
    const t = setInterval(load, 4000)
    return () => { alive = false; clearInterval(t) }
  }, [])
  if (off || !list.length) return null
  const r = list[0]
  const answer = async (yes) => {
    setBusy(yes ? 'yes' : 'no')
    try { await api.post('/pc-access/answer', { id: r.id, yes }); setList(l => l.filter(x => x.id !== r.id)) }
    catch (e) { alert(e.response?.data?.error || e.message) }
    setBusy(null)
  }
  return (
    <div className="fixed inset-0 z-[120] bg-black/50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 p-5 shadow-2xl text-center space-y-3 animate-fade-up">
        <div className="text-5xl">💻</div>
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">{r.name} wants to open Adal Keep</h2>
        <p className="text-sm text-slate-500">
          A computer at <b>{r.ip}</b> asks to open this PC's Adal Keep: every profile, passport and portal password. Say Yes only if it is one of yours.
        </p>
        <p className="text-xs text-slate-400">{new Date(r.at).toLocaleTimeString()}{list.length > 1 ? ` · ${list.length - 1} more waiting` : ''}</p>
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button type="button" disabled={!!busy} onClick={() => answer(false)}
            className="rounded-xl border border-slate-300 dark:border-slate-600 py-3 font-semibold text-slate-700 dark:text-slate-200 disabled:opacity-50">{busy === 'no' ? '…' : 'No'}</button>
          <button type="button" disabled={!!busy} onClick={() => answer(true)}
            className="rounded-xl bg-teal-600 hover:bg-teal-700 py-3 font-bold text-white disabled:opacity-50">{busy === 'yes' ? '…' : 'Yes, it is ours'}</button>
        </div>
      </div>
    </div>
  )
}

/** A device suspended by the main PC: nothing of the agency opens here until it is allowed again. */
export function SuspendedScreen() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-900 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-800 p-6 shadow-xl text-center space-y-3" data-suspended="">
        <div className="text-5xl">⛔</div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Suspended by the other office PC</h1>
        <Say className="text-sm text-slate-500 dark:text-slate-400" info>This device can no longer open the agency's Adal Keep: the other office PC suspended it. Ask at the other office PC: Settings → Agency → Connected devices → Allow again.</Say>
        <button type="button" onClick={() => location.reload()} className="w-full rounded-xl bg-teal-600 hover:bg-teal-700 py-3 font-bold text-white">Try again</button>
      </div>
    </div>
  )
}

/**
 * Settings → Agency, on the main PC: every connected device — the Adal
 * Companions (let in with this PC's number; their online account goes with
 * them) and the phones — each with Suspend / Allow again. A suspended one is
 * cut off at once: no calls to this PC, no online copy.
 */
export function ConnectedDevices() {
  const [data, setData] = useState(null)
  const [busy, setBusy] = useState('')
  const load = () => api.get('/pc-access/devices').then(r => setData(r.data)).catch(() => setData(false))
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t) }, [])
  if (data === false || !data) return null   // only the main PC itself manages its devices
  const toggle = async (d) => {
    const on = !d.suspended
    if (on && !window.confirm(`Suspend "${d.name}"? It is cut off at once: it cannot open this PC's Adal Keep or the online copy until you allow it again.`)) return
    setBusy(d.pc || d.device)
    try { await api.post('/pc-access/devices/suspend', { pc: d.pc || undefined, device: d.device || undefined, suspended: on }) }
    catch (e) { window.alert(e.response?.data?.error || e.message) }
    setBusy(''); load()
  }
  const list = data.devices || []
  return (
    <section className="panel p-4 space-y-2" data-connected-devices="">
      <h3 className="font-bold">Connected devices</h3>
      {data.cloud_error && <p className="text-xs text-amber-700">Phones: {data.cloud_error}</p>}
      {!list.length ? <p className="text-sm text-slate-400">None yet.</p>
        : <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {list.map(d => (
              <li key={d.pc || d.device} className="flex items-center gap-2 py-2 text-sm">
                <span>{d.kind === 'phone' ? '📱' : '💻'}</span>
                <span className="min-w-0 flex-1">
                  <span className={`block truncate font-semibold ${d.suspended ? 'line-through text-slate-400' : ''}`}>{d.name}</span>
                  <span className="text-xs text-slate-500">{d.kind === 'phone' ? 'Phone' : 'Office PC'}{d.ip ? ` · ${d.ip}` : ''}{d.last_seen ? ` · last seen ${new Date(d.last_seen).toLocaleString()}` : ''}{d.suspended ? ' · suspended' : ''}</span>
                </span>
                <button type="button" disabled={busy === (d.pc || d.device)} onClick={() => toggle(d)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:opacity-50 ${d.suspended ? 'border-teal-300 text-teal-700 dark:text-teal-300' : 'border-red-200 text-red-700 dark:border-red-800 dark:text-red-300'}`}>
                  {d.suspended ? 'Allow again' : 'Suspend'}</button>
              </li>
            ))}
          </ul>}
    </section>
  )
}
