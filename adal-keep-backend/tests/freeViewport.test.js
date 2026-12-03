// 2026-12-03, Yusra's PC (1280×672 screen): the Musaned tab read 1920×878 in her 1280×585 window while the other tabs
// read 1280×585 — the pre-check's CONTINUE below her screen. An override another connection set (and still holds) is
// taken away when the tab is adopted: a site-tab round, a run taking the tab (setupTab). Headless Chrome of its own.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { findChrome, rmTmp } from './helpers/chrome.js'

const CHROME = findChrome()
Object.assign(process.env, { ADAL_NO_BROWSER_START: '1', ADAL_ROBOT_PROCESS: '1', ADAL_ROBOTS_WINDOW: '1', ADAL_ROBOTS_IN_APP: '1' })

test('a tab left at 1920×878 by an earlier connection takes its window\'s size again when adopted', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const B = await import('../src/services/browser.js')
  const pp = (await import('puppeteer-core')).default
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-viewport-'))
  const b = await pp.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, args: ['--no-first-run', '--disable-gpu', '--window-size=1280,672'], defaultViewport: null })
  t.after(async () => { await b.close().catch(() => {}); rmTmp(tmp) })
  const [p] = await b.pages()
  await p.goto('data:text/html,<p>Musaned')
  const size = () => p.evaluate(() => `${innerWidth}×${innerHeight}`)
  const own = await size()
  // An earlier program (still connected) pinned the tab.
  const earlier = await pp.connect({ browserWSEndpoint: b.wsEndpoint(), defaultViewport: null })
  t.after(() => earlier.disconnect())
  const c = await (await earlier.pages())[0].createCDPSession()
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 878, deviceScaleFactor: 1, mobile: false })
  assert.equal(await size(), '1920×878')
  // This program adopts it (a site-tab round at the start: freeViewports; a run taking it: setupTab).
  const now = await pp.connect({ browserWSEndpoint: b.wsEndpoint(), defaultViewport: null })
  t.after(() => now.disconnect())
  assert.equal(await B.freeViewports(now), 1)
  await new Promise(r => setTimeout(r, 200))
  assert.equal(await size(), own, 'its window\'s own size again')
  // A run taking the tab (setupTab in the visible window) never pins it again.
  const T = await import('../src/services/tabManager.js')
  const tab = (await now.pages())[0]
  await T.setupTab(tab).catch(() => {})
  await new Promise(r => setTimeout(r, 200))
  assert.equal(await size(), own)
})
