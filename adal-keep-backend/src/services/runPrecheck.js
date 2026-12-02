/**
 * runPrecheck.js — before a run starts, can this PC do it now? (the owner, 2026-11-30: "if the processor doesn't think
 * it can achieve what it wants in the robots, tell me instead of starting the robot and then not working"). About a
 * second, no visit of the site's pages:
 *   - Adal Robots itself: its thread not stuck (a timer comes on time);
 *   - the processor: under 85 % over the last 30 s;
 *   - free memory: above 250 MB (ADAL_PRECHECK_FREE_MB);
 *   - the internet to the site: its address answers within 5 s (any answer counts);
 *   - the girl has what the step needs (taskGate: her profile, her passport number).
 * The site's standing tab signed out is said, not a reason to stop: the run brings its own sign-in (the person ticks).
 * Not able: the run does not start — it waits, paused, with one plain line (on her task, the Robots page, a notice);
 * a person presses Start again (one agent, one try: no retry by itself). Another office PC able now is named.
 * Off: ADAL_RUN_PRECHECK=0. Any error in the check itself: the run starts, as before.
 */
import os from 'os'

const cpuTimes = () => os.cpus().reduce((a, c) => { const v = Object.values(c.times); a.all += v.reduce((x, y) => x + y, 0); a.idle += c.times.idle; return a }, { all: 0, idle: 0 })

// (Tests and the brain test work offline on mock sites: there only when asked, ADAL_RUN_PRECHECK=1.)
export const precheckOn = (env = process.env) => env.ADAL_RUN_PRECHECK === '1' || (env.ADAL_RUN_PRECHECK !== '0' && !env.NODE_TEST_CONTEXT && !env.ADAL_BRAIN_TEST_RUNNER)
export const CPU_LIMIT = 0.85
export const FREE_FLOOR_MB = () => Number(process.env.ADAL_PRECHECK_FREE_MB) || 250

const SITE_URL = {
  musaned: 'https://tawtheeq.musaned.com.sa/', wafid: 'https://wafid.com/', mofa: 'https://visa.mofa.gov.sa/',
  tasheer: 'https://agents.tasheer.com/', lmis: 'https://lmis.gov.et/', insurance: 'https://agency.niscofetap.com/',
}
const SITE_NAME = { musaned: 'Musaned', wafid: 'Wafid', mofa: 'Enjaz', tasheer: 'Tasheer', lmis: 'LMIS', insurance: 'Insurance', other: 'the site' }
export const siteKeyOf = (workflowId) => {
  const w = String(workflowId || '')
  return /^musaned/.test(w) ? 'musaned' : /^wafid/.test(w) ? 'wafid' : /^(mofa|visa|enjaz_)/.test(w) ? 'mofa' : /^tasheer/.test(w) ? 'tasheer'
    : /^(police|lmis|contract_import|delete_labour)/.test(w) ? 'lmis' : /^insurance/.test(w) ? 'insurance' : 'other'
}

// The processor over the last 30 s: a sample every 5 s.
const samples = []
let sampler = null
function startSampling() {
  if (sampler) return
  const take = () => { samples.push({ at: Date.now(), ...cpuTimes() }); while (samples.length > 8) samples.shift() }
  take()
  sampler = setInterval(take, 5000); sampler.unref?.()
}
/** Busy share of the processor since about 30 s ago (0-1), or null while there is no history yet. */
export function cpuBusy() {
  startSampling()
  const now = cpuTimes(), old = samples.find(s => Date.now() - s.at <= 35000) || samples[0]
  if (!old || now.all - old.all <= 0) return null
  return 1 - (now.idle - old.idle) / (now.all - old.all)
}

/** How late a timer comes now (ms): the thread is stuck when it is late. */
export const loopLag = () => new Promise(r => { const t0 = Date.now(); setTimeout(() => r(Date.now() - t0 - 50), 50) })

// A slow site is no reason to stop (2026-12-01, DESKTOP-1ACAO6S on a USB Wi-Fi stick: Musaned answered in 4.4 s, the
// 5 s of before refused it). 20 s (ADAL_PRECHECK_REACH_S), then once more after its address is asked of public DNS;
// only no answer at all, twice, stops the run.
const REACH_MS = () => (Number(process.env.ADAL_PRECHECK_REACH_S) || 20) * 1000
async function reachOnce(url, ms) {
  const t0 = Date.now()
  try { await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(ms) }); return { ok: true, ms: Date.now() - t0 } }
  catch (e) { return { ok: false, ms: Date.now() - t0, why: /timeout|abort/i.test(String(e?.name || e?.message)) ? `no answer in ${Math.round(ms / 1000)} s` : 'not reached' } }
}
export async function reach(url, ms = REACH_MS()) {
  const first = await reachOnce(url, ms)
  if (first.ok) return first
  try {
    const { resolveHost } = await import('../utils/netFix.js')
    await resolveHost(new URL(url).hostname, {}, { sys: async () => { throw new Error('public DNS asked') } })   // its address from public DNS, kept
  } catch {}
  const again = await reachOnce(url, ms)
  return again.ok ? { ...again, note: 'answered at the second try' } : { ...again, why: `${again.why}, twice` }
}

/**
 * → { ok, line?, reason?, note? }. probes (tests): { cpu, freeMB, lag, reach, girl, tab, others }.
 * pc: this PC's name in the line.
 */
export async function precheck(db, job, { pc = os.hostname(), probes = {} } = {}) {
  if (!precheckOn()) return { ok: true }
  try {
    const key = siteKeyOf(job.workflow_id), site = SITE_NAME[key]
    const fail = (reason, line) => ({ ok: false, reason, line })
    const lag = await (probes.lag || loopLag)()
    if (lag > 2000) return fail('robots', `Robots aren't answering on ${pc} (stuck ${Math.round(lag / 1000)} s) — restart Adal Keep`)
    const cpu = probes.cpu !== undefined ? probes.cpu : cpuBusy()
    if (cpu !== null && cpu >= CPU_LIMIT) return fail('cpu', `${pc} is too busy right now (processor ${Math.round(cpu * 100)}%) — wait or use another PC`)
    const freeMB = probes.freeMB !== undefined ? probes.freeMB : Math.round(os.freemem() / 1048576)
    if (freeMB < FREE_FLOOR_MB()) return fail('memory', `${pc} is short of memory (${freeMB} MB free) — close programs you don't need, or use another PC`)
    // The girl: what the step needs (the task gate's own rules, this run itself not counted).
    const profile = probes.girl !== undefined ? probes.girl : await db('profiles').where('id', job.profile_id).first('id', 'full_name', 'passport_number', 'musaned_stage').catch(() => null)
    const { notNeeded } = await import('./taskGate.js')
    const why = job.workflow_id === 'robot_selftest' ? '' : notNeeded({ workflowId: job.workflow_id, profile, open: [], done: [] })   // (the robots' self-test: no girl)
    if (why) return fail('girl', `${profile?.full_name || 'She'}: ${why} — fix her profile, then press Start`)
    // Google said "Try again later" on Musaned's tick box in this office: its runs wait (signInGate.js).
    if (key === 'musaned') {
      const G = await import('./signInGate.js')
      const until = probes.googleUntil !== undefined ? probes.googleUntil : await G.googleBlockedUntil(db, 'musaned')
      if (until) return fail('google', `${G.BLOCKED_LINE} (Musaned runs wait until ${new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}) — then press Start`)
    }
    if (SITE_URL[key]) {
      const r = await (probes.reach || reach)(SITE_URL[key])
      if (!r.ok) return fail('internet', `${site} can't be reached from ${pc} (${r.why}) — check the internet, then press Start`)
    }
    // Its standing tab: said, not a stop (the run signs in itself; a person ticks).
    let note = ''
    try {
      const tabs = probes.tab !== undefined ? probes.tab : (await (await import('./siteTabs.js')).siteTabsNow()).find(t => t.key === key)
      if (tabs?.state === 'sign-in-needed') note = `${site} isn't signed in on ${pc} — the run signs in; tick "I'm not a robot" when asked`
    } catch {}
    return { ok: true, note }
  } catch { return { ok: true } }
}

/** Another office PC able now ('' when none): its name. */
export async function otherAble(probes = {}) {
  try {
    const list = probes.others || await (await import('./remoteBrowsers.js')).askDevices(600)
    const { takesRuns } = await import('./sharePower.js')
    const p = (list || []).find(d => d && d.id !== '' && d.browser !== false && takesRuns(d))
    return p ? (p.name || 'another PC') : ''
  } catch { return '' }
}
