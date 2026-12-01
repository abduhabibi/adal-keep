/**
 * robotGuard.test.js — 2026-11-25: a robot tab ("[NUZLA]", about:blank) held 98 % of a core of a 2-core PC for hours,
 * also after the server was updated and started again. No robot tab may do that: services/robotGuard.js.
 * A headless Chrome of the test's own. The processor is measured with the system's own counters. Skipped without Chrome.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { findChrome, rmTmp } from './helpers/chrome.js'
import net from 'net'
import http from 'http'
import { spawn } from 'child_process'

const CHROME = findChrome()
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-guard-'))
process.env.ADAL_NO_BROWSER_START = '1'
process.env.BRAVE_CDP_URL = 'http://127.0.0.1:9'
process.env.SECRETS_PATH = path.join(tmp, 'secrets.enc')
process.env.ACCOUNT_VAULT_KEY = path.join(tmp, 'vault.key')
process.env.ADAL_SPACES_FILE = path.join(tmp, 'spaces.json')
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)) }) })
const HOT = 0.3   // (this PC may be busy with other work while the test runs; 0.6 live)
const G = await import('../src/services/robotGuard.js')

test('what is done with a hot tab: never closed while something is in it', () => {
  const hot = { hotMs: 60000, url: 'https://x.sa/', ours: true, held: false, level: 0 }
  assert.equal(G.decide({ ...hot, hotMs: 40000 }), 'none', 'a minute first')
  assert.equal(G.decide({ ...hot, progressing: true }), 'none', 'a run that goes on is left')
  assert.equal(G.decide({ ...hot, ours: false }), 'priority', 'a person\'s own tab is not touched')
  assert.deepEqual([0, 1, 2, 3].map(level => G.decide({ ...hot, level })), ['end', 'reload', 'empty', 'close'])
  assert.equal(G.decide({ ...hot, url: 'about:blank' }), 'close')
  assert.equal(G.decide({ ...hot, url: 'about:blank', only: true }), 'end', 'the last tab stays: the browser would close')
  for (let level = 0; level < 9; level++) for (const url of ['https://x.sa/', 'about:blank']) for (const stuck of [true, false]) {
    assert.ok(['end', 'slow', 'priority'].includes(G.decide({ ...hot, held: true, level, url, stuck })), 'something in it: never loaded again, emptied or closed')
  }
  assert.equal(G.decide({ ...hot, held: true, level: 1, watched: true }), 'priority', 'never slowed under a person\'s hand')
  assert.equal(G.isOrphan({ url: 'about:blank', title: '[NUZLA]' }), true)
  assert.equal(G.isOrphan({ url: 'about:blank', title: '[NUZLA]', owned: true }), false)
  assert.equal(G.isOrphan({ url: 'about:blank', title: '' }), false)
})

// The label as ce98582 had it, on a page with no title.
const OLD_LABEL = (label) => {
  window.__adalLabel = label
  const mark = () => { const t = document.title || ''; const want = `[${window.__adalLabel}] ` + t.replace(/^\[[^\]]*\]\s*/, ''); if (t !== want) document.title = want }
  mark()
  window.__adalLabelObs = new MutationObserver(mark)
  window.__adalLabelObs.observe(document.head, { subtree: true, childList: true, characterData: true })
  setTimeout(() => { document.title = '' }, 30)
}
const BUSY = () => { setInterval(() => { const e = performance.now() + 120; while (performance.now() < e); }, 1) }

// Real tabs and real acts (end its script, slow, load again, empty, close, priority) — what each page process and tab
// uses is given by the test (guardLook's measure): the same answer whatever else this PC does; time moves by `now`.
test('in a real browser', { skip: !CHROME && 'no Chrome', timeout: 60000 }, async (t) => {
  const PAGE = '<html><head></head><body><form><input name="a"><button>Save</button></form></body></html>'
  const site = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(/empty/.test(q.url) ? '<html><head></head><body>list</body></html>' : PAGE) })
  await new Promise(r => site.listen(0, '127.0.0.1', r))
  const U = (p) => `http://127.0.0.1:${site.address().port}/${p}`
  const cdp = await freePort()
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${cdp}`, `--user-data-dir=${path.join(tmp, 'profile')}`, '--no-first-run', '--disable-gpu', 'about:blank'], { stdio: 'ignore' })
  const puppeteer = (await import('puppeteer-core')).default
  const connect = async () => { for (let i = 0; i < 60; i++) { const b = await puppeteer.connect({ browserURL: `http://127.0.0.1:${cdp}`, defaultViewport: null }).catch(() => null); if (b) return b; await sleep(250) } }
  let browser = await connect()
  t.after(async () => { try { browser?.disconnect() } catch {}; chrome.kill('SIGKILL'); site.close(); await sleep(300); rmTmp(tmp) })
  const { setupTab } = await import('../src/services/tabManager.js')
  // automation_queue of the test: the rows the guard asks about.
  const rows = {}, notes = []
  const db = () => ({ where: (k, id) => ({ first: async () => rows[id] || null, update: async (o) => { notes.push({ id, ...o }); if (rows[id]) Object.assign(rows[id], o) } }) })
  // The measurements: every page process fully busy while some tab is hot; `hot` names the tabs that are, by target id
  // (null: it answers nothing) — never by asking the browser for its pages (a looping tab would hold that).
  let clock = Date.now(), hot = new Map()
  const idOf = (p) => { try { return p.target()._targetId } catch { return '' } }
  const measure = {
    cpu: async (cdp) => new Map(((await cdp.send('SystemInfo.getProcessInfo')).processInfo || []).filter(p => p.type === 'renderer').map(p => [p.id, hot.size ? clock / 1000 : 0])),
    busy: async (page) => (hot.has(idOf(page)) ? hot.get(idOf(page)) : 0),
  }
  const look = (o = {}) => G.guardLook(browser, db, { now: clock, hotFor: 1000, orphanMs: 1e9, hotAt: HOT, measure, ...o })
  // A first look, then n more, each 1.5 s later on the guard's clock (no waiting).
  const looks = async (n = 1) => { const all = []; await look({ hotFor: 0 }); for (let i = 0; i < n; i++) { clock += 1500; all.push(...await look()) } return all }
  const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))])
  // How many ticks a page's own timer makes in 600 ms (BUSY counts them): measured on the page, not the PC.
  const TICKING = () => { window.__ticks = 0; setInterval(() => { window.__ticks++ }, 10) }
  // (1.2 s: a whole slowed cycle — its scripts paused 0.8 s of every second.)
  const ticks = async (p) => { const a = await p.evaluate(() => window.__ticks); await sleep(1200); return (await p.evaluate(() => window.__ticks)) - a }

  await t.test('the label on a page with no title (old code) is stopped; a form a person waits on keeps what was typed', { timeout: 15000 }, async () => {
    G._resetGuardForTest(); hot = new Map()
    rows[7] = { id: 7, status: 'paused', pause_reason: 'awaiting-human-save', log: '[]' }
    const p = await browser.newPage(); await p.goto(U('form')); await setupTab(p, { runId: 7 })
    await p.type('input', 'her name')
    await p.evaluate(OLD_LABEL, 'NUZLA')
    hot.set(idOf(p), 1)
    const did = await looks(1)
    assert.deepEqual(did.map(d => d.act), ['end'])
    assert.equal(await within(p.evaluate(() => document.querySelector('input').value), 3000), 'her name', 'it answers again, the typing kept')
    await p.close()
  })

  await t.test('a busy page with a form: ended first, then slowed, never closed; full speed when a person opens it', { timeout: 15000 }, async () => {
    G._resetGuardForTest(); hot = new Map()
    const p = await browser.newPage(); await p.goto(U('form')); await setupTab(p, { runId: 7 })
    await p.type('input', 'her name')
    await p.evaluate(TICKING)
    const before = await ticks(p)
    hot.set(idOf(p), 1)
    const did = await looks(2)
    assert.deepEqual(did.map(d => d.act), ['end', 'slow'])
    const slowed = await ticks(p)
    console.log(`a page's own timer, a form open: ${before} ticks in 1.2 s → ${slowed} slowed`)
    assert.ok(slowed < before * 0.6, `${before} → ${slowed}`)
    assert.equal(await p.evaluate(() => document.querySelector('input').value), 'her name', 'it still answers')
    assert.match(notes.at(-1).log, /slowed down until somebody opens it/, 'said in its run\'s log')
    assert.ok(p.__adalWake)
    await p.__adalWake('test')
    await sleep(300)
    const woken = await ticks(p)
    assert.ok(woken > slowed * 1.5, `full speed again (${slowed} → ${woken})`)
    assert.equal(p.isClosed(), false)
    await p.close()
  })

  await t.test('nothing in it: ended, loaded again, emptied', { timeout: 15000 }, async () => {
    G._resetGuardForTest(); hot = new Map()
    const p = await browser.newPage(); await setupTab(p, { runId: 8 })
    await p.goto(U('empty'))
    hot.set(idOf(p), 1)
    const did = await looks(3)
    assert.deepEqual(did.map(d => d.act), ['end', 'reload', 'empty'])
    assert.equal(p.url(), 'about:blank')
    await p.close().catch(() => {})
  })

  await t.test('a running run that goes on is left alone', { timeout: 15000 }, async () => {
    G._resetGuardForTest(); hot = new Map()
    rows[9] = { id: 9, status: 'running', log: JSON.stringify([{ ts: Date.now(), msg: 'a step' }]) }
    const p = await browser.newPage(); await p.goto(U('empty')); await setupTab(p, { runId: 9 })
    hot.set(idOf(p), 1)
    assert.deepEqual(await looks(2), [])
    await p.close()
  })

  await t.test('the server starts again: the tab still looping from before is closed at once, nothing else is', { timeout: 15000 }, async () => {
    const b0 = browser
    const bad = await b0.newPage(); await bad.evaluate(OLD_LABEL, 'NUZLA')
    const form = await b0.newPage(); await form.goto(U('form')); await form.type('input', 'kept'); await form.evaluate(() => { window.name = 'adal-run-7' })
    await b0.newPage()                        // an empty tab with no label: not ours to close
    await sleep(300)
    b0.disconnect(); await sleep(300)
    browser = await connect()
    G._resetGuardForTest(); hot = new Map()
    const did = await G.guardLook(browser, db, { atStart: true, measure })
    assert.deepEqual(did.map(d => [d.act, d.title]), [['orphan', '[NUZLA]']])
    const left = await browser.pages()
    assert.ok(left.length >= 3)
    const f = await Promise.all(left.map(p => within(p.evaluate(() => document.querySelector('input')?.value || '').catch(() => ''), 3000)))
    assert.ok(f.includes('kept'), 'the open form is there')
  })

  await t.test('a tab from before a restart that answers nothing and may hold a form: kept, after everything else', { timeout: 15000 }, async () => {
    const p = await browser.newPage(); await p.goto(U('form')); await p.type('input', 'kept too'); await p.evaluate(OLD_LABEL, 'NUZLA')
    const id = p.target()._targetId
    await sleep(300)
    browser.disconnect(); await sleep(300)
    browser = await connect()
    G._resetGuardForTest()
    hot = new Map([[id, null]])               // it answers nothing
    const did = await looks(1)
    assert.deepEqual(did.map(d => d.act), ['priority'])
    const { targetInfos } = await (await browser.target().createCDPSession()).send('Target.getTargets')
    assert.ok(targetInfos.some(x => x.targetId === id), 'never closed')
    if (process.platform === 'linux') {
      const c = await browser.target().createCDPSession()
      const pids = (await c.send('SystemInfo.getProcessInfo')).processInfo.filter(x => x.type === 'renderer').map(x => x.id)
      assert.ok(pids.some(x => { try { return os.getPriority(x) === 19 } catch { return false } }), 'its process comes last')
    }
    await (await browser.target().createCDPSession()).send('Target.closeTarget', { targetId: id })
  })

  await t.test('too many tabs: the oldest of finished runs go, one with a form stays', { timeout: 15000 }, async () => {
    G._resetGuardForTest(); hot = new Map()
    rows[20] = { id: 20, status: 'done', log: '[]' }
    const mine = []
    for (let i = 0; i < 4; i++) { const p = await browser.newPage(); await p.goto(U(i === 1 ? 'form' : 'empty')); if (i === 1) await p.type('input', 'x'); await setupTab(p, { runId: 20 }); await p.evaluate(() => { window.name = 'adal-run-20' }); mine.push(p) }
    const open = (await browser.pages()).length
    const did = await G.guardLook(browser, db, { maxTabs: open - 2, orphanMs: 1e9, measure })
    assert.equal(did.filter(d => d.act === 'over').length, 2)
    await sleep(300)
    assert.equal(mine[1].isClosed(), false, 'the form stays')
    for (const p of mine) await p.close().catch(() => {})
  })

  await t.test('what the guard itself costs (this program\'s own processor, a look with 8 tabs)', { timeout: 15000 }, async () => {
    G._resetGuardForTest(); hot = new Map()
    const pages = []
    for (let i = 0; i < 8; i++) { const p = await browser.newPage(); await p.goto(U('empty')); pages.push(p) }
    const n0 = process.cpuUsage()
    for (let i = 0; i < 20; i++) await G.guardLook(browser, db)
    const n = process.cpuUsage(n0)
    const perLook = (n.user + n.system) / 1e3 / 20
    console.log(`the guard: ${perLook.toFixed(1)} ms of this program's processor a look; one look in 20 s = ${(perLook / 20000 * 100).toFixed(3)} % of a core`)
    assert.ok(perLook / 20000 < 0.005, 'under 0.5 % of a core')
    for (const p of pages) await p.close().catch(() => {})
  })
})
