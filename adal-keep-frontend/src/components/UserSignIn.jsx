import { useState } from 'react'
import api, { joinInfo, rememberJoin } from '../services/api'
import { signIn, makeFirst } from '../lib/userLogin'

/**
 * The sign-in page (2026-12-01, the owner): Username and Password, nothing else. At the first
 * start only — the sign-in is kept on this computer until Log out (lib/userLogin.js).
 * `first`: a window that is in already (from before the update): asked once — the person's Adal
 * Keep username and password, or a new username with a password of their choice (nobody locked out).
 */
export default function UserSignIn({ first = false, onIn }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const go = async (e) => {
    e.preventDefault()
    if (!username.trim() || !password) return
    setBusy(true); setError('')
    let name = ''
    try { name = localStorage.getItem('adal_pc_name') || '' } catch {}
    try {
      if (first) await makeFirst(api.post, { username: username.trim(), password })
      else {
        const r = await signIn(api.post, { username: username.trim(), password, name: name || 'Office PC' })
        if (r.key) rememberJoin(joinInfo(), r.key)
      }
      onIn?.()
    } catch (er) {
      setPassword('')
      setError(!er.response ? 'The PC is not answering — try again in a moment.' : er.response.data?.error || er.message)
      setBusy(false)
    }
  }

  const field = 'w-full rounded-xl border-2 border-slate-300 bg-transparent px-3 py-3 text-base text-slate-900 outline-none focus:border-teal-600 dark:border-slate-600 dark:text-white'
  return (
    <div className="fixed inset-0 z-[9998] flex items-center justify-center overflow-auto bg-slate-50 p-4 dark:bg-slate-900" data-user-signin="">
      <form onSubmit={go} className="w-full max-w-sm rounded-2xl bg-white p-6 text-center shadow-xl dark:bg-slate-800" autoComplete="on">
        <img src="/adal-logo.png" alt="Adal" className="mx-auto h-16 w-16 rounded-2xl object-cover shadow" draggable={false} />
        <h1 className="mt-3 text-xl font-bold text-slate-900 dark:text-white">Adal Keep</h1>
        {first && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Once: your username and password — or choose new ones.</p>}
        <div className="mt-5 space-y-3 text-left">
          <input className={field} value={username} onChange={e => setUsername(e.target.value)} placeholder="Username" aria-label="Username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus />
          <input className={field} value={password} onChange={e => setPassword(e.target.value)} placeholder="Password" aria-label="Password" name="password" type="password" autoComplete="current-password" />
        </div>
        <button type="submit" disabled={busy || !username.trim() || !password} className="mt-5 w-full rounded-xl bg-teal-600 py-3 font-semibold text-white hover:bg-teal-700 disabled:opacity-60">
          {busy ? '…' : 'Sign in'}
        </button>
        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      </form>
    </div>
  )
}
