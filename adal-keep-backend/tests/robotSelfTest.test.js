// The robots' self-test run (robotSelfTest.js): its tab, a page read only, held, "done" with where it ran — and FAIL
// when another program closes its tab meanwhile (what DESKTOP-10RD4GN's robots did on 2026-12-02). Headless Chrome.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import { findChrome, rmTmp } from './helpers/chrome.js'

const CHROME = findChrome()

test('self-test: held untouched → done on this PC; its tab closed by another → failed, said why', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const S = await import('../src/services/robotSelfTest.js')
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Search slip</title><form><input name=passport></form>') })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${srv.address().port}/en/search-slip/`
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-selftest-'))
  const pp = (await import('puppeteer-core')).default
  const b = await pp.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, args: ['--no-first-run', '--disable-gpu'] })
  t.after(async () => { await b.close().catch(() => {}); srv.close(); rmTmp(tmp) })
  const page = await b.newPage(); await page.evaluate(() => { window.name = 'adal-run-5' })
  const lines = []
  const r = await S.selfTestRun(page, { runId: 5, holdMs: 3000, url, log: async (l, m) => { lines.push(m) } })
  assert.equal(r.ok, true); assert.equal(r.done, true)
  assert.match(r.reason, new RegExp(`Self-test passed on ${(process.env.ADAL_PC_NAME || os.hostname()).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  assert.ok(lines.some(m => /working on /.test(m)) && lines.some(m => /its own tab: adal-run-5/.test(m)) && lines.some(m => /read only/.test(m)))
  assert.equal(await page.$eval('input', e => e.value), '', 'nothing typed')
  // Another program closes its tab: FAIL, with why.
  const page2 = await b.newPage()
  setTimeout(() => page2.close().catch(() => {}), 1500)
  const r2 = await S.selfTestRun(page2, { runId: 6, holdMs: 8000, url, log: async () => {} })
  assert.equal(r2.ok, false); assert.match(r2.error, /closed|stopped answering/)
})
