// Tasheer with a person's help in the robot window (tasheer.captchaByNotice): the person types the picture's letters
// straight into the page's box — the robot sees them and presses LOGIN, once; the notification's own way still works;
// nothing typed: nothing pressed. The robot never reads or types the picture itself. A stand-in page, headless Chrome.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { findChrome, rmTmp } from './helpers/chrome.js'

const CHROME = findChrome()
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGQAAAAoCAYAAAAIeF9DAAAAMklEQVR42u3BAQ0AAADCoPdPbQ8HFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAeDdAAAEJ6QxMAAAAAElFTkSuQmCC'
const HTML = `<form onsubmit="return false"><input name="user" value="agent"><input type="password" value="x">
  <img id="captchaImg" src="${PNG}" width="100" height="40"><input name="captcha" placeholder="captcha">
  <button type="button" onclick="window.pressed=(window.pressed||0)+1">LOGIN</button></form>`

test('typed in the window → LOGIN pressed once; by the notification → as before; nothing typed → nothing', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const T = await import('../src/services/tasheer.js')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-tasheer-'))
  const pp = (await import('puppeteer-core')).default
  const b = await pp.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, args: ['--no-first-run', '--disable-gpu'] })
  t.after(async () => { await b.close().catch(() => {}); rmTmp(tmp) })
  const fresh = async () => { const p = await b.newPage(); p.__adalTasheerMock = true; await p.setContent(HTML); return p }
  const ctx = (onAsk) => ({ runId: null, logs: [], askCaptcha: onAsk, forgetCaptcha: () => {} })

  // 1. The person types into the box in the robot window.
  let p = await fresh(), asked = 0
  setTimeout(() => p.type('input[name="captcha"]', 'K7PQ2'), 800)
  assert.equal(await T.captchaByNotice(p, ctx(() => { asked++ }), { waitMs: 20000 }), 'typed')
  assert.equal(await p.evaluate(() => window.pressed), 1, 'LOGIN pressed once')
  assert.equal(asked, 1, 'the notification was asked too (either way works)')

  // 2. The notification's way: the robot types what the person answered there.
  p = await fresh()
  assert.equal(await T.captchaByNotice(p, ctx((pic, answer) => setTimeout(() => answer('AB12C'), 500)), { waitMs: 20000 }), 'typed')
  assert.equal(await p.$eval('input[name="captcha"]', e => e.value), 'AB12C')
  await new Promise(r => setTimeout(r, 3500))
  assert.equal(await p.evaluate(() => window.pressed), 1, 'pressed once, not again by the window watch')

  // 3. Nobody types: nothing pressed, ends at its time.
  p = await fresh()
  assert.equal(await T.captchaByNotice(p, ctx(() => {}), { waitMs: 4000 }), 'expired')
  assert.equal(await p.evaluate(() => window.pressed || 0), 0)

  // Off: the window's letters are not looked at.
  process.env.ADAL_TASHEER_IN_WINDOW = '0'
  p = await fresh()
  setTimeout(() => p.type('input[name="captcha"]', 'K7PQ2'), 500)
  assert.equal(await T.captchaByNotice(p, ctx(() => {}), { waitMs: 4000 }), 'expired')
  delete process.env.ADAL_TASHEER_IN_WINDOW
})
