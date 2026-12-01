#!/usr/bin/env node
// Every robot tested on mock sites (the owner, 2026-12-01: "every robot is tested"): each robot's tests drive its real
// workflow code in a headless Chrome of their own against mocks of the site (nothing reaches a real site; never Save or
// Submit), and the one-window and standing-tab tests. One line a robot: PASS / FAIL, and the failing test's name.
//   node scripts/robot-tests.mjs            all       node scripts/robot-tests.mjs musaned lmis   some
import { spawnSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const BACK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const ROBOTS = {
  'Musaned': ['siteMap', 'musanedSlowPages', 'musanedFastLookup', 'adalRobotsE2E', 'chosenContract'],
  'Wafid': ['wafidFast', 'wafidStandby'],
  'Enjaz': ['mofaFast', 'mofaVisa'],
  'Tasheer': ['tasheerFast', 'tasheerUpload'],
  'LMIS': ['lmisWorkflow', 'lmisFast', 'lmisStatus'],
  'Insurance': ['insuranceFast', 'insuranceFetch'],
  'One window + standing tabs': ['oneWindow', 'siteTabs'],
}
const want = process.argv.slice(2).map(s => s.toLowerCase())
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-robot-tests-'))
let bad = 0
for (const [robot, files] of Object.entries(ROBOTS)) {
  if (want.length && !want.some(w => robot.toLowerCase().startsWith(w))) continue
  const t0 = Date.now(), failed = []
  let tests = 0
  for (const f of files) {
    const file = path.join(BACK, 'tests', `${f}.test.js`)
    if (!fs.existsSync(file)) { failed.push(`${f}: missing`); continue }
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', file], {
      cwd: BACK, encoding: 'utf8', timeout: 240000,
      env: { ...process.env, HOME: home, ADAL_ROBOTS_IN_APP: '1', BRAVE_CDP_URL: 'http://127.0.0.1:9' },
    })
    const out = `${r.stdout || ''}${r.stderr || ''}`
    tests += Number(/ℹ pass (\d+)/.exec(out)?.[1] || 0)
    const names = [...out.matchAll(/^✖ (.+?) \(\d/gm)].map(m => m[1]).filter(n => !/^(failing tests:|tests\/)/.test(n))
    if (r.status !== 0) failed.push(`${f}: ${[...new Set(names)][0] || (r.error ? r.error.message : `exit ${r.status}`)}`)
  }
  const secs = Math.round((Date.now() - t0) / 1000)
  if (failed.length) bad++
  console.log(`${failed.length ? 'FAIL' : 'PASS'}  ${robot.padEnd(28)} ${tests} test(s), ${secs} s${failed.length ? ` — ${failed.join('; ')}` : ''}`)
}
fs.rmSync(home, { recursive: true, force: true })
process.exit(bad ? 1 : 0)
