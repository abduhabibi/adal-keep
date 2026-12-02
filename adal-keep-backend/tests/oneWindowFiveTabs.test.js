// One real window with the 5 site tabs at start (the owner, 2026-12-02: "make sure you haven't created 5 windows, I only
// need 1 window with 5 tabs in it"): a second window's tabs move into the one window and it closes; the browser's first
// blank tab becomes the first site tab. A headless Chrome of the test's own (its windows are counted all the same).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import { findChrome, rmTmp } from './helpers/chrome.js'

const CHROME = findChrome()
Object.assign(process.env, { ADAL_NO_BROWSER_START: '1', ADAL_ROBOT_PROCESS: '1', ADAL_ROBOTS_WINDOW: '1', ADAL_ROBOTS_IN_APP: '1' })

test('at start: 1 window, 5 tabs — an extra window merged in, the first blank tab used', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const B = await import('../src/services/browser.js')
  const T = await import('../src/services/siteTabs.js')
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<body>${q.url}</body>`) })
  await new Promise(r => srv.listen(0, '0.0.0.0', r))
  const port = srv.address().port
  const mk = (key, n) => ({ key, name: key, start: `http://127.0.0.${n}:${port}/`, host: new RegExp(`^127\\.0\\.0\\.${n}$`), out: null })
  const saved = T.STANDING.splice(0, 5, mk('musaned', 2), mk('wafid', 3), mk('mofa', 4), mk('tasheer', 5), mk('lmis', 6))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-onewin-'))
  const pp = (await import('puppeteer-core')).default
  const b = await pp.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, args: ['--no-first-run', '--disable-gpu'] })
  t.after(async () => { T.STANDING.splice(0, 5, ...saved); await b.close().catch(() => {}); srv.close(); rmTmp(tmp) })
  // A second window, as an older start left it: one tab on Wafid.
  const c = await b.target().createCDPSession()
  await c.send('Target.createTarget', { url: `http://127.0.0.3:${port}/`, newWindow: true })
  await new Promise(r => setTimeout(r, 800))
  const count = async () => {
    const wins = new Set(), tabs = []
    for (const tg of b.targets().filter(x => x.type() === 'page')) { const r = await c.send('Browser.getWindowForTarget', { targetId: tg._targetId }); wins.add(r.windowId); tabs.push(tg.url()) }
    return { windows: wins.size, tabs }
  }
  assert.equal((await count()).windows, 2, 'two windows to begin with')
  assert.equal(await B.oneWindowOnly(b, { log: () => {} }), 1)
  await T.ensureSiteTabs(b, { log: () => {} })
  const end = await count()
  assert.equal(end.windows, 1, 'one window')
  assert.equal(end.tabs.length, 5, `exactly 5 tabs: ${end.tabs.join(', ')}`)
  for (const n of [2, 3, 4, 5, 6]) assert.ok(end.tabs.some(u => u.includes(`127.0.0.${n}`)), `site ${n} there`)
  assert.equal(await T.ensureSiteTabs(b, { log: () => {} }).then(x => x.length), 0, 'a second round opens none')
  assert.equal((await count()).windows, 1)
})

test('a Companion\'s browser driven from this PC: one window, its own 5 tabs too (never mixed with this PC\'s)', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const T = await import('../src/services/siteTabs.js')
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<body>${q.url}</body>`) })
  await new Promise(r => srv.listen(0, '0.0.0.0', r))
  const port = srv.address().port
  const mk = (key, n) => ({ key, name: key, start: `http://127.0.0.${n}:${port}/`, host: new RegExp(`^127\\.0\\.0\\.${n}$`), out: null })
  const saved = T.STANDING.splice(0, 5, mk('musaned', 2), mk('wafid', 3), mk('mofa', 4), mk('tasheer', 5), mk('lmis', 6))
  const pp = (await import('puppeteer-core')).default
  const tmps = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'adal-onewin-')))
  const [here, comp] = await Promise.all(tmps.map(d => pp.launch({ executablePath: CHROME, headless: true, userDataDir: d, args: ['--no-first-run', '--disable-gpu'] })))
  t.after(async () => { T.STANDING.splice(0, 5, ...saved); await here.close().catch(() => {}); await comp.close().catch(() => {}); srv.close(); tmps.forEach(rmTmp) })
  const c = await comp.target().createCDPSession()
  await c.send('Target.createTarget', { url: `http://127.0.0.4:${port}/`, newWindow: true })
  await new Promise(r => setTimeout(r, 800))
  // Both at once: neither round holds the other back.
  const [a, b] = await Promise.all([T.ensureSiteTabs(here, { log: () => {} }), T.companionSiteTabs(comp, { log: () => {} })])
  assert.equal(a.length, 5); assert.equal(b.length, 4, 'the Companion\'s Enjaz tab was already there')
  const wins = new Set(), tabs = []
  for (const tg of comp.targets().filter(x => x.type() === 'page')) { wins.add((await c.send('Browser.getWindowForTarget', { targetId: tg._targetId })).windowId); tabs.push(tg.url()) }
  assert.equal(wins.size, 1, 'one window on the Companion'); assert.equal(tabs.length, 5, tabs.join(', '))
  assert.equal(here.targets().filter(x => x.type() === 'page').length, 5)
  process.env.ADAL_COMPANION_SITE_TABS = '0'
  assert.deepEqual(await T.companionSiteTabs(comp), [])
  delete process.env.ADAL_COMPANION_SITE_TABS
})
