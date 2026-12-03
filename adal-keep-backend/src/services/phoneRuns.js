/**
 * phoneRuns.js — a run ordered from a phone goes to the strongest idle PC whose robots are up and whose robot window is
 * open (the owner, 2026-12-03: "in Yusra's phone I ordered Musaned and it gets stuck" — a phone's run carried no
 * "Pressed on <PC>", so DESKTOP-1ACAO6S, 2 threads at 100 %, took it and it stalled while DESKTOP-10RD4GN, 8 threads,
 * sat idle). The run is tagged "Pressed on <that PC>" (worker.PRESSED): its robots take it, no other PC does. Nobody
 * open: the phone is told "Open Adal Keep on a PC to continue" and the run waits. This PC counts too, when its window is
 * open and it is not busy. Off: ADAL_PHONE_TO_STRONGEST=0 (as before: the PC holding the queue takes it).
 */
import os from 'os'

export const phoneRunsOn = (env = process.env) => env.ADAL_PHONE_TO_STRONGEST !== '0'
export const NOBODY_LINE = 'Open Adal Keep on a PC to continue'
const header = (req, k) => (typeof req?.get === 'function' ? req.get(k) : req?.headers?.[k]) || ''
/** The request came from the phone app (directly, or relayed through the online copy). */
export const fromPhone = (req) => !!header(req, 'x-adal-phone') || /AdalKeepPhone/.test(String(header(req, 'user-agent')))

/** The strongest open, idle PC with robots up — this one included. → { name, cores, self? } or null. */
export async function choosePC({ me = process.env.ADAL_PC_NAME || os.hostname(), cores = os.cpus().length, load = null, closed = null } = {}) {
  const rb = await import('./remoteBrowsers.js')
  const list = rb.openRobotsPCs({ not: [me] })
  if (closed == null) closed = !!(await import('./personClosed.js')).closedByPerson()
  if (load == null) { try { load = Math.round((await import('./runPrecheck.js')).cpuBusy() * 100) } catch { load = 0 } }
  if (!closed && load < 60) list.push({ name: me, cores, free_gb: os.freemem() / 1073741824, load, self: true })
  return list.sort(rb.strongestFirst)[0] || null
}
