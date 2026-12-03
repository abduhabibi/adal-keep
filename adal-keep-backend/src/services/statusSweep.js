/**
 * statusSweep.js — "Update all statuses" (the owner, 2026-12-02: "you need to find a way to update the whole profiles
 * status, and see where exactly they are"). The readers that exist, one site after the other, never two at once:
 *
 *   1. Musaned — the whole Employment Requests list, read once (selectionCheck "Check now": who is chosen, the
 *      contract, EPRO … arrived); a chosen girl moves to her stage by itself (musanedContracts.saveDetails).
 *   2. LMIS    — the placed-labours list, read once in the signed-in LMIS tab (lmisStatus: each girl's LMIS stage).
 *   3. Wafid   — the girls waiting for their result, one passport at a time (the daily check's way: FIT / UNFIT).
 *
 * No new sign-in anywhere: each site is read where it is already signed in, through its own reader and its own
 * one-at-a-time rule; a site not signed in is skipped and said so. Each girl's "last checked" is kept (settings row
 * status_sweep). Off: ADAL_STATUS_SWEEP=0 (the button is not shown, nothing runs).
 */
export const sweepOn = (env = process.env) => env.ADAL_STATUS_SWEEP !== '0'
const KEY = 'status_sweep'
export const sweep = { running: false, site: '', started_at: null, sites: {} }

export async function readSweep(db) {
  try { return JSON.parse((await db('settings').where('key', KEY).first())?.value || '{}') } catch { return {} }
}
async function writeSweep(db, v) {
  const now = new Date().toISOString(), value = JSON.stringify(v)
  if (await db('settings').where('key', KEY).first()) await db('settings').where('key', KEY).update({ value, updated_at: now })
  else await db('settings').insert({ key: KEY, value, created_at: now, updated_at: now })
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

/** The readers, each → { ok, why, ids (the girls it looked at) }. Replaced in tests. */
export const readers = {
  async musaned(db, { limitMs = 10.5 * 60e3 } = {}) {
    // The robots in their own program (Adal Robots): its "Check now", and its progress, asked there.
    const { robotsInApp } = await import('./robotsInApp.js')
    if (!robotsInApp() && process.env.ADAL_CONTRACTS_TO_ROBOTS !== '0') {
      const L = await import('./robotsLink.js')
      const r = await L.askRobots('POST', '/contracts/scan', {}, 15000).catch(e => ({ error: e.message }))
      if (r?.error) return { ok: false, why: `Adal Robots did not start the check (${r.error})` }
      const t0 = Date.now()
      let st = null
      await sleep(1500)
      while (Date.now() - t0 < limitMs) { st = await L.askRobots('GET', '/contracts/check', null, 8000).catch(() => null); if (st && !st.running && !st.checking_on) break; await sleep(2000) }
      if (st?.signedOut) return { ok: false, why: 'Musaned is not signed in (a person signs in)' }
      const ids = (await db('profiles').select('id')).map(p => p.id)
      return { ok: true, why: r?.busy ? 'checked by the check already going' : (st?.why || ''), ids }
    }
    const S = await import('./selectionCheck.js')
    const { contractCheck } = await import('./musanedContracts.js')
    const r = await S.checkNow(db)   // (one going already — the 5-minute check: its read counts, waited for)
    const t0 = Date.now()
    await sleep(1500)
    while ((contractCheck.running || S.lease.token) && Date.now() - t0 < limitMs) await sleep(2000)
    if (contractCheck.signedOut) return { ok: false, why: 'Musaned is not signed in (a person signs in)' }
    const why = (r.busy ? `checked by the check already going${r.by ? ` on ${r.by}` : ''}` : '') || S.checkInfo().why || ''
    const ids = (await db('profiles').select('id')).map(p => p.id)
    return { ok: true, why, ids }
  },
  async lmis(db) {
    const { robotsInApp } = await import('./robotsInApp.js')
    const r = robotsInApp()
      ? await (await import('./lmisStatus.js')).lmisStatusOnce(db)
      : await (await import('./robotsLink.js')).askRobots('POST', '/status-sweep/lmis', {}, 3 * 60e3)
    if (r?.skipped || r?.error || r?.learnt === false || !r?.read) return { ok: false, why: r?.skipped || r?.error || 'LMIS gave no list' }
    const ids = (await db('profiles').where(q => q.whereNot('labor_id', '').orWhereNot('passport_number', '')).select('id').catch(() => [])).map(p => p.id)
    return { ok: true, why: `${r.read} rows read, ${r.matched} of our girls, ${r.changed} changed`, ids }
  },
  async wafid(db) {
    const r = await (await import('./selectionCheck.js')).wafidNow(db)
    if (r?.busy) return { ok: false, why: 'Another check was on' }
    if (r?.skipped) return { ok: false, why: r.skipped }
    const ids = (r?.results || []).filter(x => x.state !== 'unknown' && x.state !== 'challenge').map(x => x.id)
    return { ok: !r?.stopped, why: r?.stopped || `${r?.checked ?? 0} checked`, ids }
  },
}
export const SITES = ['musaned', 'lmis', 'wafid']

/** One sweep: each site in turn. → the summary. */
export async function runSweep(db, { log = (m) => console.log('[status-sweep] ' + m) } = {}) {
  if (!sweepOn()) return { skipped: 'off' }
  if (sweep.running) return { busy: true, site: sweep.site }
  Object.assign(sweep, { running: true, site: '', started_at: new Date().toISOString(), sites: {} })
  try {
    for (const site of SITES) {
      sweep.site = site
      let r
      try { r = await readers[site](db) } catch (e) { r = { ok: false, why: e.message } }
      const at = new Date().toISOString()
      sweep.sites[site] = { ok: !!r.ok, why: r.why || '', at, n: (r.ids || []).length }
      const kept = await readSweep(db)
      kept.sites = { ...(kept.sites || {}), [site]: sweep.sites[site] }
      kept.girls = kept.girls || {}
      for (const id of r.ok ? (r.ids || []) : []) kept.girls[id] = at
      kept.at = at
      await writeSweep(db, kept)
      log(`${site}: ${r.ok ? 'read' : 'not read'}${r.why ? ` — ${r.why}` : ''}`)
    }
    return { done: true, sites: sweep.sites }
  } finally { Object.assign(sweep, { running: false, site: '' }) }
}
