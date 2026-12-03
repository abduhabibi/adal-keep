// "make the musaned able to scroll to the bottom" (2026-12-03): in the visible robot window a tab's page takes the
// window's own size — no 1366×900 pin — so a tall page scrolls to its very bottom in a window shorter than 900.
// Headless Chrome in a 1024×600 window.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { findChrome, rmTmp } from './helpers/chrome.js'

const CHROME = findChrome()
Object.assign(process.env, { ADAL_NO_BROWSER_START: '1', ADAL_ROBOT_PROCESS: '1', ADAL_ROBOTS_WINDOW: '1', ADAL_ROBOTS_IN_APP: '1' })

test('a run or site tab in the robot window: the window\'s height, scrolls to the bottom; off: pinned at 900 as before', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const T = await import('../src/services/tabManager.js')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-fit-'))
  const pp = (await import('puppeteer-core')).default
  const b = await pp.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, defaultViewport: null, args: ['--no-first-run', '--disable-gpu', '--window-size=1024,600'] })
  t.after(async () => { await b.close().catch(() => {}); rmTmp(tmp) })
  const tall = '<body style="margin:0"><div style="height:5000px">Musaned</div><p id="end">the bottom</p></body>'
  const look = async (p) => p.evaluate(() => { window.scrollTo(0, 1e9); const e = document.getElementById('end').getBoundingClientRect(); return { h: innerHeight, bottomSeen: e.bottom <= innerHeight + 1 && e.top >= 0, sy: scrollY } })

  const p = await b.newPage(); await p.setContent(tall)
  await T.setupTab(p, { runId: 1 })
  const fit = await look(p)
  assert.ok(fit.h < 900, `the window's own height (${fit.h}), not 900`)
  assert.equal(fit.bottomSeen, true, 'scrolled to the very bottom: its last line on the screen')

  process.env.ADAL_FIT_SCREEN = '0'
  const q = await b.newPage(); await q.setContent(tall)
  await T.setupTab(q, { runId: 2 })
  assert.equal((await look(q)).h, 900, 'off: pinned at 1366×900 as before')
  delete process.env.ADAL_FIT_SCREEN
})
