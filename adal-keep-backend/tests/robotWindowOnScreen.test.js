// A robot browser an older Adal Robots started out of sight (-32000,-32000): its windows come onto the screen,
// minimized, with no restart and no tab lost (2026-12-02, DESKTOP-1ACAO6S). Headless Chrome of the test's own.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { findChrome, rmTmp } from './helpers/chrome.js'

const CHROME = findChrome()
process.env.ADAL_NO_BROWSER_START = '1'
const B = await import('../src/services/browser.js')

test('off the screen, told apart', () => {
  assert.equal(B.offScreen({ left: -32000, top: -32000, windowState: 'normal' }), true)
  assert.equal(B.offScreen({ left: 40, top: 20, windowState: 'normal' }), false)
  assert.equal(B.offScreen({ left: -32000, top: -32000, windowState: 'minimized' }), false, 'already on the taskbar')
})

test('the old browser\'s off-screen window comes onto the screen, minimized; its tabs stay', { skip: !CHROME && 'no Chrome', timeout: 30000 }, async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-onscreen-'))
  const pp = (await import('puppeteer-core')).default
  const b = await pp.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, args: ['--no-first-run', '--disable-gpu', '--window-position=-32000,-32000', '--window-size=1366,900'] })
  t.after(async () => { await b.close().catch(() => {}); rmTmp(tmp) })
  const p = await b.newPage(); await p.goto('data:text/html,<p>a site tab</p>')
  const c = await b.target().createCDPSession()
  const { windowId } = await c.send('Browser.getWindowForTarget', { targetId: p.target()._targetId })
  await c.send('Browser.setWindowBounds', { windowId, bounds: { left: -32000, top: -32000 } })
  assert.equal(B.offScreen((await c.send('Browser.getWindowBounds', { windowId })).bounds), true, 'out of sight first')
  const lines = []
  assert.ok(await B.bringOnScreen(b, { log: (m) => lines.push(m) }) >= 1)
  const after = (await c.send('Browser.getWindowBounds', { windowId })).bounds
  assert.equal(B.offScreen(after), false, JSON.stringify(after))
  assert.match(lines[0], /the robot window is on this PC's screen \(minimized\)/)
  assert.equal(p.isClosed(), false); assert.match(await p.evaluate(() => document.body.innerText), /a site tab/, 'its tab is still there')
  assert.equal(await B.bringOnScreen(b, { log: (m) => lines.push(m) }), 0, 'a second look moves nothing')
})
