// "Open the robot window" (the owner, 2026-12-01: no browser inside Adal Keep): one way in, the button's
// POST /automations/robot-window (the server picks the PC); nothing else brings a window forward.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'

test('robot window: one route opens it, the label route only reads, the button calls the one route', () => {
  const routes = fs.readFileSync(new URL('../src/routes/automations.js', import.meta.url), 'utf8')
  assert.match(routes, /router\.post\('\/automations\/robot-window'/)
  assert.match(routes, /router\.get\('\/automations\/:id\/robot-window'/)
  assert.doesNotMatch(routes, /router\.post\('\/automations\/:id\/robot-window'/, 'the old per-run route is gone')
  const main = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8')
  assert.match(main, /\/api\/app\/no-inner-browser.*ADAL_NO_INNER_BROWSER !== '0'/)
  const btn = fs.readFileSync(new URL('../../adal-keep-frontend/src/components/RobotWindow.jsx', import.meta.url), 'utf8')
  assert.match(btn, /api\.post\('\/automations\/robot-window', \{ run_id/)
  assert.doesNotMatch(btn, /api\.post\(`\/automations\/\$\{runId\}/, 'no fallback to the old route')
})
