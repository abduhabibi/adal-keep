import api from '../services/api'
import { userLoginOn, savedLogin, logOut } from '../lib/userLogin'

/**
 * Log out (Settings) — the only thing that signs a person out (2026-12-01): the sign-in kept on
 * this computer goes, and the page asks for the username and password again.
 */
export default function LogOutCard() {
  const s = savedLogin()
  if (!userLoginOn() || !s) return null
  const out = async () => {
    if (!window.confirm(`Log out ${s.name || s.username}?\n\nThis computer asks for the username and password again.`)) return
    await logOut(api.post)
    location.replace('/')
  }
  return (
    <section className="panel flex items-center justify-between gap-3 p-4" data-log-out="">
      <span className="text-sm text-slate-600 dark:text-slate-300">Signed in as <b>{s.username}</b></span>
      <button type="button" onClick={out} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold text-slate-700 hover:border-rose-400 hover:text-rose-600 dark:border-slate-600 dark:text-slate-200">Log out</button>
    </section>
  )
}
