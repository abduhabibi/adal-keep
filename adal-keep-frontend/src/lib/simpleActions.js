/**
 * The clean AI actions (the owner, 2026-12-02: "remove the messy UI and day by day check stuff and I just want to see
 * every AI actions after the girl is wafid fit, so that I can just change the button and run the robot / and every
 * other profile won't be classified, there will be just filters there").
 *
 *   - A profile's AI actions show only once she is Wafid FIT: one row a robot, one button to run it, the account
 *     Settings → Portals marks default (the server picks it when none is sent).
 *   - No step chips to drag, no step bar, no day-by-day check-up.
 *   - The Profiles page: no stage tabs; one list, with the stage as one more filter.
 *
 * Off (as before) on a PC: localStorage 'adal-off' with "simple-actions" (or once ?adal_off=simple-actions).
 */
import { off } from './offSwitch.js'

export const simpleOn = () => !off('simple-actions')

// Her phases before Wafid FIT (lib/phase.js): no AI actions there.
const BEFORE_FIT = new Set(['cv', 'musaned', 'waiting', 'selected', 'wafid'])

/** Wafid FIT: her phase is LMIS or later, and Wafid did not say UNFIT. */
export const wafidFit = (phase, profile = null) => !!phase && !BEFORE_FIT.has(phase) && profile?.status !== 'medical_rejected'

/** The robots after Wafid FIT, in the journey's order: [workflow id, its name in the list]. */
export const FIT_ACTIONS = [
  ['lmis_contract', 'LMIS · Create contract'],
  ['musaned_epro_approve', 'Musaned · Approve EPRO'],
  ['tasheer_schedule', 'Tasheer · Appointment'],
  ['insurance_certificate', 'Insurance · Certificate'],
  ['mofa_visa', 'Visa · Make visa (Enjaz)'],
  ['mofa_find_app', 'Visa · Find application number'],
  ['mofa_pay', 'Visa · Pay visa fees'],
  ['police_certificate', 'LMIS · Police certificate'],
]

/**
 * The five tabs (the owner, 2026-12-02: "I need the CV, musaned, selected and wafid statuses and after that every
 * thing will be mixed up, and will be named robots"): CV · Musaned · Selected · Wafid · Robots — Robots every girl
 * past Wafid FIT (LMIS, EPRO, Tasheer, Visa, Insurance, Police, Ready) in one list. The WhatsApp girls (on Musaned,
 * not chosen yet) are in Musaned here; they have the WhatsApp page. Off on a PC: adal-off "five-tabs" (one list).
 */
export const fiveOn = () => simpleOn() && !off('five-tabs')
export const FIVE = [['cv', 'CV'], ['musaned', 'Musaned'], ['selected', 'Selected'], ['wafid', 'Wafid'], ['robots', 'Robots']]
const TO_FIVE = { cv: 'cv', musaned: 'musaned', waiting: 'musaned', selected: 'selected', wafid: 'wafid' }
/** Her tab of the five, from her phase (lib/phase.js). */
export const fiveOf = (phase) => TO_FIVE[phase] || 'robots'
/** Each tab's count. → { cv: n, … } (every girl in exactly one). */
export function fiveCounts(phases = []) {
  const c = Object.fromEntries(FIVE.map(([k]) => [k, 0]))
  for (const ph of phases) c[fiveOf(ph)]++
  return c
}
