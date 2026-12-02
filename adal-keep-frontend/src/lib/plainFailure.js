/**
 * A failed run's reason in plain words, with the next step (review 2026-12-02: a run that failed said only what the
 * browser said — "Target closed", "Navigation timeout of 60000 ms exceeded" — and nothing about what to do). Only the
 * words shown change; the run, its log and its reason are kept as they are. Off on a PC: adal-off "plain-failures".
 */
import { off } from './offSwitch.js'

const RULES = [
  [/went away|PC went away/i, null],   // (already plain)
  [/Target closed|detached Frame|Session closed|Execution context was destroyed|tab or its browser is gone/i, 'its tab was closed while it worked', 'look on the site whether it was saved, then press Start again'],
  [/main frame too early/i, 'its tab was not ready yet', 'press Start again'],
  [/Navigation timeout|timeout of \d+ ?ms|net::ERR_|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|can't be reached/i, 'the site did not answer in time', 'check the internet on this PC, then press Start again'],
  [/Try again later|unusual traffic|reCAPTCHA/i, "Google's check on the site stopped it", 'wait about 45 minutes, then press Start again'],
  [/limit|10 minutes/i, 'it worked longer than its 10 minutes', 'look on the site how far it got, then press Start again'],
  [/password|sign.?in|login|unauthori[sz]ed|401/i, 'the sign-in did not work', 'check the account in Settings → Portals, then press Start again'],
  [/No element found|waiting for selector|failed to find/i, 'the site page looked different than expected', 'open the site once to see what it shows, then press Start again'],
]

/** → the line to show ("failed: <what> — <next>"), or the reason as it is. */
export function plainFailure(reason) {
  const r = String(reason || '')
  if (!r || off('plain-failures')) return r
  for (const [re, what, next] of RULES) if (re.test(r)) return what ? `${what} — ${next}` : r
  return r
}
