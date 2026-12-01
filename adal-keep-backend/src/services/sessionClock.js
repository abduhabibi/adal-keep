/**
 * sessionClock.js — how long a site keeps its sign-in without a sign of life, read off the signed-in tab itself
 * (2026-12-01, the owner: "Musaned, LMIS, Tasheer and Enjaz never sign out" — each site's real idle timeout measured,
 * not guessed). Its sign-in tokens (JWTs in the page's storage: their own iat/exp) and its cookies' expiry (the
 * browser's own list). Said once in 6 hours a site; under 6 minutes is a warning (the keep-alive comes every 4).
 * Reads only: nothing is typed, nothing sent. Off: ADAL_SESSION_CLOCK=0.
 */
export const clockOn = (env = process.env) => env.ADAL_SESSION_CLOCK !== '0'

// In the page: every JWT in its storage → { iat, exp } (seconds).
const TOKENS_IN_PAGE = () => {
  const out = [], seen = new Set()
  const look = (v) => {
    for (const m of String(v || '').matchAll(/eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]*/g)) {
      if (seen.has(m[1])) continue
      seen.add(m[1])
      try { const p = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))); if (p.exp) out.push({ iat: p.iat || 0, exp: p.exp, typ: p.typ || '' }) } catch {}
    }
  }
  for (const s of [localStorage, sessionStorage]) for (let i = 0; i < s.length; i++) look(s.getItem(s.key(i)))
  return out
}

/** The minutes a sign-in lasts (the longest token: a refresh token is the idle limit), and its cookies. Pure. */
export function clockOf(tokens = [], cookies = [], nowS = Date.now() / 1000) {
  const life = tokens.filter(t => t.iat && t.exp > t.iat).map(t => ({ min: Math.round((t.exp - t.iat) / 60), left: Math.round((t.exp - nowS) / 60), typ: t.typ }))
  const longest = life.sort((a, b) => b.min - a.min)[0] || null
  const kept = cookies.filter(c => c.expires > 0).map(c => Math.round((c.expires - nowS) / 60)).filter(m => m > 0)
  return { token: longest, sessionCookies: cookies.filter(c => !(c.expires > 0)).length, cookieMin: kept.length ? Math.min(...kept) : null }
}

const said = new Map()
/** Reads it off the tab and says it (once in 6 hours a site). → the clock or null. */
export async function measureIdle(page, siteName, { log = (m) => console.log(m), now = Date.now() } = {}) {
  if (!clockOn() || now - (said.get(siteName) || 0) < 6 * 3600e3) return null
  try {
    const tokens = await Promise.race([page.evaluate(TOKENS_IN_PAGE), new Promise(r => setTimeout(() => r([]), 4000))]) || []
    let cookies = []
    try { const c = await page.target().createCDPSession(); cookies = (await c.send('Network.getCookies', { urls: [page.url()] })).cookies || []; await c.detach().catch(() => {}) } catch {}
    const k = clockOf(tokens, cookies, now / 1000)
    said.set(siteName, now)
    const parts = []
    if (k.token) parts.push(`its sign-in token lasts ${k.token.min} min (${k.token.left} min left now)`)
    if (k.sessionCookies) parts.push(`${k.sessionCookies} cookie(s) live while the browser is open`)
    if (k.cookieMin !== null) parts.push(`the soonest cookie ends in ${k.cookieMin} min`)
    const short = k.token && k.token.min < 6
    log(`[sessions] ${siteName}: ${parts.join(', ') || 'no token or cookie time to read'} — kept alive every 4 min${short ? ' — SHORTER THAN THE KEEP-ALIVE: it may sign out' : ''}`)
    return k
  } catch { return null }
}
