/**
 * robotResults.js — how the robots are doing (the owner, 2026-12-03): for each site and day, how many runs ended done
 * or failed, the success rate, the average time of a done run, and the top reasons runs failed, in plain words.
 * Read from the queue only (automation_queue: status, started_at, finished_at, pause_reason) — nothing written.
 * Off: ADAL_ROBOT_RESULTS=0.
 */
export const resultsOn = (env = process.env) => env.ADAL_ROBOT_RESULTS !== '0'

export const SITE_OF = [[/^musaned/, 'Musaned'], [/^wafid/, 'Wafid'], [/^(lmis|police)/, 'LMIS'], [/^tasheer/, 'Tasheer'], [/^mofa/, 'Enjaz (visa)'], [/^insurance/, 'Insurance']]
export const siteOf = (wf) => SITE_OF.find(([re]) => re.test(String(wf || '')))?.[1] || null

// The reason a run failed, in plain words (the same groups the run card shows — frontend lib/plainFailure.js).
const REASONS = [
  [/went away/i, 'the PC went away while it worked'],
  [/Target closed|detached Frame|Session closed|Execution context was destroyed|tab or its browser is gone/i, 'its tab was closed while it worked'],
  [/main frame too early/i, 'its tab was not ready yet'],
  [/Navigation timeout|timeout of \d+ ?ms|net::ERR_|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|can't be reached/i, 'the site did not answer in time'],
  [/Try again later|unusual traffic|reCAPTCHA/i, "Google's check stopped it"],
  [/limit|10 minutes/i, 'it worked longer than 10 minutes'],
  [/password|sign.?in|login|unauthori[sz]ed|401/i, 'the sign-in did not work'],
  [/No element found|waiting for selector|failed to find/i, 'the site page looked different than expected'],
  [/profile|passport|missing|fill/i, "something on her profile was missing"],
]
export const plainReason = (r) => REASONS.find(([re]) => re.test(String(r || '')))?.[1] || (String(r || '').trim() ? 'other' : 'no reason given')

/** → { days, sites: [{ site, done, failed, rate, avg_s, days: [{ day, done, failed, rate }], reasons: [{ reason, n }] }] } */
export async function robotResults(db, { days = 14, now = Date.now() } = {}) {
  const since = new Date(now - days * 86400e3).toISOString()
  const rows = await db('automation_queue').whereIn('status', ['done', 'failed']).where(q => q.where('finished_at', '>=', since).orWhere(q2 => q2.whereNull('finished_at').where('updated_at', '>=', since)))
    .whereNot('workflow_id', 'robot_selftest').select('workflow_id', 'status', 'started_at', 'finished_at', 'updated_at', 'pause_reason').catch(() => [])
  const by = new Map()
  for (const r of rows) {
    const site = siteOf(r.workflow_id)
    if (!site) continue
    const s = by.get(site) || { site, done: 0, failed: 0, secs: [], days: new Map(), reasons: new Map() }
    const end = r.finished_at || r.updated_at, day = String(end || '').slice(0, 10)
    const d = s.days.get(day) || { day, done: 0, failed: 0 }
    if (r.status === 'done') {
      s.done++; d.done++
      const t = (new Date(end).getTime() - new Date(r.started_at || 0).getTime()) / 1000
      if (r.started_at && t > 0 && t < 6 * 3600) s.secs.push(t)
    } else {
      s.failed++; d.failed++
      const why = plainReason(r.pause_reason)
      s.reasons.set(why, (s.reasons.get(why) || 0) + 1)
    }
    s.days.set(day, d); by.set(site, s)
  }
  const rate = (d, f) => d + f ? Math.round(100 * d / (d + f)) : null
  const sites = [...by.values()].map(s => ({
    site: s.site, done: s.done, failed: s.failed, rate: rate(s.done, s.failed),
    avg_s: s.secs.length ? Math.round(s.secs.reduce((a, b) => a + b, 0) / s.secs.length) : null,
    days: [...s.days.values()].sort((a, b) => b.day.localeCompare(a.day)).map(d => ({ ...d, rate: rate(d.done, d.failed) })),
    reasons: [...s.reasons.entries()].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n).slice(0, 5),
  })).sort((a, b) => (b.done + b.failed) - (a.done + a.failed))
  return { days, sites }
}
