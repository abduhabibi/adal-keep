/**
 * Updates install when nobody is working (2026-12-03, the owner): at night by themselves, or during the day as soon as
 * nobody has typed or saved anything for 10 minutes (and no robot works: the update's own 10-minute rule for runs
 * stays, systemUpdate.js). "Typing or saving" = a change sent to this PC's server from a window or a phone (any
 * POST/PUT/PATCH/DELETE under /api, except the window's own "still here" calls); the robots' writes do not go through it.
 * Night: 01:00–05:00 on this PC's clock. Off: ADAL_UPDATE_QUIET=0 (as soon as no run works, as before).
 */
export const quietInstallOn = () => process.env.ADAL_UPDATE_QUIET !== '0'
export const QUIET_MS = 10 * 60 * 1000
let lastPerson = 0
const CHANGE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const NOT_A_PERSON = /\/(ping|alive|heartbeat|seen|read|typing|warm|last-place|system\/update|automations\/attention|chat\/ping|mobile\/push-token)(\/|$)/

/** Express middleware: notes when a person last changed something. */
export function notePerson(req, res, next) {
  if (CHANGE.has(req.method) && !NOT_A_PERSON.test(req.path)) lastPerson = Date.now()
  next()
}
export const _setLastPerson = (t) => { lastPerson = t }

export const atNight = (d = new Date()) => d.getHours() >= 1 && d.getHours() < 5

/** → { ok, why } : may an update install now? */
export function quietMoment(now = Date.now()) {
  if (!quietInstallOn()) return { ok: true, why: 'off' }
  if (atNight(new Date(now))) return { ok: true, why: 'night' }
  const idle = now - lastPerson
  if (idle >= QUIET_MS) return { ok: true, why: 'nobody working' }
  return { ok: false, why: `someone worked ${Math.round(idle / 60000)} min ago` }
}
