// adal-companion says whether its own Adal Robots are up (2026-12-03); the main PC keeps it, and never drives that
// PC's browser for a run while they are (worker.runJob hands it to them).
import test from 'node:test'
import assert from 'node:assert/strict'

const RB = await import('../src/services/remoteBrowsers.js')

test('robots up as announced (true / false / not said by an older adal-companion), and only while fresh', () => {
  const reg = (id, robots) => RB.registerDevice({ id, name: 'Office PC' }, '192.168.1.15', { token: 't'.repeat(20), name: `PC-${id}`, port: 47810, ...(robots === undefined ? {} : { robots }) })
  reg('up', true); reg('down', false); reg('old')
  assert.equal(RB.robotsUpOn('up'), true)
  assert.equal(RB.robotsUpOn('down'), false)
  assert.equal(RB.robotsUpOn('old'), false, 'not said: as before (it may be driven)')
  assert.equal(RB.robotsUpOn('up', Date.now() + 4 * 60e3), false, 'an announcement older than 3 minutes counts no more')
  assert.equal(RB.robotsUpOn('nobody'), false)
})
