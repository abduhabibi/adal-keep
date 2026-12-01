/**
 * siteTabs.test.js — the five standing site tabs (siteTabs.js): one each opened, a second round opens none (also while
 * one is still loading on a slow line), a signed-out one says "sign in needed", one tab a site (extras close; a person's
 * typing is never closed), and a short memory closes only spare tabs. Mock sites on 127.0.0.x, real headless Chrome.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import { findChrome, rmTmp } from './helpers/chrome.js'

const CHROME = findChrome()

test('standing tabs: open, adopt, one a site, sign in needed, memory', { skip: !CHROME && 'no Chrome', timeout: 110000 }, async () => {
  const T = await import('../src/services/siteTabs.js')
  const page = (q, r) => { r.setHeader('content-type', 'text/html'); r.end(`<body>${q.url} a mock page with some text</body>`) }
  const srv = http.createServer((q, r) => q.url.startsWith('/slow') ? setTimeout(() => page(q, r), 8000) : page(q, r))   // LMIS: a slow line
  await new Promise(r => srv.listen(0, '0.0.0.0', r))
  const port = srv.address().port
  const mk = (key, n, out, p = '/') => ({ key, name: key, start: `http://127.0.0.${n}:${port}${p}`, host: new RegExp(`^127\\.0\\.0\\.${n}$`), out })
  const saved = T.STANDING.splice(0, 5, mk('musaned', 2, /\/(login|auth)\b/i, '/login'), mk('wafid', 3, null), mk('mofa', 4, /\/account\/login/i), mk('tasheer', 5, /\/login/i), mk('lmis', 6, /\/(auth|login)/i, '/slow'))
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-sitetabs-'))
  const pp = (await import('puppeteer-core')).default
  const b = await pp.launch({ executablePath: CHROME, headless: true, userDataDir: tmp, args: ['--no-first-run', '--disable-gpu'] })
  try {
    const first = T.ensureSiteTabs(b, { log: () => {} })         // LMIS answers after 8 s: still loading meanwhile
    await new Promise(r => setTimeout(r, 300))
    // (A busy PC: the first round is still opening its tabs — a round meanwhile opens none, never a second of a site.)
    assert.deepEqual(await T.ensureSiteTabs(b, { log: () => {} }), [], 'a round while one is going opens none')
    assert.deepEqual((await first).sort(), ['lmis', 'mofa', 'musaned', 'tasheer', 'wafid'])
    assert.deepEqual(await T.ensureSiteTabs(b, { log: () => {} }), [], 'a second round opens none')
    // A site whose standing tab is loading again (slow line, nothing shown yet) is counted: not opened twice.
    const lmisTab = (await b.pages()).find(p => p.url().includes('127.0.0.6'))
    lmisTab.goto(`http://127.0.0.6:${port}/slow`).catch(() => {})
    await new Promise(r => setTimeout(r, 300))
    assert.deepEqual(await T.ensureSiteTabs(b, { log: () => {} }), [], 'the loading one counted')
    const st = Object.fromEntries((await T.siteTabsNow({ browser: b })).map(s => [s.key, s.state]))
    assert.equal(st.musaned, 'sign-in-needed'); assert.equal(st.wafid, 'standby'); assert.equal(st.mofa, 'standby')
    // Four Wafid tabs, one with a person's typing: one stays, and the typed one.
    const extra = async (u) => { const p = await b.newPage(); await p.goto(u).catch(() => {}); return p }
    await extra(`http://127.0.0.3:${port}/a`); await extra(`http://127.0.0.3:${port}/b`); const typed = await extra(`http://127.0.0.3:${port}/form`)
    await typed.evaluate(() => { const i = document.createElement('input'); document.body.append(i); i.value = 'typed by a person' })
    await T.oneTabPerSite(b, { log: () => {} })
    const wafid = (await b.pages()).filter(p => p.url().includes('127.0.0.3')).map(p => new URL(p.url()).pathname)
    assert.equal(wafid.length, 2); assert.ok(wafid.includes('/form'))
    // Short of memory: only spare tabs go (a blank one), the standing ones stay.
    await b.newPage()
    const before = (await b.pages()).length
    const r = await T.shrinkBrowser(b)
    assert.ok(r.closed >= 1 && (await b.pages()).length < before)
    assert.ok((await b.pages()).some(p => p.url().includes('127.0.0.4')), 'Enjaz stays')
  } finally { await b.close().catch(() => {}); rmTmp(tmp); srv.closeAllConnections?.(); srv.close(); T.STANDING.splice(0, 5, ...saved) }
})
