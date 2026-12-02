// A Companion PC's robot browser (adal-companion robot.go) running headless — no window, the 5 site tabs nowhere to see
// (2026-12-02, DESKTOP-10RD4GN): Adal Robots closes it (no run in it), it is started again with the same profile (the
// sign-ins kept), and its window goes to the taskbar, minimized, once. adal-companion is played by a small server here
// that starts the test's own headless Chrome (never a visible one on this PC).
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
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })

test('a headless Companion robot browser is started again as a window and minimized; its sign-ins kept', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-comp-'))
  const cdp = await freePort()
  let chrome = null, starts = 0
  const up = () => fetch(`http://127.0.0.1:${cdp}/json/version`).then(r => r.json()).catch(() => null)
  // adal-companion's /robot/json/version: the browser opened when it is not.
  const comp = http.createServer(async (q, r) => {
    let v = await up()
    if (!v) {
      starts++
      chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${cdp}`, `--user-data-dir=${path.join(tmp, 'robot-profile')}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore' })
      for (let i = 0; i < 60 && !(v = await up()); i++) await sleep(250)
    }
    r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(v || {}))
  })
  await new Promise(r => comp.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${comp.address().port}`
  t.after(async () => { try { chrome?.kill('SIGKILL') } catch {}; comp.close(); await sleep(300); rmTmp(tmp) })
  Object.assign(process.env, { ADAL_ROBOTS_IN_APP: '1', ADAL_ROBOT_PROCESS: '1', ADAL_ROBOTS_WINDOW: '1', ADAL_ROBOT_CDP: `http://127.0.0.1:${cdp}`, ADAL_ROBOT_BROWSER_URL: url, ADAL_ROBOT_TOKEN: 'x' })
  // The first browser: headless, with a sign-in on a site.
  await fetch(`${url}/json/version`)
  const pp = (await import('puppeteer-core')).default
  const first = await pp.connect({ browserURL: `http://127.0.0.1:${cdp}`, defaultViewport: null })
  const firstPid = chrome.pid
  await first.setCookie?.({ name: 'session', value: 'signed-in', domain: 'example.sa', path: '/', expires: Math.floor(Date.now() / 1000) + 3600 }).catch(async () => {
    const c = await first.target().createCDPSession(); await c.send('Storage.setCookies', { cookies: [{ name: 'session', value: 'signed-in', domain: 'example.sa', path: '/', expires: Math.floor(Date.now() / 1000) + 3600 }] })
  })
  first.disconnect()
  const lines = []
  const log = console.log; console.log = (...a) => { lines.push(a.join(' ')); log(...a) }
  t.after(() => { console.log = log })
  const B = await import('../src/services/browser.js')
  const b = await B.getBrowser()
  assert.equal(starts, 2, 'started again once')
  assert.notEqual(chrome.pid, firstPid)
  assert.ok(lines.some(l => /started again as a window on this PC's screen \(its sign-ins kept\)/.test(l)), lines.join('\n'))
  // (Started again headless here — no visible browser on the test's PC: nothing to put on the taskbar, so not said.)
  assert.ok(!lines.some(l => /robot window on this PC's screen \(minimized\)/.test(l)), 'said only for a real window')
  assert.ok(await B.minimizeAll(b) >= 1, 'its windows go to the taskbar')
  const c = await b.target().createCDPSession()
  const { cookies } = await c.send('Storage.getCookies')
  assert.ok(cookies.some(k => k.name === 'session' && k.value === 'signed-in'), 'the sign-in kept (same profile)')
  b.disconnect()
})
