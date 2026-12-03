// A run's tab opened by ANOTHER program in the same browser (2026-12-02, DESKTOP-10RD4GN: the main PC's run in that
// PC's browser; that PC's own Adal Robots closed its Musaned sign-in tab after 29 s as a spare one). Here a second
// connection stands for this PC's robots: its one-tab-a-site, the memory guard and the resting never touch a tab named
// adal-run-N; a plain spare second tab still goes. Headless Chrome of the test's own.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import { findChrome, rmTmp } from './helpers/chrome.js'

const CHROME = findChrome()
Object.assign(process.env, { ADAL_NO_BROWSER_START: '1', ADAL_ROBOT_PROCESS: '1', ADAL_ROBOTS_IN_APP: '1' })

test('another program\'s run tab: never closed, frozen or spare; a plain second tab still closed', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const T = await import('../src/services/siteTabs.js')
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<body>${q.url}</body>`) })
  await new Promise(r => srv.listen(0, '0.0.0.0', r))
  const port = srv.address().port
  const mk = (key, n) => ({ key, name: key, start: `http://127.0.0.${n}:${port}/`, host: new RegExp(`^127\\.0\\.0\\.${n}$`), out: null })
  const saved = T.STANDING.splice(0, 5, mk('musaned', 2), mk('wafid', 3), mk('mofa', 4), mk('tasheer', 5), mk('lmis', 6))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-foreign-'))
  const pp = (await import('puppeteer-core')).default
  const main = await pp.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, args: ['--no-first-run', '--disable-gpu'] })
  t.after(async () => { T.STANDING.splice(0, 5, ...saved); await main.close().catch(() => {}); srv.close(); rmTmp(tmp) })
  // The main PC's run: a Musaned tab named adal-run-77 (and nothing typed, not touched).
  // (The run's tab first: the browser's tab order changes under load — the kept tab must never be the run's.)
  const run = await main.newPage(); await run.goto(`http://127.0.0.2:${port}/login`); await run.evaluate(() => { window.name = 'adal-run-77' })
  const standing = await main.newPage(); await standing.goto(`http://127.0.0.2:${port}/login`)
  const spare = await main.newPage(); await spare.goto(`http://127.0.0.2:${port}/other`)
  // This PC's robots: their own connection, their own tab objects (no marks of the main PC's).
  const here = await pp.connect({ browserWSEndpoint: main.wsEndpoint(), defaultViewport: null })
  t.after(() => here.disconnect().catch(() => {}))
  const urlsNamed = async () => Promise.all((await main.pages()).map(async p => [p.url(), await p.evaluate(() => window.name).catch(() => '?')]))
  await T.oneTabPerSite(here, { log: () => {}, now: Date.now() + 3600e3 })
  let left = await urlsNamed()
  assert.ok(left.some(([, n]) => n === 'adal-run-77'), 'the run\'s tab kept by one-tab-a-site')
  assert.equal(left.filter(([u]) => /127\.0\.0\.2/.test(u)).length, 2, 'the plain spare one closed, the run\'s kept')
  assert.ok(left.some(([u, n]) => /127\.0\.0\.2/.test(u) && n !== 'adal-run-77'), 'the site\'s own tab kept too, besides the run\'s')
  await T.restIdleTabs(here, { now: Date.now() + 3600e3 })
  assert.equal(await run.evaluate(() => document.visibilityState !== undefined), true, 'the run\'s tab answers (not frozen)')
  await T.shrinkBrowser(here)
  left = await urlsNamed()
  assert.ok(left.some(([, n]) => n === 'adal-run-77'), 'the run\'s tab kept by the memory guard')
})
