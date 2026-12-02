// The profile checks (review 2026-12-02): passport expired / under 6 months, age outside 21–45, unreadable dates.
import test from 'node:test'
import assert from 'node:assert/strict'
const C = await import('../../adal-keep-frontend/src/lib/profileChecks.js')
const now = new Date(Date.UTC(2026, 11, 2))

test('passport: expired red, under 6 months amber, fine nothing, not a date said', () => {
  assert.deepEqual(C.profileWarnings({ passport_expiry_date: '2026-11-30' }, now).map(w => w.level), ['red'])
  const soon = C.profileWarnings({ passport_expiry_date: '2027-03-01' }, now)
  assert.equal(soon[0].level, 'amber'); assert.match(soon[0].text, /expires in \d+ months .* 6 months/)
  assert.match(C.profileWarnings({ passport_expiry_date: '20/12/2026' }, now)[0].text, /18 days/)
  assert.deepEqual(C.profileWarnings({ passport_expiry_date: '2031-05-01', date_of_birth: '1998-01-01' }, now), [])
  assert.match(C.profileWarnings({ passport_expiry_date: 'soon' }, now)[0].text, /not a date/)
  assert.deepEqual(C.profileWarnings({}, now), [], 'nothing known: nothing said')
})

test('age: under 21 or over 45 → check; the birthday counted', () => {
  assert.equal(C.ageOn('2005-12-03', now), 20)
  assert.equal(C.ageOn('2005-12-02', now), 21)
  assert.match(C.profileWarnings({ date_of_birth: '2006-01-01' }, now)[0].text, /She is 20 — check her age/)
  assert.match(C.profileWarnings({ date_of_birth: '1979-01-01' }, now)[0].text, /She is 47/)
  assert.deepEqual(C.profileWarnings({ date_of_birth: '1990-06-15' }, now), [])
})

test('sorting by passport: soonest first, none last', () => {
  const rows = [{ id: 1 }, { id: 2, passport_expiry_date: '2030-01-01' }, { id: 3, passport_expiry_date: '2027-01-01' }]
  assert.deepEqual(rows.sort((a, b) => C.passportDaysLeft(a, now) - C.passportDaysLeft(b, now)).map(r => r.id), [3, 2, 1])
})
