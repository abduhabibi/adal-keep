// The Profiles list's one search box (the owner 2026-12-03): what it understands, and what it finds.
import test from 'node:test'
import assert from 'node:assert/strict'
const S = await import('../../adal-keep-frontend/src/lib/smartSearch.js')
const now = new Date(Date.UTC(2026, 11, 3))
const ctx = {
  now, brokers: [{ id: 7, name: 'Abebe Kebede' }, { id: 8, name: 'Tigist' }], countries: ['Saudi Arabia', 'Jordan'], skills: ['Cooking', 'Baby care'],
  stages: [['cv', 'CV'], ['musaned', 'Musaned'], ['wafid', 'Wafid'], ['arrived', 'Arrived']],
  statuses: [{ value: 'pending', label: 'Pending' }, { value: 'medical_fit', label: 'Medical · Fit' }],
}
const girls = [
  { id: 1, full_name: 'Amina Ali', passport_number: 'EP1234567', phone_number: '0911 22 33 44', labor_id: 'EF12345678', broker_id: 7, destination_country: 'Saudi Arabia', skills: '["Cooking"]', religion: 'Muslim', marital_status: 'Married', status: 'pending', date_of_birth: '2000-05-01', created_at: '2026-12-03 09:00:00' },
  { id: 2, full_name: 'Sara Bekele', passport_number: 'EP7654321', phone_number: '0922000000', broker_id: 8, destination_country: 'Jordan', skills: '["Baby care"]', religion: 'Orthodox Christian', marital_status: 'Single', status: 'medical_fit', date_of_birth: '1990-01-01', created_at: '2026-11-20 09:00:00' },
]
const find = (q, phase = { 1: 'cv', 2: 'wafid' }) => { const s = S.parseSearch(q, ctx); return girls.filter(p => S.matchProfile(p, s, { brokerName: ctx.brokers.find(b => b.id === p.broker_id)?.name, phase: phase[p.id] }, now)).map(p => p.id) }
const kinds = (q) => S.parseSearch(q, ctx).chips.map(c => `${c.kind}:${Array.isArray(c.value) ? c.value.join('-') : c.value}`)

test('understood: broker (two words), country, skill, stage, status, age, age range, married, religion, days', () => {
  assert.deepEqual(kinds('abebe kebede saudi arabia cooking'), ['broker:7', 'country:Saudi Arabia', 'skill:Cooking'])
  assert.deepEqual(kinds('Wafid medical fit'), ['status:medical_fit', 'stage:wafid'])
  assert.deepEqual(kinds('25 21-30 married muslim'), ['age:25-25', 'age:21-30', 'marital:married', 'religion:muslim'])
  assert.deepEqual(kinds('today yesterday 2026-12 2026-11-20'), ['added:2026-12-03', 'added:2026-12-02', 'added:2026-12', 'added:2026-11-20'])
  assert.deepEqual(S.parseSearch('amina EP123', ctx).terms, ['amina', 'ep123'])
  assert.deepEqual(kinds('ያገባች ሙስሊም'), ['marital:married', 'religion:muslim'], 'Amharic words')
})

test('found: plain words anywhere; every word must match; chips filter', () => {
  assert.deepEqual(find('amina'), [1]); assert.deepEqual(find('ep7654321'), [2]); assert.deepEqual(find('EF12345678'), [1], 'labour ID')
  assert.deepEqual(find('0911223344'), [1], 'a phone kept with spaces, typed without'); assert.deepEqual(find('0911 22'), [1], 'typed with spaces: a phone, not age 22'); assert.deepEqual(kinds('0911 22'), [])
  assert.deepEqual(find('tigist'), [2], 'broker by name'); assert.deepEqual(find('jordan'), [2])
  assert.deepEqual(find('amina jordan'), [], 'both words must match')
  assert.deepEqual(find('26'), [1], 'age 26'); assert.deepEqual(find('30-40'), [2]); assert.deepEqual(find('21-30 single'), [])
  assert.deepEqual(find('married'), [1]); assert.deepEqual(find('christian'), [2]); assert.deepEqual(find('today'), [1])
  assert.deepEqual(find('2026-11'), [2]); assert.deepEqual(find('wafid'), [2]); assert.deepEqual(find('medical fit'), [2])
  assert.deepEqual(find('cooking saudi arabia abebe kebede'), [1])
  assert.deepEqual(find(''), [1, 2])
})

test('a chip removed takes its words out of the box', () => {
  const s = S.parseSearch('Abebe Kebede amina 25', ctx)
  assert.equal(S.dropChip('Abebe Kebede amina 25', s.chips.find(c => c.kind === 'broker')), 'amina 25')
  assert.equal(S.dropChip('amina 25', s.chips.find(c => c.kind === 'age')), 'amina')
})
