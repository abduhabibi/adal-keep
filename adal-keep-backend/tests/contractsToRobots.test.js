// "Check now" on Musaned goes to Adal Robots, where the robot browser is (Yusra's server.log, 2026-12-03: "[contracts]
// check now failed: The robots work in Adal Robots now …"): the contracts routes are passed on; their progress is
// answered here when Adal Robots is off; nothing else of /contracts is passed.
import test from 'node:test'
import assert from 'node:assert/strict'
const L = await import('../src/services/robotsLink.js')

test('the contracts check: to Adal Robots; its progress here when it is off', () => {
  for (const p of ['/contracts/scan', '/contracts/check', '/contracts/cancel']) assert.ok(L.passedTo('POST', p), p)
  assert.equal(L.passedTo('GET', '/contracts/check')?.[2], true, 'progress: answered here when Adal Robots is off')
  assert.equal(L.passedTo('POST', '/contracts/scan')?.[2], false, 'Check now: never the old in-app path')
  assert.equal(L.passedTo('POST', '/contracts/other'), null)
  assert.equal(L.passedTo('POST', '/selection-check/hello'), null, 'the PCs\' turns stay with this server')
})
