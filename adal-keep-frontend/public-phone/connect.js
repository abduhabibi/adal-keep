// Only the words needed (the owner, 2026-12-01); off: adal-off "shortwords".
const SHORT = (() => { try { return !(localStorage.getItem('adal-off') || '').split(',').includes('shortwords') } catch (e) { return true } })()
/*
 * Adal Keep phone app — the start screen (connect.html). The app itself is
 * the same Adal Keep pages, built in (index.html), working through Supabase
 * only: the agency's online copy, and its PC live while that PC is on.
 *
 * Pairing, from anywhere: the PC's 5-digit number only. The phone makes its
 * own online account and asks to join (Supabase keep_request_join); Adal
 * (adal-admin approveJoins) lets it in within a second — nobody presses Yes.
 * No Wi-Fi is shared.
 * config.js (written when the app is built) gives the Supabase address.
 */
const KEY = 'adal-pc'
const CFG = window.ADAL_CLOUD_CONFIG || {}
const $ = (id) => document.getElementById(id)
const show = (id) => ['pair', 'wait', 'login'].forEach(s => $(s).classList.toggle('hidden', s !== id))
const saved = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } }

async function sb(path, { method = 'POST', body, token } = {}) {
  const r = await fetch(`${CFG.url}${path}`, {
    method,
    headers: { apikey: CFG.anon, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const t = await r.text()
  let j = null; try { j = t ? JSON.parse(t) : null } catch { j = t }
  if (!r.ok) throw new Error(j?.message || j?.msg || j?.error_description || `Error ${r.status}`)
  return j
}
const rand = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('')

const ON_COMPANION = location.host === '127.0.0.1:47801'
// The window of an Adal Companion PC comes in on the main PC with the same number (and its online account).
const handOver = (pc) => pc?.number ? `#adal_number=${encodeURIComponent(pc.number)}${pc.cloud?.device ? `&adal_device=${encodeURIComponent(pc.cloud.device)}` : ''}` : ''
const tellLauncher = (path, body) => fetch(path, { method: 'POST', headers: { 'X-Adal': '1', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })

const phoneName = () => {
  // An Adal Companion PC is named so on the main PC's Connected devices (and
  // its log-out stops this account there): "Companion · …".
  if (ON_COMPANION) return 'Companion · PC ' + new Date().toLocaleDateString('en-GB')
  const ua = navigator.userAgent || ''
  const model = (ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/) || [])[1]
  return (model ? model.trim() : 'Phone') + ' · ' + new Date().toLocaleDateString('en-GB')
}

async function pair(number) {
  // This phone's own online account …
  const creds = { email: `phone-${rand(5)}@agency.adalkeep.app`, password: rand(24) }
  let s = await sb('/auth/v1/signup', { body: creds })
  if (!s?.access_token) s = await sb('/auth/v1/token?grant_type=password', { body: creds })
  // … asks to join; the PC answers.
  const id = await sb('/rest/v1/rpc/keep_request_join', { body: { p_pc: number, p_name: phoneName() }, token: s.access_token })
  // Let in at once by Adal (no "Yes" on the office PC, which may be off): asked every half second.
  show('wait')
  $('waitMsg').textContent = 'Connecting…'
  for (let i = 0; i < 600; i++) {          // up to 5 minutes
    if (i) await new Promise(r => setTimeout(r, 500))
    // Not in yet: someone is using Adal Keep on the main PC — it asks them.
    if (i === 30) $('waitMsg').textContent = SHORT ? 'Press Yes on the office PC.' : 'Someone is using Adal Keep on the main PC: ask them to press Yes there.'
    const [q] = await sb(`/rest/v1/keep_join_requests?id=eq.${id}&select=status,agency_id`, { method: 'GET', token: s.access_token }).catch(() => [])
    if (q?.status === 'approved') {
      const pc = { number, cloud: { url: CFG.url, anon: CFG.anon, email: creds.email, password: creds.password, agency: q.agency_id, device: s.user?.id || null } }
      localStorage.setItem(KEY, JSON.stringify(pc))
      if (ON_COMPANION) await tellLauncher('/chosen').catch(() => {})   // the log-out (if any) is over
      return pc
    }
    if (q?.status === 'denied') throw new Error('The PC said No.')
  }
  throw new Error(SHORT ? 'Nobody pressed Yes on the office PC.' : 'Nobody pressed Yes on the main PC — ask the person using it, then try again.')
}

function open() {
  show('wait')
  $('waitMsg').textContent = 'Opening Adal Keep…'
  location.replace('/?cloud=1')
}

/** The newest app is published with Adal Keep itself (GitHub); Android asks "Update?". */
async function checkUpdate() {
  const plugin = window.Capacitor?.Plugins?.AdalDiscovery
  if (!plugin?.getVersion || !CFG.updates) return
  try {
    if (Date.now() - Number(localStorage.getItem('adal-update-asked') || 0) < 30 * 60 * 1000) return
    const mine = await plugin.getVersion()
    const v = await (await fetch(`${CFG.updates}/version.json?t=${Date.now()}`, { cache: 'no-store' })).json()
    if (!(v.versionCode > mine.versionCode)) return
    localStorage.setItem('adal-update-asked', String(Date.now()))
    show('wait')
    $('waitMsg').textContent = `Updating Adal Keep to ${v.versionName || 'the new version'}…`
    const res = await plugin.installUpdate({ url: `${CFG.updates}/AdalKeep.apk` })
    if (res?.needsPermission) {
      $('waitMsg').textContent = 'Allow "Install unknown apps" for Adal Keep, then come back — the update installs next time.'
      localStorage.removeItem('adal-update-asked')
      await new Promise(r => setTimeout(r, 6000))
    } else await new Promise(r => setTimeout(r, 1500))
  } catch {}
}

async function foundHint() {
  const plugin = window.Capacitor?.Plugins?.AdalDiscovery
  if (!plugin?.find) return ''
  const r = await plugin.find({ timeoutMs: 2000 }).catch(() => null)
  const list = (r?.servers || []).slice(0, 6).map(s => `${s.pc || s.name || 'Adal Keep'} (${String(s.url || '').replace(/^https?:\/\//, '').replace(/:\d+.*$/, '')})`)
  return list.length ? `PCs found on this Wi-Fi: ${list.join(', ')}. The number is in Adal Keep → Settings on that PC.` : ''
}

function startPair(msg = '') {
  show('pair')
  $('pairMsg').textContent = msg
  $('pairMsg').className = 'msg' + (msg ? ' bad' : '')
  const boxes = [...$('digits').querySelectorAll('input')]
  const number = () => boxes.map(b => b.value).join('')
  const ready = () => { $('go').disabled = number().length !== 5 }
  boxes.forEach((b, i) => {
    b.oninput = () => {
      b.value = b.value.replace(/\D/g, '').slice(-1)
      if (b.value && boxes[i + 1]) boxes[i + 1].focus()
      ready()
      if (number().length === 5) $('go').click()   // the 5th digit opens
    }
    b.onkeydown = (e) => { if (e.key === 'Backspace' && !b.value && boxes[i - 1]) boxes[i - 1].focus() }
  })
  if (!number()) boxes[0].focus()
  ready()
  $('go').onclick = async () => {
    if (!CFG.url) return startPair('This app was built without the online address — ask Adal for a new app.')
    $('go').disabled = true
    $('pairMsg').className = 'msg'
    $('pairMsg').textContent = 'Asking the PC…'
    try {
      // An Adal Companion PC: the main PC with this number on this network
      // opens directly (fast, no internet needed); else it pairs online.
      if (ON_COMPANION) {
        $('pairMsg').textContent = SHORT ? 'Searching…' : 'Looking for the main PC with that number…'
        const r = await (await tellLauncher('/lan-number', { number: number() })).json().catch(() => ({}))
        if (r?.url) { location.replace(r.url); return }
      }
      await pair(number()); open()
    }
    catch (e) {
      boxes.forEach(b => { b.value = '' })
      const why = /fetch|network/i.test(e.message) ? 'No internet — connect the phone to the internet and try again.' : e.message
      startPair(why)
      // The PCs this phone finds on the Wi-Fi, by name — never their numbers (2026-12-01: suggestions for a number none knows).
      if (!/fetch|network/i.test(e.message)) foundHint().then(h => { if (h) $('pairMsg').textContent = `${why} ${h}` }).catch(() => {})
    }
  }
}

// On an Adal Companion PC (AdalKeep.exe serves these pages on 127.0.0.1:47801):
// the main PC answering on the network opens directly — fast, no number. It
// makes this PC its online copy by itself too (lib/companionOnline.js).
async function mainPCDirect() {
  if (location.host !== '127.0.0.1:47801') return
  try {
    const r = await fetch('/main', { headers: { 'X-Adal': '1' }, cache: 'no-store' })
    const url = r.ok ? (await r.json())?.url : ''
    if (url) return location.replace(url.replace(/\/$/, '') + '/?adal_companion=1' + handOver(saved()))
  } catch {}
  if (!saved()?.cloud) setTimeout(mainPCDirect, 5000)
}

// Username and password (2026-12-01, the owner: "the 5 digit code is removed for ever"): the
// phone makes its own online account and signs in with the agency's user (Supabase keep_login,
// adal-admin/supabase/keep-users.sql); it learns its agency and the agency's PCs from that.
// Signed in for good: only Log out (Settings) forgets it. Off: localStorage adal_user_login=0.
const USER_LOGIN = (() => { try { return localStorage.getItem('adal_user_login') !== '0' && CFG.userLogin !== false } catch { return true } })()
async function signIn(username, password) {
  const creds = { email: `phone-${rand(5)}@agency.adalkeep.app`, password: rand(24) }
  let s = await sb('/auth/v1/signup', { body: creds })
  if (!s?.access_token) s = await sb('/auth/v1/token?grant_type=password', { body: creds })
  const r = await sb('/rest/v1/rpc/keep_login', { body: { p_username: username, p_password: password, p_name: phoneName() }, token: s.access_token })
  const pc = { login: { username: r.username, name: r.name || r.username, at: Date.now() }, pcs: r.pcs || [],
    cloud: { url: CFG.url, anon: CFG.anon, email: creds.email, password: creds.password, agency: r.agency, device: s.user?.id || null } }
  localStorage.setItem(KEY, JSON.stringify(pc))
  if (ON_COMPANION) await tellLauncher('/chosen').catch(() => {})
  return pc
}
function startLogin(msg = '') {
  show('login')
  $('loginMsg').textContent = msg
  $('loginMsg').className = 'msg' + (msg ? ' bad' : '')
  $('lUser').focus()
  $('loginForm').onsubmit = async (e) => {
    e.preventDefault()
    const u = $('lUser').value.trim(), p = $('lPass').value
    if (!u || !p) return
    if (!CFG.url) return startLogin('This app was built without the online address — ask Adal for a new app.')
    $('lGo').disabled = true
    $('loginMsg').className = 'msg'; $('loginMsg').textContent = 'Signing in…'
    try {
      // An Adal Companion PC: the agency's PC on this network opens directly (fast, no internet) —
      // AdalKeep.exe asks them (adal-launcher userjoin.go); with internet, the agency's PC list too.
      if (ON_COMPANION) {
        const lan = async (pcs) => (await tellLauncher('/lan-login', { username: u, password: p, pcs }).then(r => r.json()).catch(() => ({})))?.url
        let url = await lan([])
        let why = null
        if (!url) { const pc = await signIn(u, p).catch(e => { why = e; return null }); url = await lan(pc?.pcs || []); if (!url && pc) return open() }
        if (url) return location.replace(url)
        throw why || new Error('Wrong username or password, or no office PC answers.')
      }
      await signIn(u, p); open()
    }
    catch (er) {
      $('lPass').value = ''; $('lGo').disabled = false
      startLogin(/fetch|network/i.test(er.message) ? 'No internet — connect to the internet and try again.' : er.message)
    }
  }
}

;(async () => {
  mainPCDirect()
  const pc = saved()
  // Paired: straight in (the app looks for updates itself).
  if (pc?.cloud && !new URLSearchParams(location.search).has('pair')) return open()
  await checkUpdate()
  if (USER_LOGIN) startLogin(); else startPair()
})()
