// "Open the robot window" (the owner, 2026-12-01: no browser inside Adal Keep): the run's own window, on a
// person's click only. Here: no window to show (Linux, or a run with no tab) is said plainly and opens nothing.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'

test('robot window: a run without a tab, or a PC without windows, opens nothing and says so', async () => {
  const W = await import('../src/services/watchRobots.js')
  const r = await W.showRunWindow(999999)
  assert.equal(r.ok, false)
  assert.match(r.why, /No robot window on this PC|This run has no window now/)
  assert.ok(r.pc)
  assert.equal(W.watchingNow(), false, 'nothing was brought on screen')
})

test('robot window: the routes exist, and nothing calls it but the button', () => {
  const routes = fs.readFileSync(new URL('../src/routes/automations.js', import.meta.url), 'utf8')
  assert.match(routes, /router\.post\('\/automations\/:id\/robot-window'/)
  assert.match(routes, /router\.get\('\/automations\/:id\/robot-window'/)
  const main = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
  assert.match(main, /\/api\/app\/no-inner-browser.*ADAL_NO_INNER_BROWSER !== '0'/)
  // Only a click: no timer or background job asks for the window.
  for (const f of fs.readdirSync(new URL('../src/services/', import.meta.url))) {
    if (!f.endsWith('.js') || f === 'watchRobots.js') continue
    assert.doesNotMatch(fs.readFileSync(new URL(`../src/services/${f}`, import.meta.url), 'utf8'), /showRunWindow/, f)
  }
})
