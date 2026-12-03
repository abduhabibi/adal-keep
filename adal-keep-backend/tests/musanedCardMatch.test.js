// A Musaned request card and the girl it is about (the owner 2026-12-03: girls without a "Make Musaned" button anywhere):
// by contract, by passport, by name only when her passport does not say otherwise; a dead request never by name.
import test from 'node:test'
import assert from 'node:assert/strict'
const { matchCard } = await import('../src/services/musanedContracts.js')
const girls = [
  { id: 1, full_name: 'Amina Ali Hassen', passport_number: 'EP1000001', contract_number: '' },
  { id: 2, full_name: 'Hassen Amina Ali', passport_number: '', contract_number: '' },
  { id: 3, full_name: 'Sara Bekele Tadesse', passport_number: 'EP3000003', contract_number: 'C-77' },
]
test('contract, then passport: as before', () => {
  assert.equal(matchCard({ contract_number: 'C-77', candidate: 'X Y Z' }, girls)?.id, 3)
  assert.equal(matchCard({ passport: 'EP1000001', candidate: 'Someone Else Here' }, girls)?.id, 1)
})
test('by name: not a girl whose passport is another; a girl with no passport yet still can be', () => {
  // The card is another Amina (passport EP9999999): girl 1 (EP1000001) is not her; girl 2 (no passport) is the one left.
  assert.equal(matchCard({ passport: 'EP9999999', candidate: 'AMINA ALI HASSEN', stage: 'EPRO APPROVAL' }, [girls[0]]), null)
  assert.equal(matchCard({ passport: 'EP9999999', candidate: 'AMINA ALI HASSEN', stage: 'EPRO APPROVAL' }, girls)?.id, 2)
  assert.equal(matchCard({ candidate: 'SARA BEKELE TADESSE', stage: 'EPRO APPROVAL' }, girls)?.id, 3, 'no passport on the card: by name, as before')
})
test('a cancelled or rejected request: never by name alone', () => {
  assert.equal(matchCard({ candidate: 'SARA BEKELE TADESSE', stage: 'CANCELLED' }, girls), null)
  assert.equal(matchCard({ passport: 'EP3000003', candidate: 'SARA BEKELE TADESSE', stage: 'REJECTED' }, girls)?.id, 3, 'by passport: still hers')
})
test('off (ADAL_STRICT_CARD_MATCH=0): as before', () => {
  process.env.ADAL_STRICT_CARD_MATCH = '0'
  try {
    assert.equal(matchCard({ passport: 'EP9999999', candidate: 'AMINA ALI HASSEN' }, [girls[0]])?.id, 1)
    assert.equal(matchCard({ candidate: 'SARA BEKELE TADESSE', stage: 'CANCELLED' }, girls)?.id, 3)
  } finally { delete process.env.ADAL_STRICT_CARD_MATCH }
})
