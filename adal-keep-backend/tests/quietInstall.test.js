// Updates install at night, or once nobody has typed or saved for 10 minutes (services/quietInstall.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { quietMoment, notePerson, _setLastPerson, QUIET_MS } from '../src/services/quietInstall.js'

const at = (h, m = 0) => new Date(2026, 11, 3, h, m).getTime()
const req = (method, path) => notePerson({ method, path }, {}, () => {})

test('day: waits while someone saves; installs after 10 quiet minutes; night: at once', () => {
  _setLastPerson(0)
  const noon = at(12)
  assert.equal(quietMoment(noon).ok, true, 'nobody worked yet today')
  _setLastPerson(noon - 3 * 60_000)
  assert.deepEqual(quietMoment(noon), { ok: false, why: 'someone worked 3 min ago' })
  assert.equal(quietMoment(noon - 3 * 60_000 + QUIET_MS).ok, true)
  _setLastPerson(at(2) - 60_000)
  assert.deepEqual(quietMoment(at(2)), { ok: true, why: 'night' })
  _setLastPerson(at(5, 30) - 60_000)
  assert.equal(quietMoment(at(5, 30)).ok, false, 'morning work: not at once')
})

test('what counts as a person working: a change from a window or phone, not "still here" calls or reads', () => {
  _setLastPerson(0)
  req('GET', '/profiles/1'); req('POST', '/chat/ping'); req('POST', '/last-place'); req('POST', '/automations/attention')
  assert.equal(quietMoment(Date.now()).ok, true)
  req('PUT', '/profiles/1')
  assert.equal(quietMoment(Date.now()).ok, false)
})

test('off switch: ADAL_UPDATE_QUIET=0', () => {
  process.env.ADAL_UPDATE_QUIET = '0'
  try { _setLastPerson(Date.now()); assert.equal(quietMoment(at(12)).ok, true) } finally { delete process.env.ADAL_UPDATE_QUIET }
})
