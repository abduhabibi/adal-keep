// A CV the agent received is recorded even when the database is busy for a moment; nothing is lost silently. Off: ADAL_WA_NO_DOUBLE=0 (one try, throws).
import test from 'node:test'
import assert from 'node:assert/strict'
import { recordSend, noDoubleOn } from '../src/services/whatsapp.js'

const flaky = (failures) => { let n = 0; const rows = []; return { rows, tries: () => n, db: () => ({ insert: async (r) => { n++; if (n <= failures) throw new Error('SQLITE_BUSY'); rows.push(r) } }) } }

test('a busy database: the record is written on a later try', async () => {
  const f = flaky(2)
  assert.equal(await recordSend(f.db, { profile_id: 1, agent_id: 2, status: 'sent' }, 4, 5), true)
  assert.equal(f.rows.length, 1); assert.equal(f.tries(), 3)
})
test('never written: said (false) instead of lost silently; off: one try that throws as before', async () => {
  const f = flaky(99); const origErr = console.error; console.error = () => {}
  try {
    assert.equal(await recordSend(f.db, { profile_id: 1, agent_id: 2, status: 'sent' }, 3, 1), false); assert.equal(f.tries(), 3)
    process.env.ADAL_WA_NO_DOUBLE = '0'
    const g = flaky(99)
    await assert.rejects(recordSend(g.db, { profile_id: 1, status: 'sent' }, 3, 1)); assert.equal(g.tries(), 1)
  } finally { console.error = origErr; delete process.env.ADAL_WA_NO_DOUBLE }
  assert.equal(noDoubleOn(), true)
})
