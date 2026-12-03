/**
 * "Musaned: Add candidate" within reach for every girl not yet Selected / Wafid / Arrived (the owner 2026-12-03:
 * "some profiles don't show me the make Musaned button anywhere, including the AI actions"). At the Musaned step it
 * comes first; at CV or Waiting (or a step not worked out) it is further down, with why. Pure: tested in the backend's
 * tests/musanedReach.test.js. Off (as before): ?adal_off=musanedreach.
 */
export const LATER = new Set(['selected', 'wafid', 'lmis', 'epro', 'choices', 'ready', 'arrived'])
/** → null (not for her) | { first, reason } — reason: a key of lib/girlWords.js, or null. */
export function musanedReach(phase, { arrived = false, past = false } = {}) {
  if (arrived || past || LATER.has(phase)) return null
  if (phase === 'musaned') return { first: true, reason: null }
  if (phase === 'cv') return { first: false, reason: 'whyCv' }
  if (phase === 'waiting') return { first: false, reason: 'whyWaiting' }
  return { first: false, reason: 'whyUnclear' }
}
/** A stage's robots with "Add candidate" put where the rule says ([id, name] pairs). */
export function withMusaned(list = [], reach, name = 'Musaned · Make Musaned') {
  const rest = list.filter(([id]) => id !== 'musaned_add_candidate')
  if (!reach) return rest
  const row = ['musaned_add_candidate', name, reach.reason]
  return reach.first ? [row, ...rest] : [...rest, row]
}
