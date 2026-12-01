/**
 * Signed in to the agency with its own username and password — not an employee's (2026-12-01, the owner: "the 5 digit code is removed
 * for ever … it will be signed in always, and this page appears at the start only").
 *
 * The window keeps the PC's long-lived sign-in (localStorage adal_login). Nothing takes it away
 * — no internet, Supabase down, the other PC off or refusing — except Log out (logOut below).
 * Backend: routes/userLogin.js. Off: VITE_ADAL_USER_LOGIN=0 or localStorage adal_user_login=0
 * (the 5-digit page again).
 */
const KEY = 'adal_login'
const store = () => { try { return globalThis.localStorage || null } catch { return null } }
const env = (() => { try { return import.meta.env || {} } catch { return {} } })()

export function userLoginOn() {
  try { if (store()?.getItem('adal_user_login') === '0') return false } catch {}
  return env.VITE_ADAL_USER_LOGIN !== '0'
}

/** { username, name, token, at } or null. */
export function savedLogin() {
  try { const s = JSON.parse(store()?.getItem(KEY) || 'null'); return s?.username ? s : null } catch { return null }
}
export function saveLogin(user, token, epoch = 0) {
  const s = { username: user.username, name: user.name || user.username, ...(token ? { token } : {}), epoch: Number(epoch) || 0, at: Date.now() }
  try { store()?.setItem(KEY, JSON.stringify(s)) } catch {}
  return s
}

/**
 * Sign in on the PC this window is on (`post` = api.post). Right: kept, and the door key
 * (another computer) handed back. Wrong: an error with the PC's words; nothing kept.
 */
export async function signIn(post, { username, password, name }) {
  const { data } = await post('/login', { username, password, name })
  saveLogin(data.user, data.token, data.epoch)
  return { user: data.user, key: data.key || null }
}

/**
 * In again with the kept sign-in (any PC of the agency takes it): { key } when in, or
 * { away: true } — the PC not reachable, or it says no. Never forgets the sign-in.
 */
export async function resume(post, name) {
  const s = savedLogin()
  if (!s?.token) return { away: true }
  try {
    const { data } = await post('/login/token', { token: s.token, name })
    return { key: data.key || null, user: data.user }
  } catch (e) {
    // Adal Keep Admin's "Sign out every device" (the PC says so itself): the one time the window forgets it.
    if (e?.response?.status === 401 && e.response.data?.signed_out) { forget(); return { signedOut: true } }
    return { away: true, status: e?.response?.status || 0, suspended: !!e?.response?.data?.suspended }
  }
}

const forget = () => { try { store()?.removeItem(KEY) } catch {} }
/**
 * Signed out by Adal Keep Admin ("Sign out every device"): the agency's epoch (GET /login/state) is newer than the one
 * this window signed in under — or it never signed in and a sign-out was pressed. Then the sign-in is forgotten.
 */
export function signedOutBy(epoch) {
  if (!(Number(epoch) > 0)) return false
  const s = savedLogin()
  if (s && (Number(s.epoch) || 0) >= Number(epoch)) return false
  forget()
  return true
}

/** Log out — the one thing that signs a person out. */
export async function logOut(post) {
  try { await post?.('/login/logout') } catch {}
  try { store()?.removeItem(KEY) } catch {}
}
