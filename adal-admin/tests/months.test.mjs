// months.test.mjs — the months-given record: rows checked, days to months, totals per agency, the table missing said,
// a failed record never breaks the giving, the off switch.
import test from 'node:test'
import assert from 'node:assert/strict'
import { rowOf, totals, monthsOf, monthsApi } from '../months.mjs'

test('a row: months or days, the agency, the source', () => {
  assert.equal(monthsOf(182), 5.98)
  const r = rowOf({ pc_number: '123456', days: 182, note: 'paid', source: 'day21' })
  assert.deepEqual([r.months, r.days, r.source, r.agency_id], [5.98, 182, 'day21', null])
  assert.equal(rowOf({ agency_id: 'a-b', months: 6 }).source, 'admin')
  assert.equal(rowOf({ agency_id: 'a-b', months: 1, source: 'clock', until_date: '2027-01-01' }).until_date, '2027-01-01')
  assert.throws(() => rowOf({ pc_number: '123456', months: 0 }), /Months/)
  assert.throws(() => rowOf({ months: 3 }), /Which agency/)
  assert.equal(rowOf({ agency_id: 'x', months: 1, source: 'hack' }).source, 'admin')
})

test('totals per agency, newest last row', () => {
  const t = totals([{ agency_id: 'A', months: 6, given_at: '2026-12-03' }, { agency_id: 'A', months: 0.5, given_at: '2026-06-01' }, { pc_number: '111111', months: 1, given_at: '2026-01-01' }])
  assert.equal(t.A.months, 6.5); assert.equal(t.A.count, 2); assert.equal(t.A.last.given_at, '2026-12-03')
  assert.equal(t['111111'].months, 1)
})

test('the routes: written, listed, table missing said, quiet record never throws, off', async () => {
  const table = []
  let gone = false
  const rest = async (m, p, body) => {
    if (gone) throw new Error('relation "keep_months_given" does not exist')
    if (m === 'POST') { table.push({ ...body, given_at: new Date().toISOString() }); return null }
    return table.slice().reverse()
  }
  const M = monthsApi({ rest })
  await M.routes['POST /api/months/add']({}, { agency: 'A', pc: '111111', months: 6, note: 'paid cash' })
  const g = await M.routes['GET /api/months']({ agency: 'A', pc: '111111' })
  assert.equal(g.rows.length, 1); assert.equal(g.totals.A.months, 6)
  gone = true
  assert.equal((await M.routes['GET /api/months']({})).missing, true)
  assert.ok((await M.recordQuietly({ agency_id: 'A', months: 1 })).error)
  process.env.ADAL_ADMIN_MONTHS_RECORD = '0'
  try { assert.equal((await M.routes['GET /api/months']({})).on, false); assert.equal((await M.record({ agency_id: 'A', months: 1 })).off, true) }
  finally { delete process.env.ADAL_ADMIN_MONTHS_RECORD }
})
