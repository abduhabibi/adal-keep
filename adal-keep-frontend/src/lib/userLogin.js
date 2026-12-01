/**
 * Signed in with a username and password (2026-12-01, the owner: "the 5 digit code is removed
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
export function saveLogin(user, token) {
  const s = { username: user.username, name: user.name || user.username, ...(token ? { token } : {}), at: Date.now() }
  try { store()?.setItem(KEY, JSON.stringify(s)) } catch {}
  return s
}

/**
 * Sign in on the PC this window is on (`post` = api.post). Right: kept, and the door key
 * (another computer) handed back. Wrong: an error with the PC's words; nothing kept.
 */
export async function signIn(post, { username, password, name }) {
  const { data } = await post('/login', { username, password, name })
  saveLogin(data.user, data.token)
  return { user: data.user, key: data.key || null }
}

/** The agency's first sign-in (an agency that has none, asked once after the update). */
export async function makeFirst(post, { username, password }) {
  const { data } = await post('/login/first', { username, password })
  saveLogin(data.user, data.token)
  return { user: data.user }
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
    return { away: true, status: e?.response?.status || 0, suspended: !!e?.response?.data?.suspended }
  }
}

/** Log out — the one thing that signs a person out. */
export async function logOut(post) {
  try { await post?.('/login/logout') } catch {}
  try { store()?.removeItem(KEY) } catch {}
}
