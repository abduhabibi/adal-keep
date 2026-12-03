// control.test.mjs — the control room's numbers: PCs with version and last seen (a Companion under its agency),
// last backup, usage for today / 7 / 30 days, runs done / failed from the daily summary, active staff, storage.
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRoom, usageNumbers, windows, controlApi } from '../control.mjs'

const NOW = Date.parse('2026-12-03T12:00:00Z')
const W = windows(NOW)
const d = (i) => W.month[i]
const usage = {
  features: [
    { g: 'Profiles', f: 'Profile added', d: { [d(0)]: 3, [d(3)]: 2, [d(20)]: 5, [d(40)]: 9 } },
    { g: 'CV', f: 'CV made', d: { [d(0)]: 1 } },
    { g: 'WhatsApp', f: 'CV sent to an agent on WhatsApp', d: { [d(1)]: 4 } },
    { g: 'Robots', f: 'LMIS', d: { [d(0)]: 7 } },
    { g: 'Robots', f: 'Site accounts', d: { [d(0)]: 50 } },
  ],
  summary: { runs: { [d(0)]: { done: 5, failed: 2 }, [d(2)]: { done: 1, failed: 0 } }, active: { [d(0)]: 2, [d(5)]: 4 } },
}

test('usage for today, 7 and 30 days; runs from the summary', () => {
  const u = usageNumbers([usage], NOW)
  assert.deepEqual(u.girls, { today: 3, week: 5, month: 10 })
  assert.deepEqual(u.cvs, { today: 1, week: 1, month: 1 })
  assert.deepEqual(u.wa_sends, { today: 0, week: 4, month: 4 })
  assert.deepEqual(u.robot_runs, { today: 7, week: 8, month: 8 })
  assert.deepEqual(u.runs_failed, { today: 2, week: 2, month: 2 })
  assert.deepEqual(u.active, { today: 2, week: 4, month: 4 })
})

test('an older PC without the summary: runs from the robots counts, not the clicks', () => {
  const u = usageNumbers([{ features: usage.features }], NOW)
  assert.equal(u.robot_runs.today, 7)
  assert.equal(u.runs_done, null)
  assert.equal(u.active, null)
})

test('one row per agency: its PC and its Companion, versions, last seen, backup, storage', () => {
  const rows = buildRoom({
    now: NOW,
    agencies: [{ id: 'A', name: 'Nuzla', pc_number: '111111', ids: ['A'] }, { id: 'B', name: 'Quiet', pc_number: '222222', ids: ['B'] }],
    devices: [{ user_id: 'C', agency_id: 'A', name: "Yusra's PC" }],
    meta: [
      { agency_id: 'A', key: '/_pc', data: { at: new Date(NOW - 60e3).toISOString() } },
      { agency_id: 'A', key: '/_tower/report', data: { at: new Date(NOW - 120e3).toISOString(), pc_name: 'Office', version: 'abc1234', role: 'main', runs_failed: [{}] } },
      { agency_id: 'C', key: '/_tower/report', data: { at: new Date(NOW - 3 * 3600e3).toISOString(), pc_name: "Yusra's PC", version: 'def5678' } },
      { agency_id: 'A', key: '/_backup', data: { at: new Date(NOW - 3600e3).toISOString() } },
      { agency_id: 'A', key: '/_usage', data: usage },
    ],
    storage: { A: { bytes: 1000, files: 2 }, C: { bytes: 500, files: 1 } },
  })
  const [a, b] = rows
  assert.equal(a.pcs.length, 2)
  assert.deepEqual(a.versions.sort(), ['abc1234', 'def5678'])
  assert.equal(a.pcs[0].name, 'Office'); assert.equal(a.pcs[0].online, true); assert.equal(a.pcs[0].failed_today, 1)
  assert.equal(a.pcs[1].role, 'companion'); assert.equal(a.pcs[1].online, false)
  assert.equal(a.backup_old, false)
  assert.deepEqual(a.storage, { bytes: 1500, files: 3 })
  assert.equal(a.usage.girls.today, 3)
  assert.equal(b.pcs.length, 0); assert.equal(b.last_backup, null); assert.equal(b.backup_old, true)
})

test('the route: off switch, and storage missing is said', async () => {
  const rest = async (m, p) => {
    if (p.startsWith('rpc/keep_admin_storage_use')) throw new Error('function does not exist')
    if (p.startsWith('keep_devices')) return []
    return []
  }
  const api = controlApi({ rest, mainAgencies: async () => [{ id: 'A', name: 'Nuzla', ids: ['A'] }] })
  const r = await api.routes['GET /api/control-room']()
  assert.equal(r.on, true); assert.equal(r.storage_ready, false); assert.equal(r.agencies.length, 1)
  process.env.ADAL_ADMIN_CONTROL_ROOM = '0'
  try { assert.equal((await api.routes['GET /api/control-room']()).on, false) } finally { delete process.env.ADAL_ADMIN_CONTROL_ROOM }
})
