/** labourIdRule.test.js — the Labour ID: EF + 8 digits, pasted forms made whole, anything else kept; the reader (2026-11-30). */
import test from 'node:test'
import assert from 'node:assert/strict'
import { normalLabour, labourOk } from '../src/services/labourIdRule.js'
import { _test } from '../src/services/docDetails.js'

test('pasted and typed forms become EF + 8 digits', () => {
  for (const v of ['ef12345678', 'EF 1234 5678', '12345678', ' EF-1234-5678 ', 'ef1234 5678']) assert.equal(normalLabour(v), 'EF12345678', v)
  assert.equal(normalLabour('AB12345678'), 'AB12345678')   // the two letters can be others
  assert.ok(labourOk('EF12345678')); assert.ok(!labourOk('EF1234567')); assert.ok(!labourOk('E123456789'))
})

test('a value that does not fit is kept as it is (only upper-cased)', () => {
  for (const [v, k] of [['1234567', '1234567'], ['ef123', 'EF123'], ['LMIS-99', 'LMIS-99'], ['', '']]) assert.equal(normalLabour(v), k)
})

test('off: ADAL_LABOUR_ID_RULE=0 — trimmed and upper-cased only, as before', () => {
  assert.equal(normalLabour(' 12345678 ', { ADAL_LABOUR_ID_RULE: '0' }), '12345678')
  assert.equal(normalLabour('ef 1234 5678', { ADAL_LABOUR_ID_RULE: '0' }), 'EF 1234 5678')
})

test('the document reader reads a Labour ID with its letters (the digits rule missed "EF12345678")', { skip: !_test?.clean && 'clean() not exposed' }, () => {
  const c = (s) => _test.clean('labour', s)
  assert.equal(c('Labour ID: EF12345678'), 'EF12345678')
  assert.equal(c('LMIS ID ef 1234 5678'), 'EF12345678')
  assert.equal(c('12345678'), 'EF12345678')
  assert.equal(c('2026/11/30'), null)
})
