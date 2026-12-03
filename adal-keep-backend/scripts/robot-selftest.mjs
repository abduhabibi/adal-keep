#!/usr/bin/env node
/**
 * robot-selftest.mjs — proves a run pressed on THIS PC is done by THIS PC's own Adal Robots, in its one window,
 * touching nothing (the owner, 2026-12-02). Run it in the backend folder of the PC to test, e.g. on a Companion:
 *
 *   cd C:\AdalKeepCompanion\server\backend
 *   node scripts/robot-selftest.mjs --pressed-here          one run
 *   node scripts/robot-selftest.mjs --parallel 2            two at once (parallel runs)
 *   (--no-reopen  skip closing and reopening the robot browser at the end;
 *    --hold 60  seconds each run holds its tab; --wait 240  seconds to wait in all; --db <file>  the database —
 *    by itself SQLITE_PATH, else data\data.sqlite when there)
 *
 * What it does: puts 'robot_selftest' runs on this PC's queue tagged "Pressed on <this PC>" (the tag a press here
 * gets, worker.pressedHereTags), then watches them: this PC's Adal Robots must take them (the run's log names the PC
 * that worked it), open its own tab in the one window, load Wafid's search-slip page read only (nothing typed,
 * nothing pressed, no sign-in — robotSelfTest.js), hold it while the tab guard, one-window and site-tab rounds go on,
 * and finish "done". No girl (profile -1, -2 …), no government form. Runs not finished in time are cancelled.
 * Prints PASS or FAIL, where each ran and why. Exit 0 on PASS.
 */
import os from 'os'
import fs from 'fs'
import path from 'path'

const arg = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true) }
const n = Math.max(1, Math.min(4, Number(arg('--parallel', 1)) || 1))
const holdS = Math.max(10, Number(arg('--hold', 60)) || 60)
const waitS = Math.max(holdS + 60, Number(arg('--wait', holdS + 180)) || holdS + 180)
const host = process.env.ADAL_PC_NAME || os.hostname()
const robotsPort = Number(process.env.ADAL_ROBOTS_PORT) || 4010
const say = (m) => console.log(`[self-test] ${m}`)
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

async function main() {
  say(`${host}: ${n} run(s), each holding its tab ${holdS} s — read only, no girl, no form`)
  // This PC's Adal Robots: up?
  let health = null
  try { health = await (await fetch(`http://127.0.0.1:${robotsPort}/health`, { signal: AbortSignal.timeout(4000) })).json() } catch {}
  if (!health?.ok) return fail(`Adal Robots is not running on ${host} (127.0.0.1:${robotsPort}/health did not answer)`)
  say(`Adal Robots on ${host}: pid ${health.pid}, up ${health.up_s} s, may run here: ${JSON.stringify(health.here?.ok ?? health.here)}, capacity ${health.capacity?.n ?? '?'} at once`)
  if (n > 1 && health.capacity?.n && health.capacity.n < n) say(`note: this PC says ${health.capacity.n} at once now — the runs may go one after the other`)

  // The PC's own database: --db, else SQLITE_PATH (what Adal Keep is started with), else data\data.sqlite when it is
  // there (a Companion's own copy; 2026-12-02 on DESKTOP-10RD4GN the knexfile's default backend\data.sqlite was an
  // empty one, and the runs were "never taken"), else the knexfile's.
  const dbArg = arg('--db', null)
  const inData = path.resolve('data', 'data.sqlite')
  if (typeof dbArg === 'string') process.env.SQLITE_PATH = path.resolve(dbArg)
  else if (!process.env.SQLITE_PATH && fs.existsSync(inData)) process.env.SQLITE_PATH = inData
  const knex = (await import('knex')).default
  const cfg = (await import('../knexfile.js')).default.development
  const db = knex({ ...cfg, pool: { min: 0, max: 2 } })
  say(`database: ${cfg.connection?.filename}`)
  const { PRESSED } = await import('../src/services/worker.js')
  const tag = `${PRESSED}${host}`
  let seal = (t) => t
  try { seal = (await import('../src/services/accountVault.js')).seal } catch {}
  const ids = []
  try {
    for (let i = 1; i <= n; i++) {
      const now = new Date().toISOString()
      const ctx = { asked_at: now, selftest: true, hold_ms: holdS * 1000, pressed_pc: `selftest:${host}` }
      const [id] = await db('automation_queue').insert({ profile_id: -i, workflow_id: 'robot_selftest', status: 'pending', pause_reason: tag, current_step: 0, context: seal(JSON.stringify(ctx)), log: '[]', created_at: now, updated_at: now })
      ids.push(Number(id?.id ?? id))
    }
    say(`queued: ${ids.map(i => '#' + i).join(', ')} — "${tag}"`)
    const t0 = Date.now()
    let rows = []
    while (Date.now() - t0 < waitS * 1000) {
      rows = await db('automation_queue').whereIn('id', ids).select('id', 'status', 'pause_reason', 'log', 'started_at', 'finished_at')
      if (rows.every(r => ['done', 'failed', 'cancelled'].includes(r.status))) break
      await sleep(2000)
    }
    const report = rows.map(r => {
      let log = []
      try { log = JSON.parse(r.log || '[]') } catch {}
      const on = log.map(l => /\[self-test\] working on (\S+)/.exec(l.msg || '')?.[1]).find(Boolean) || null
      return { id: r.id, status: r.status, why: r.pause_reason, on, started: r.started_at, finished: r.finished_at, last: log.slice(-3).map(l => l.msg) }
    })
    for (const r of report) say(`#${r.id}: ${r.status}${r.on ? ` on ${r.on}` : ''}${r.why ? ` — ${r.why}` : ''}`)
    const bad = []
    for (const r of report) {
      if (r.status !== 'done') bad.push(`#${r.id} ${r.status === 'pending' ? 'was never taken (still in line)' : r.status}${r.why ? `: ${r.why}` : ''}${r.last.length ? ` | log: ${r.last.join(' / ')}` : ''}`)
      else if (r.on && r.on.toLowerCase() !== host.toLowerCase()) bad.push(`#${r.id} ran on ${r.on}, not on ${host}`)
    }
    if (n > 1 && !bad.length) {
      const s = report.map(r => new Date(r.started).getTime()), f = report.map(r => new Date(r.finished).getTime())
      const together = Math.max(...s) < Math.min(...f)
      say(together ? `the ${n} runs worked at the same time` : `the ${n} runs worked one after the other (this PC's capacity or load)`)
      if (!together && arg('--must-parallel', false)) bad.push('not at the same time')
    }
    if (bad.length) return fail(bad.join('; '))
    // The robot browser closed, then opened again through adal-companion with the key this PC's robots use now
    // (2026-12-03: a Companion's new key left the robots refused — the browser never came back). --no-reopen: skipped.
    if (!arg('--no-reopen', false)) {
      const why = await (await import('../src/services/robotSelfTest.js')).reopenCheck({ robotsPort, say })
      if (why) return fail(`the robot browser did not come back through the Companion: ${why}`)
    }
    console.log(`PASS — ${n} run(s) pressed on ${host} done by ${host}'s own Adal Robots, each in its own tab, held ${holdS} s untouched${arg('--no-reopen', false) ? '' : '; the robot browser closed and opened again through the Companion'}`)
    process.exitCode = 0
  } finally {
    // Nothing left behind: a run still waiting or working is cancelled.
    if (ids.length) await db('automation_queue').whereIn('id', ids).whereIn('status', ['pending', 'running', 'paused']).update({ status: 'cancelled', pause_reason: 'self-test ended', finished_at: new Date().toISOString(), updated_at: new Date().toISOString() }).catch(() => {})
    await db.destroy().catch(() => {})
  }
}
function fail(why) { console.log(`FAIL — ${why}`); process.exitCode = 1 }

main().catch(e => { fail(e.message); process.exit(1) })
