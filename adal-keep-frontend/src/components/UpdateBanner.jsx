/**
 * The "new version" banner on every page. The server looks for a new version
 * every 30 minutes (routes/systemUpdate.js); one update installs the newest
 * version however many changes were published, so the banner lists all of
 * them and shows how to update.
 */
import { useEffect, useRef, useState } from 'react'
import api from '../services/api'
import { onPhone } from '../lib/phoneMode'
import { byItself } from '../lib/windowNote'
import { quietMoveOn, whenFree } from '../lib/quietMove'

const LATER_KEY = 'adal-update-later'
const later = () => { try { return JSON.parse(localStorage.getItem(LATER_KEY) || 'null') } catch { return null } }

export default function UpdateBanner() {
  const [n, setN] = useState(null)
  const [open, setOpen] = useState(false)
  const [phase, setPhase] = useState('') // '' | 'installing' | 'restarting' | 'error'
  const [msg, setMsg] = useState('')
  const [hiddenFor, setHiddenFor] = useState(later())

  // The version the server ran when this page opened: when it changes, the
  // server updated itself. The page goes on as it is, with a note: the new
  // version opens on a person's click, never by itself.
  const [firstVersion, setFirstVersion] = useState('')
  const [updated, setUpdated] = useState(false)
  const lastTouch = useRef(Date.now())
  const load = () => api.get('/system/update/notice').then(r => {
    setN(r.data)
    const v = r.data?.version || ''
    if (!v) return
    setFirstVersion(f => {
      if (!f) return v
      if (f !== v) setUpdated(true)
      return f
    })
  }).catch(() => {})
  useEffect(() => {
    load()
    const t = setInterval(load, 60 * 1000)
    const touch = () => { lastTouch.current = Date.now() }
    for (const e of ['keydown', 'mousedown', 'touchstart']) window.addEventListener(e, touch, { passive: true })
    return () => { clearInterval(t); for (const e of ['keydown', 'mousedown', 'touchstart']) window.removeEventListener(e, touch) }
  }, [])
  // The new version opens by itself, once, when nobody is typing — never a question, never again and again
  // (2026-12-02, the owner: "adal keep tells me to reload itself again and again"; lib/quietMove.js).
  useEffect(() => { if (updated && quietMoveOn()) whenFree('new-version', () => location.reload()) }, [updated])
  useEffect(() => {
    if (!updated || !byItself() || quietMoveOn()) return
    const t = setInterval(() => { if (Date.now() - lastTouch.current > 2 * 60 * 1000) location.reload() }, 10000)
    return () => clearInterval(t)
  }, [updated])

  if (updated && !quietMoveOn()) {
    return (
      <div translate="no" className="bg-emerald-50 dark:bg-emerald-900/30 border-b border-emerald-200 dark:border-emerald-800 px-4 py-2 text-sm text-emerald-900 dark:text-emerald-100 flex flex-wrap items-center gap-3">
        <span>✅ <b>Adal Keep was updated.</b> Go on with your work — the new version opens when you click:</span>
        <button type="button" onClick={() => location.reload()} className="rounded-md bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-700">Open the new version</button>
      </div>
    )
  }

  if (!n) return null
  const busy = phase === 'installing' || phase === 'restarting' || n.applying
  const selfUpdating = n.autoUpdate && !n.autoError
  // A Companion runs a newer version: this PC takes it from there in a minute, when no run works (peerUpdate.js).
  if (n.peer && !busy && phase !== 'error') {
    return (
      <div translate="no" className="bg-teal-50 dark:bg-teal-900/30 border-b border-teal-200 dark:border-teal-800 px-4 py-2 text-sm text-teal-900 dark:text-teal-100">
        🆕 <b>{n.peer.from}</b> runs a newer Adal Keep ({n.peer.short}). This PC takes it in a minute, when no run works, and restarts by itself.
      </div>
    )
  }
  if (!n.hasUpdate && !busy && phase !== 'error') return null
  // "Later": hidden for 4 hours for this version; a newer one shows again.
  if (!busy && phase !== 'error' && hiddenFor && hiddenFor.sha === n.latest?.sha && Date.now() < hiddenFor.until) return null

  const update = async () => {
    if (n.moving) { setPhase('error'); setMsg('A move from another system is running (Settings → Transitions). The update installs by itself as soon as it ends.'); return }
    if (n.running > 0 && !confirm(`${n.running} automation run(s) are working now. Updating restarts Adal Keep and stops them (they can be started again). Update now?`)) return
    setPhase('installing'); setMsg('')
    try {
      const r = await api.post('/system/update/apply', {}, { timeout: 15 * 60 * 1000 })
      setMsg(r.data?.message || '')
      setPhase('restarting')
      // The server restarts: once it answers again, the note with the button.
      const t0 = Date.now()
      const wait = setInterval(async () => {
        try { await api.get('/health', { timeout: 3000 }); if (Date.now() - t0 > 6000) { clearInterval(wait); if (byItself()) location.reload(); else setUpdated(true) } } catch {}
        if (Date.now() - t0 > 5 * 60 * 1000) clearInterval(wait)
      }, 3000)
    } catch (e) {
      if (e?.response?.status === 409 && e.response.data?.moving) { setPhase('error'); setMsg(e.response.data.error); return }
      if (e?.response?.status === 409) { setPhase('restarting'); setMsg(e.response.data.error); return }
      setPhase('error'); setMsg(e?.response?.data?.error || e.message)
    }
  }

  return (
    <div translate="no" className="bg-teal-50 dark:bg-teal-900/30 border-b border-teal-200 dark:border-teal-800 px-4 py-2 text-sm text-teal-900 dark:text-teal-100">
      <div className="flex flex-wrap items-center gap-3">
        {busy ? (
          <span>⏳ {phase === 'restarting' ? 'Update installed — Adal Keep restarts. Wait about a minute.' : n.auto ? 'Adal Keep is updating itself… (1–3 minutes).' : 'Installing the update… (1–3 minutes, do not close Adal Keep)'}</span>
        ) : phase === 'error' ? (
          <span className="text-red-700 dark:text-red-300">The update did not install: {msg}</span>
        ) : selfUpdating ? (
          <span>🆕 <b>A new version is ready</b> — {n.count > 1 ? `${n.count} changes` : 'one change'}. It installs by itself {n.running ? `when the ${n.running} working run(s) finish` : 'within a minute'}.</span>
        ) : (
          <span>🆕 <b>A new version of Adal Keep is ready</b> — {n.count > 1 ? `${n.count} changes` : 'one change'}, installed together in one update.{n.autoError ? ` (It could not install by itself: ${n.autoError}.)` : ''}</span>
        )}
        {!busy && (
          <>
            <button type="button" onClick={() => setOpen(o => !o)} className="underline">{open ? 'Hide' : 'What is new · how to update'}</button>
            {/* A phone cannot update the office PC: it says so instead of a button that can only fail. */}
            {onPhone()
              ? <span className="text-xs opacity-80">The office PC installs it (by itself, or its Update now).</span>
              : <button type="button" onClick={update} className="rounded-md bg-teal-600 px-3 py-1 font-semibold text-white hover:bg-teal-700">Update now</button>}
            {phase !== 'error' && (
              <button type="button" className="text-xs opacity-70 hover:opacity-100" onClick={() => {
                const v = { sha: n.latest?.sha, until: Date.now() + 4 * 3600 * 1000 }
                try { localStorage.setItem(LATER_KEY, JSON.stringify(v)) } catch {}
                setHiddenFor(v)
              }}>Later</button>
            )}
          </>
        )}
      </div>
      {open && !busy && (
        <div className="mt-2 grid gap-3 md:grid-cols-2">
          <div>
            <p className="font-semibold mb-1">How to update</p>
            <ol className="list-decimal pl-5 space-y-0.5">
              <li>Finish what you are typing. Wait until no automation run is working{n.running ? ` (now: ${n.running} working)` : ''}.</li>
              <li>Press <b>Update now</b> — once is enough, even when many changes are listed.</li>
              <li>Wait 1–3 minutes. Adal Keep restarts, then press <b>Open the new version</b>. Profiles, documents and settings stay.</li>
              <li>Employee PCs need nothing: they open the office's Adal Keep, which is now new.</li>
              <li>No internet now? Run “2 - Install Adal Keep (first PC of the office).exe” from the newest USB instead.</li>
            </ol>
          </div>
          <div>
            <p className="font-semibold mb-1">What is new</p>
            <ul className="space-y-0.5 max-h-48 overflow-y-auto pr-2">
              {(n.changes || []).map(c => (
                <li key={c.short} className="text-xs"><span className="text-slate-500">{c.date ? new Date(c.date).toLocaleDateString() : ''}</span> {c.message}</li>
              ))}
            </ul>
            {n.note && <p className="text-xs mt-1 opacity-80">{n.note}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
