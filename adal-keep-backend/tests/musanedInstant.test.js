// Musaned "failing" on Adal Nuzla (2026-12-02): "Requesting main frame too early!", then a false "DESKTOP-10RD4GN went
// away", and a slow start. (1) browser.frameSafe: a frame call that meets it waits for the frame and tries that call
// once more; url() answers meanwhile. (2) remoteBrowsers.watchOver: a browser slow to answer on a PC that answers is not
// let go for a minute more. (3) robotsNudge: a copied queue change → this PC's robots look at once.
import test from 'node:test'
import assert from 'node:assert/strict'

const B = await import('../src/services/browser.js')
const RB = await import('../src/services/remoteBrowsers.js')
const N = await import('../src/services/robotsNudge.js')

const tooEarly = () => new Error('Requesting main frame too early!')

test('(1) frame calls wait for the frame and try once more; url() answers meanwhile; other errors as they are', async () => {
  let frameAt = Date.now() + 300, evals = 0
  const page = {
    mainFrame() { if (Date.now() < frameAt) throw tooEarly(); return {} },
    url() { if (Date.now() < frameAt) throw tooEarly(); return 'https://musaned.com.sa/login' },
    target: () => ({ url: () => 'https://musaned.com.sa/' }),
    async evaluate() { evals++; if (Date.now() < frameAt) throw tooEarly(); return 42 },
    async click() { throw new Error('No element found for selector: #x') },
  }
  B.frameSafe(page)
  assert.equal(page.url(), 'https://musaned.com.sa/', 'its own address while the frame is not there')
  assert.equal(await page.evaluate(() => 0), 42); assert.equal(evals, 2, 'that one call once more, no more')
  await assert.rejects(page.click('#x'), /No element/, 'any other error stands (no retry)')
  frameAt = Date.now() + 60e3
  await assert.rejects(page.evaluate(() => 0), /too early/, 'still not there after its wait: the error stands')
  const p2 = { mainFrame() { throw tooEarly() }, url: () => '', async evaluate() { throw tooEarly() } }
  process.env.ADAL_FRAME_SAFE = '0'
  B.frameSafe(p2)
  await assert.rejects(p2.evaluate(), /too early/)
  assert.equal(p2.__adalFrameSafe, undefined, 'off: untouched')
  delete process.env.ADAL_FRAME_SAFE
})

test('(2) a slow browser on a PC that answers: kept a minute more; a PC that does not answer: let go', async () => {
  const run = (answers) => new Promise((done) => {
    let cut = false
    const b = { connected: true, disconnect: async () => { cut = true; b.connected = false } }
    const t = RB.watchOver(b, { id: 'x', name: 'DESKTOP-10RD4GN' }, { everyMs: 40, misses: 3, ask: () => new Promise(() => {}), answers: async () => answers })
    setTimeout(() => { clearInterval(t); done(cut) }, 40 * 5.5)
  })
  assert.equal(await run(false), true, 'PC silent: let go after 3 misses')
  assert.equal(await run(true), false, 'PC answers: still kept')
  assert.equal(await RB.pcAnswers('no-such-pc'), false)
})

test('(3) a copied change of the queue: this PC\'s robots look at once; other tables or off: nothing', async () => {
  N._resetForTest()
  const asked = [], subs = []
  const node = { engine: { onChange: (f) => subs.push(f) } }
  assert.equal(N.startRobotsNudge({ node, ask: async (...a) => { asked.push(a) } }), true)
  subs[0]({ applied: ['profiles'] })
  subs[0]({ applied: ['automation_queue', 'tasks'] }); subs[0]({ applied: ['automation_queue'] })
  await new Promise(r => setTimeout(r, 300))
  assert.deepEqual(asked.map(a => a.slice(0, 2)), [['POST', '/robots/drain']], 'once, at once')
  N._resetForTest()
  assert.equal(N.startRobotsNudge({ node, ask: async () => {}, robotsHere: true }), false, 'robots in Adal Keep itself: not needed')
  process.env.ADAL_ROBOTS_NUDGE = '0'
  assert.equal(N.startRobotsNudge({ node, ask: async () => {} }), false)
  delete process.env.ADAL_ROBOTS_NUDGE
})
