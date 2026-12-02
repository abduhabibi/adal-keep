/**
 * robotsNudge.js — a run pressed on this PC starts at once (the owner, 2026-12-02: "make the musaned appearing and
 * sending instant"). The press is written on the main PC; it reaches this PC through the agency's copying, and this
 * PC's Adal Robots looked at the queue only every 5 s. Now, the moment a copied change of the queue lands here, Adal
 * Keep tells this PC's Adal Robots to look (POST /api/robots/drain): its tab opens within the second. The main PC's
 * side already sends a change on within 2.5 s (sync/node.js pushSoon). Off: ADAL_ROBOTS_NUDGE=0.
 */
let started = false, timer = null
export function startRobotsNudge({ node, ask, robotsHere = false } = {}) {
  if (started || process.env.ADAL_ROBOTS_NUDGE === '0' || robotsHere || !node?.engine?.onChange) return false
  started = true
  node.engine.onChange((w) => {
    if (!w?.applied?.includes('automation_queue')) return
    clearTimeout(timer)
    timer = setTimeout(() => { ask('POST', '/robots/drain', {}, 3000).catch(() => {}) }, 150)
    timer.unref?.()
  })
  return true
}
export const _resetForTest = () => { started = false; clearTimeout(timer) }
