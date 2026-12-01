// Admin → Sign-in codes (codes.mjs): waits named by agency, loose codes, the codes phone; a hint when the SQL is not run.
import test from 'node:test'
import assert from 'node:assert/strict'
import { codesApi } from '../codes.mjs'
const A = 'aaaaaaaa-0000-0000-0000-000000000000', P = '99999999-0000-0000-0000-000000000000'
test('the page\'s data, and the hint before code-router.sql', async () => {
  const calls = []
  const rest = async (m, p, body) => {
    calls.push(`${m} ${p.split('?')[0]}`)
    if (p.startsWith('adal_code_waits')) return [{ agency_id: A, site: 'lmis', account: 'nuzla', masked: '+2519****0111', run_id: 7, pc: 'A1', since: new Date().toISOString() }]
    if (p.startsWith('adal_code_loose')) return [{ id: 1, code: '777777', site: 'lmis', sender: 'LMIS', sim: 1, why: 'no waiting sign-in', got_at: new Date().toISOString() }]
    if (p.startsWith('adal_code_phones')) return m === 'GET' ? [{ user_id: P, name: 'Adal codes phone' }] : null
    if (p.startsWith('agencies')) return [{ id: A, name: 'Test agency' }]
    if (p.startsWith('keep_devices')) return [{ user_id: P, agency_id: A, name: 'Pixel' }]
    return []
  }
  const api = codesApi({ rest })
  const c = await api['GET /api/codes']()
  assert.equal(c.waits[0].agency, 'Test agency'); assert.equal(c.loose[0].code, '777777')
  assert.deepEqual([c.phones[0].device, c.phones[0].of], ['Pixel', 'Test agency'])
  await api['POST /api/codes/phone']({}, { user_id: P })
  assert.ok(calls.includes('POST adal_code_phones'))
  await assert.rejects(api['POST /api/codes/phone']({}, { user_id: 'nope' }))
  const off = codesApi({ rest: async () => { throw new Error('relation "public.adal_code_waits" does not exist') } })
  assert.match((await off['GET /api/codes']()).error, /code-router\.sql/)
})
