/**
 * robotSelfTest.js — a run that proves the robots work on a PC, touching nothing (the owner, 2026-12-02: prove a run
 * pressed on Yusra's PC works there). Workflow id 'robot_selftest' (never in the AI actions): its own tab in the one
 * window, a public site page read only (Wafid's search-slip page: nothing filled, nothing pressed, no sign-in), held
 * 60 s while the PC's tab guard, one-window and site-tab rounds go on, its tab checked every 5 s; then "done" with
 * where it ran. No girl, no profile, no government form. Started by scripts/robot-selftest.mjs.
 */
import os from 'os'

export const SELFTEST = 'robot_selftest'
export const SELFTEST_URL = 'https://wafid.com/en/search-slip/'
export const isSelfTest = (job) => job?.workflow_id === SELFTEST

/** → { ok, done, reason } (done: the run is "done"; else failed with reason). */
export async function selfTestRun(page, { runId, log = async () => {}, holdMs = 60000, url = SELFTEST_URL } = {}) {
  const host = process.env.ADAL_PC_NAME || os.hostname()
  const say = (m, level = 'info') => log(level, `[self-test] ${m}`).catch?.(() => {})
  await say(`working on ${host} (Adal Robots pid ${process.pid})`)
  const name = await page.evaluate(() => window.name).catch(() => '')
  await say(`its own tab: ${name || '(no name)'}`)
  try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }) } catch (e) { await say(`the page did not load (${e.message}) — the tab is held all the same`, 'warn') }
  await say(`read only: ${page.url()} — "${(await page.title().catch(() => '')).slice(0, 60)}" (nothing filled, nothing pressed)`)
  const windows = async () => {
    try {
      const b = page.browser(), c = await b.target().createCDPSession()
      const ids = new Set()
      for (const t of b.targets().filter(t => t.type() === 'page')) { try { ids.add((await c.send('Browser.getWindowForTarget', { targetId: t._targetId })).windowId) } catch {} }
      await c.detach().catch(() => {})
      return ids.size
    } catch { return null }
  }
  const w0 = await windows()
  const t0 = Date.now()
  while (Date.now() - t0 < holdMs) {
    await new Promise(r => setTimeout(r, Math.min(5000, holdMs)))
    if (page.isClosed?.()) return { ok: false, error: `its tab was closed after ${Math.round((Date.now() - t0) / 1000)} s` }
    const alive = await Promise.race([page.evaluate(() => 1 + 1).catch(() => 0), new Promise(r => setTimeout(() => r(0), 4000))])
    if (alive !== 2) return { ok: false, error: `its tab stopped answering after ${Math.round((Date.now() - t0) / 1000)} s (frozen or gone)` }
  }
  const w1 = await windows()
  const reason = `Self-test passed on ${host}: its own tab held ${Math.round(holdMs / 1000)} s, untouched; ${w1 ?? '?'} window(s)${w0 !== w1 ? ` (was ${w0})` : ''}`
  await say(reason)
  return { ok: true, done: true, reason, host, windows: w1 }
}
