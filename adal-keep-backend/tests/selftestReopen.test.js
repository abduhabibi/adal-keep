// The self-test's last check (robotSelfTest.reopenCheck): the robot browser closed, then opened again through a stand-in
// adal-companion that wants the kept key — PASS with the file's key even when the start's key is old; FAIL (said why)
// when the companion refuses. Headless Chrome on a port of its own; never this PC's real robot browser.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import net from 'net'
import { spawn } from 'child_process'
import { findChrome, rmTmp } from './helpers/chrome.js'

const CHROME = findChrome()
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })

test('closed, opened again through the Companion with the kept key; refused → why', { skip: !CHROME && 'no Chrome', timeout: 90000 }, async (t) => {
  const S = await import('../src/services/robotSelfTest.js')
  const port = await freePort(), prof = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-reopen-')), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-key-'))
  const launch = () => spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' })
  let kids = [launch()], key = 'KEPTKEY' + 'k'.repeat(25)
  const companion = http.createServer((q, r) => {
    if (q.headers['x-adal-robot'] !== key) { r.statusCode = 404; return r.end() }
    kids.push(launch()); r.end('{}')
  })
  await new Promise(r => companion.listen(0, '127.0.0.1', r))
  t.after(() => { companion.close(); kids.forEach(k => k.kill()); rmTmp(prof); fs.rmSync(dir, { recursive: true, force: true }); for (const k of ['ADAL_ROBOT_TOKEN', 'ADAL_ROBOT_TOKEN_FILE']) delete process.env[k] })
  const cdp = `http://127.0.0.1:${port}`, url = `http://127.0.0.1:${companion.address().port}/robot`
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`${cdp}/json/version`)).ok) break } catch {} await new Promise(r => setTimeout(r, 250)) }
  Object.assign(process.env, { ADAL_ROBOT_TOKEN: 'OLDKEY' + 'o'.repeat(26), ADAL_ROBOT_TOKEN_FILE: path.join(dir, 'robot-token') })
  fs.writeFileSync(process.env.ADAL_ROBOT_TOKEN_FILE, key)
  assert.equal(await S.reopenCheck({ robotsPort: 1, cdp, companion: url }), '', 'came back')
  // The companion refuses every key: FAIL with why.
  key = 'NOBODYHASIT' + 'n'.repeat(21)
  assert.match(await S.reopenCheck({ robotsPort: 1, cdp, companion: url }), /did not start \(404\)/)
})
