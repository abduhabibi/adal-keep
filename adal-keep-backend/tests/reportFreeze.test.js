// reportFreeze.test.js — the PC's report says its last freeze (time and seconds only), for Admin's alerts;
// ADAL_REPORT_FREEZE=0 leaves it out.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import knex from 'knex'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'report-freeze-'))
process.env.ADAL_REPORT_DATA = tmp
process.env.ADAL_NO_NET_PROBE = '1'
const { buildReport } = await import('../src/services/pcReport.js')

test('the report carries "freeze" (null when none in 7 days); off leaves it out', async () => {
  const db = knex({ client: 'sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })
  try {
    const r = await buildReport(db, { cpuMs: 10 })
    assert.ok('freeze' in r)
    assert.ok(r.freeze === null || (typeof r.freeze.at === 'string' && Object.keys(r.freeze).every(k => ['at', 'seconds'].includes(k))))
    process.env.ADAL_REPORT_FREEZE = '0'
    assert.ok(!('freeze' in await buildReport(db, { cpuMs: 10 })))
  } finally { delete process.env.ADAL_REPORT_FREEZE; await db.destroy() }
})
