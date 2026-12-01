/**
 * signInGate.js — fewer Musaned sign-ins, and Google's "Try again later" respected (the owner, 2026-12-01: on this
 * PC, Test agency, Google's box said "your computer or network may be sending automated queries"; two Musaned tabs
 * were signing in at once). Nothing here goes round or hides from the robot check: it only signs in less often.
 *
 *  - One sign-in at a time a site in the office: a sign-in page waits while another one of the site is open, on
 *    this PC (a lock) or on another PC of the agency (its hold, a settings row the PCs copy, 4 minutes at most).
 *    When it gets its turn the run looks again first: the other sign-in may have signed this browser in already.
 *  - Google says "Try again later": the run stops (no retry) and the site's sign-ins wait 45 minutes in the whole
 *    office (ADAL_GOOGLE_BLOCK_MIN): the pre-start check holds the other runs of that site with one plain line.
 * Off: ADAL_SIGNIN_GATE=0 (as before: no wait, no hold).
 */
import os from 'os'

export const gateOn = (env = process.env) => env.ADAL_SIGNIN_GATE !== '0'
export const BLOCK_MIN = () => Number(process.env.ADAL_GOOGLE_BLOCK_MIN) || 45
export const HOLD_MS = 4 * 60e3
export const BLOCKED_LINE = 'Google is blocking the tick box on this network for a while — try again in about 30-60 minutes'

/** Google's own words in its box (the anchor frame or the challenge frame): a "try again later". Pure. */
export const isGoogleBlock = (text) => /try again later|automated queries|sending automated|unusual traffic/i.test(String(text || ''))

/** Reads Google's frames on the page: true when Google says "Try again later". Never throws. */
export async function googleBlockOn(page) {
  try {
    for (const f of (typeof page.frames === 'function' ? page.frames() : [])) {
      let url = ''
      try { url = f.url() } catch { continue }
      if (!/\/recaptcha\/(api2|enterprise)\/(anchor|bframe)/.test(url)) continue
      const t = await Promise.race([f.evaluate(() => (document.querySelector('.rc-anchor-error-msg, .rc-doscaptcha-header-text, .rc-doscaptcha-body-text')?.textContent || '')).catch(() => ''), new Promise(r => setTimeout(() => r(''), 2000))])
      if (isGoogleBlock(t)) return true
    }
  } catch {}
  return false
}

const memo = new Map()   // `block:${site}` → until (ms); this PC's copy when the database is slow
const keyOf = (kind, site) => `signin_${kind}:${site}`
async function readRow(db, key) {
  try { const r = await db('settings').where('key', key).first('value'); return r ? JSON.parse(r.value) : null } catch { return null }
}
async function writeRow(db, key, value) {
  try {
    const v = JSON.stringify(value)
    const n = await db('settings').where('key', key).update({ value: v })
    if (!n) await db('settings').insert({ key, value: v })
  } catch {}
}

/** Google said "Try again later": the site's sign-ins wait BLOCK_MIN minutes in the office. → until (ms). */
export async function noteGoogleBlock(db, site = 'musaned', { now = Date.now(), pc = os.hostname() } = {}) {
  const until = now + BLOCK_MIN() * 60e3
  memo.set(`block:${site}`, until)
  if (db) await writeRow(db, keyOf('block', site), { until, pc, at: now })
  return until
}

/** The site's sign-ins wait until (ms), or 0. */
export async function googleBlockedUntil(db, site = 'musaned', now = Date.now()) {
  if (!gateOn()) return 0
  const row = db ? await readRow(db, keyOf('block', site)) : null
  const until = Math.max(memo.get(`block:${site}`) || 0, Number(row?.until) || 0)
  return until > now ? until : 0
}

// ── One sign-in at a time ──────────────────────────────────────────────────────────────────────────────────────
const locks = new Map()   // site → the promise of the sign-in now open on this PC

/**
 * Runs fn (the sign-in) when it is the site's turn. opts: db, pc, wait(ms) to sleep, log, isCancelled, maxWaitMs.
 * fn(waited) — waited: true when another sign-in went first (the run looks again whether it is signed in now).
 */
export async function oneSignIn(site, fn, { db = null, pc = os.hostname(), log = () => {}, isCancelled = null, maxWaitMs = 12 * 60e3, wait = (ms) => new Promise(r => setTimeout(r, ms)) } = {}) {
  if (!gateOn()) return fn(false)
  let waited = false, renew = null
  const t0 = Date.now()
  // This PC: one after the other.
  while (locks.get(site)) {
    if (!waited) log(`another ${site} sign-in is open on this PC — this one waits for it (one sign-in at a time)`)
    waited = true
    await locks.get(site).catch(() => {})
  }
  let done
  locks.set(site, new Promise(r => { done = r }))
  try {
    // Another PC of the office: its hold (copied between the PCs) is waited out, 4 minutes at most each.
    if (db) {
      for (;;) {
        if (isCancelled?.()) break
        const h = await readRow(db, keyOf('hold', site))
        if (!h || h.pc === pc || Number(h.until) <= Date.now() || Date.now() - t0 > maxWaitMs) break
        if (!waited) log(`a ${site} sign-in is open on ${h.pc} — this one waits for it (one sign-in at a time in the office)`)
        waited = true
        await wait(5000)
      }
      await writeRow(db, keyOf('hold', site), { pc, until: Date.now() + HOLD_MS })
      // (A person's tick may take minutes: the hold is renewed while the sign-in is open.)
      renew = setInterval(() => writeRow(db, keyOf('hold', site), { pc, until: Date.now() + HOLD_MS }), 60e3); renew.unref?.()
    }
    return await fn(waited)
  } finally {
    clearInterval(renew)
    if (db) { const h = await readRow(db, keyOf('hold', site)); if (h?.pc === pc) await writeRow(db, keyOf('hold', site), { pc, until: 0 }) }
    locks.delete(site)
    done()
  }
}

/** (Tests.) */
export const _reset = () => { memo.clear(); locks.clear() }
