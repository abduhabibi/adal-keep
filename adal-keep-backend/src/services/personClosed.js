/**
 * personClosed.js — closed by the person: rests for good (the owner, 2026-12-03: "Chrome just opened by itself and
 * opened the 5 tabs, after I closed both Adal Keep and the Chrome. This should never ever happen again: if it is
 * closed, rest for good … when I open it, it should immediately open the Chrome").
 *
 * data/closed-by-person.json { at, by } — written when the person closes the robot window (the browser goes away, not
 * by Adal Keep's own doing), Adal Keep's last window (the launcher), or quits. While it is there nothing starts the robot
 * browser (browser.getBrowser, robotsEverywhere.startCompanionBrowser, adal-companion's ensureRobotBrowser) and no run
 * starts: runs wait, "Open Adal Keep to continue". Only a person opening Adal Keep (its icon: the launcher) or pressing
 * "Open window" takes it away — and asks for the window at once (data/open-window.json, siteTabs.js).
 *
 * data/robot-closing.json { at }: Adal Keep closes the browser itself (a restart, the self-test, adal-companion's
 * headless check) — that close is not the person's (30 s).
 *
 * Off: ADAL_CLOSED_REST=0 (as before: anything may start the browser). Never throws.
 */
import fs from 'fs'
import path from 'path'

export const closedRestOn = (env = process.env) => env.ADAL_CLOSED_REST !== '0'
export const OPEN_LINE = 'Open Adal Keep to continue'
const dir = () => path.resolve(process.env.ADAL_ROBOTS_DATA || path.join(process.cwd(), 'data'))
export const CLOSED_FILE = () => path.join(dir(), 'closed-by-person.json')
export const OPEN_FILE = () => path.join(dir(), 'open-window.json')
export const CLOSING_FILE = () => path.join(dir(), 'robot-closing.json')
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null } }
const write = (f, v) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.new', JSON.stringify(v)); fs.renameSync(f + '.new', f) } catch {} }

/** Closed by the person now? → { at, by } or null. */
export function closedByPerson(env = process.env) {
  if (!closedRestOn(env)) return null
  const c = read(CLOSED_FILE())
  return c && c.at ? c : null
}

/** The person closed it (the robot window, Adal Keep's last window, Quit). */
export function markClosed(by = 'the person', now = Date.now()) {
  if (!closedRestOn()) return
  if (closedByPerson()) return
  write(CLOSED_FILE(), { at: now, by })
  console.log(`[closed] ${by} — nothing opens the robot window until a person opens Adal Keep`)
}

/** A person opened Adal Keep / pressed "Open window": the rest ends, and the window is asked for at once. */
export function personOpens(by = 'a person opened Adal Keep', now = Date.now()) {
  try { fs.rmSync(CLOSED_FILE(), { force: true }) } catch {}
  write(OPEN_FILE(), { at: now, by })
}
/** When the window was last asked for by a person (ms), 0 none. */
export const openAskedAt = () => Number(read(OPEN_FILE())?.at) || 0

/** Adal Keep closes the browser itself now: not the person's close. */
export function closingByUs(now = Date.now()) { write(CLOSING_FILE(), { at: now }) }
export const closedByUsLately = (now = Date.now()) => now - (Number(read(CLOSING_FILE())?.at) || 0) < 30000

/** The error a start meets while closed (status 409: nothing failed, it waits). */
export function closedError() {
  return Object.assign(new Error(`The robot window was closed by the person — ${OPEN_LINE}`), { status: 409, closedByPerson: true })
}
