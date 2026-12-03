// "Musaned: Add candidate" within reach (the owner 2026-12-03): first at Musaned, further down with why at CV / Waiting /
// a step not worked out; never for Selected, Wafid, later, or arrived (frontend lib/musanedReach.js).
import test from 'node:test'
import assert from 'node:assert/strict'
const R = await import('../../adal-keep-frontend/src/lib/musanedReach.js')
test('where it goes, and why', () => {
  assert.deepEqual(R.musanedReach('musaned'), { first: true, reason: null })
  assert.deepEqual(R.musanedReach('cv'), { first: false, reason: 'whyCv' })
  assert.deepEqual(R.musanedReach('waiting'), { first: false, reason: 'whyWaiting' })
  assert.deepEqual(R.musanedReach(null), { first: false, reason: 'whyUnclear' })
  for (const ph of ['selected', 'wafid', 'lmis', 'epro', 'arrived']) assert.equal(R.musanedReach(ph), null, ph)
  assert.equal(R.musanedReach('musaned', { arrived: true }), null)
  assert.equal(R.musanedReach('tasheer', { past: true }), null)
})
test('in her AI actions list', () => {
  const W = [['musaned_check_chosen', 'Musaned · Check if chosen'], ['musaned_add_candidate', 'Musaned · Make Musaned']]
  assert.deepEqual(R.withMusaned(W, R.musanedReach('waiting')).map(r => r[0] + (r[2] ? `(${r[2]})` : '')), ['musaned_check_chosen', 'musaned_add_candidate(whyWaiting)'])
  assert.deepEqual(R.withMusaned([['musaned_check_chosen', 'x']], R.musanedReach('musaned')).map(r => r[0]), ['musaned_add_candidate', 'musaned_check_chosen'])
  assert.deepEqual(R.withMusaned([], R.musanedReach('cv')).map(r => r[0]), ['musaned_add_candidate'])
  assert.deepEqual(R.withMusaned(W, null).map(r => r[0]), ['musaned_check_chosen'], 'Selected / Wafid: not there')
})
