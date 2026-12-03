// The Profiles page's one search box (the owner, 2026-12-03: "simplify … the search is covering everything"): what
// it understands becomes a chip (age, married, religion, status, stage, dates, broker, agent, country, skill); the
// rest are words found in any of her fields; a chip taken out takes its words out of the box.
import test from 'node:test'
import assert from 'node:assert/strict'
const S = await import('../../adal-keep-frontend/src/lib/smartSearch.js')

const NOW = new Date(2026, 11, 3, 12, 0).getTime()   // 3 Dec 2026, noon (local)
const brokers = [{ id: 1, name: 'Kedir' }, { id: 2, name: 'Aman' }, { id: 3, name: 'Hamza Hay' }]
const phases = [['cv', 'CV'], ['musaned', 'Musaned'], ['waiting', 'WhatsApp'], ['selected', 'Selected'], ['wafid', 'Wafid'], ['lmis', 'LMIS'], ['epro', 'EPRO'], ['tasheer', 'Tasheer'], ['embassy', 'Visa'], ['choices', 'Ready']]
const P = [
  { id: 1, full_name: 'Amina Ali', passport_number: 'EP1234567', phone_number: '0911223344', labor_id: 'LB778899', date_of_birth: '2001-05-01', marital_status: 'Single', religion: 'Muslim', status: 'pending', broker_id: 1, musaned_pro: 'Essam Abdulqader Alahmadi Recruitment Office', destination_country: 'Saudi Arabia', skills: '["Cooking","Cleaning"]', created_at: new Date(2026, 11, 3, 9).toISOString() },
  { id: 2, full_name: 'Momina Aman Kefe', passport_number: 'EQ1321916', date_of_birth: '1990-01-01', marital_status: 'Married', religion: 'Orthodox Christian', status: 'medical_fit', broker_id: 2, destination_country: 'Jordan', created_at: new Date(2026, 10, 20).toISOString() },
  { id: 3, full_name: 'Hiwot Tesfaye', passport_number: 'EP5555555', date_of_birth: '1997-12-25', marital_status: 'Divorced', religion: 'Muslim', status: 'in_progress', broker_id: 3, created_at: new Date(2026, 11, 2, 15).toISOString() },
]
const STAGE = { 1: 'waiting', 2: 'wafid', 3: 'cv' }
const ctx = S.searchContext({ brokers, phases, profiles: P, now: NOW })
const find = (q) => { const parsed = S.parseSearch(q, ctx); return P.filter(p => S.matchProfile(p, parsed, ctx, x => STAGE[x.id])).map(p => p.id) }
const chips = (q) => S.parseSearch(q, ctx).chips.map(c => c.label)

test('plain words: name, passport, phone (any spacing), labour ID, broker, agent words — all must match', () => {
  assert.deepEqual(find('amina'), [1])
  assert.deepEqual(find('ep123'), [1])
  assert.deepEqual(find('0911 223 344'), [1])
  assert.deepEqual(find('911223344'), [1])
  assert.deepEqual(find('lb7788'), [1])
  assert.deepEqual(find('amina hiwot'), [], 'every word must match')
  assert.deepEqual(find(''), [1, 2, 3])
})

test('age: one number, a range, "age 25"', () => {
  assert.deepEqual(chips('25'), ['Age 25']); assert.deepEqual(find('25'), [1])
  assert.deepEqual(chips('21-30'), ['Age 21–30']); assert.deepEqual(find('21-30'), [1, 3])
  assert.deepEqual(find('21 – 30'), [1, 3])
  assert.deepEqual(find('age 36'), [2])
})

test('married, religion, status, stage', () => {
  assert.deepEqual(find('married'), [2]); assert.deepEqual(find('single'), [1]); assert.deepEqual(find('divorced'), [3])
  assert.deepEqual(find('muslim'), [1, 3]); assert.deepEqual(find('christian'), [2]); assert.deepEqual(find('non-muslim'), [2])
  assert.deepEqual(find('fit'), [2]); assert.deepEqual(find('in progress'), [3]); assert.deepEqual(chips('in progress'), ['In progress'])
  assert.deepEqual(find('wafid'), [2]); assert.deepEqual(chips('chosen'), ['Stage: Selected']); assert.deepEqual(find('whatsapp'), [1])
})

test('dates she was added', () => {
  assert.deepEqual(find('today'), [1]); assert.deepEqual(find('yesterday'), [3])
  assert.deepEqual(find('this week'), [1, 3]); assert.deepEqual(find('last month'), [2])
  assert.deepEqual(find('2026-12'), [1, 3]); assert.deepEqual(find('2026-11-20'), [2])
  assert.deepEqual(find('november'), [2]); assert.deepEqual(chips('dec 2026'), ['Added December 2026'])
  assert.deepEqual(find('last 7 days'), [1, 3])
})

test('broker, agent, country, skill by name; a word in a girl\'s name stays a plain word', () => {
  assert.deepEqual(chips('kedir'), ['Broker: Kedir']); assert.deepEqual(find('kedir'), [1])
  assert.deepEqual(chips('hamza hay'), ['Broker: Hamza Hay']); assert.deepEqual(find('hamza hay'), [3])
  assert.deepEqual(chips('aman'), [], '"aman" is also in a girl\'s name')
  assert.deepEqual(find('aman'), [2])
  assert.deepEqual(chips('essam'), ['Agent: Essam Abdulqader Alahmadi Recruitment Office']); assert.deepEqual(find('essam'), [1])
  assert.deepEqual(chips('saudi arabia'), ['Country: Saudi Arabia']); assert.deepEqual(find('jordan'), [2])
  assert.deepEqual(chips('cooking'), ['Skill: Cooking']); assert.deepEqual(find('cooking'), [1])
})

test('several together, and two of a kind mean either', () => {
  assert.deepEqual(find('muslim 21-30 kedir'), [1])
  assert.deepEqual(find('muslim divorced'), [3])
  assert.deepEqual(find('single divorced'), [1, 3])
  assert.deepEqual(chips('married 25 wafid this week'), ['Added this week', 'Married', 'Age 25', 'Stage: Wafid'].sort((a, b) => chips('married 25 wafid this week').indexOf(a) - chips('married 25 wafid this week').indexOf(b)))
})

test('a chip taken out takes its words out of the box', () => {
  const q = 'Amina  21 - 30 married Last 7 days kedir'
  const parsed = S.parseSearch(q, ctx)
  let left = q
  for (const c of parsed.chips) left = S.dropChip(left, c)
  assert.equal(left, 'Amina')
  assert.equal(S.dropChip('hamza hay muslim', S.parseSearch('hamza hay muslim', ctx).chips.find(c => c.kind === 'broker')), 'muslim')
})
