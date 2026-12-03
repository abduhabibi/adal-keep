// Her dates that run out, days in a step, the 90 days after arrival (frontend lib/girlDates.js, the owner 2026-12-03).
import test from 'node:test'
import assert from 'node:assert/strict'
const G = await import('../../adal-keep-frontend/src/lib/girlDates.js')
const now = new Date(Date.UTC(2026, 11, 3))
test('dates: ended red, within 30 days amber, later nothing, unreadable skipped', () => {
  const w = G.dateWarnings({ visa_expiry: '2026-12-01', coc_expiry: '2026-12-20', training_expiry: '2027-06-01', wafid_result_date: 'soon' }, now)
  assert.deepEqual(w.map(x => [x.key, x.level, x.days]), [['visa_expiry', 'red', -2], ['coc_expiry', 'amber', 17]])
})
test('steps: days in it; stuck at the days set (10 when none)', () => {
  assert.equal(G.stageAge('2026-11-23T00:00:00Z', now), 10)
  assert.equal(G.isStuck('musaned', '2026-11-28T00:00:00Z', { musaned: 5 }, now), true)
  assert.equal(G.isStuck('musaned', '2026-11-29T00:00:00Z', { musaned: 5 }, now), false)
  assert.equal(G.isStuck('ticket_x', '2026-11-25T00:00:00Z', {}, now), false)
  assert.equal(G.isStuck('ticket_x', '2026-11-23T00:00:00Z', {}, now), true)
})
test('the 90 days after arrival', () => {
  assert.equal(G.followDay('2026-11-03', now), 30)
  assert.equal(G.followDay('2026-12-10', now), null, 'not arrived yet')
  assert.equal(G.followDay('', now), null)
})
