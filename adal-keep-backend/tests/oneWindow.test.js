/**
 * oneWindow.test.js — the robots work in ONE browser window (the owner, 2026-11-27 / 2026-12-01): every run tab and
 * standing site tab is a tab of the robots' one window (browser.js newRunTab, ADAL_ONE_WINDOW), also when the browser
 * brought tabs back at its start. Real headless Chrome; its windows counted through Chrome's own Browser.getWindowForTarget.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { findChrome, rmTmp } from './helpers/chrome.js'

const CHROME = findChrome()
// The Windows path (an out-of-sight window), in a headless Chrome: nothing is shown.
process.env.ADAL_SHOW_WINDOWS = '1'
process.env.ADAL_HIDDEN_AGENTS = '1'

async function windowsOf(b) {
  const cdp = await b.target().createCDPSession(), ids = new Set()
  for (const p of await b.pages()) { const r = await cdp.send('Browser.getWindowForTarget', { targetId: p.target()._targetId }).catch(() => null); if (r) ids.add(r.windowId) }
  return ids.size
}

test('every robot tab in one window; off: a window each', { skip: !CHROME && 'no Chrome', timeout: 90000 }, async () => {
  const pp = (await import('puppeteer-core')).default
  const br = await import('../src/services/browser.js')
  for (const on of [true, false]) {
    process.env.ADAL_ONE_WINDOW = on ? '' : '0'
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-onewin-'))
    const b = await pp.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, args: ['--no-first-run', '--disable-gpu'] })
    try {
      await (await b.pages())[0].goto('data:text/html,a tab brought back at the start')
      for (let i = 0; i < 4; i++) await br.newRunTab(b, null, { quiet: true })
      const tabs = (await b.pages()).length, wins = await windowsOf(b)
      if (on) { assert.equal(wins, 1, `${tabs} tabs in ${wins} windows`); assert.ok(tabs >= 5) }
      else assert.ok(wins >= 4, `off: ${wins} windows`)
    } finally { await b.close().catch(() => {}); rmTmp(tmp) }
  }
  delete process.env.ADAL_ONE_WINDOW
})
