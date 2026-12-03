// report.test.mjs — the daily Telegram report and the alerts: what is said per agency, what is stuck, each alert once,
// the first look only learns, the token never in an error, long text split, the off switches. Telegram is a fake.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dailyText, newAlerts, parts, stuckOf, reportApi } from '../report.mjs'

const NOW = Date.parse('2026-12-03T20:30:00')
const iso = (msAgo) => new Date(NOW - msAgo).toISOString()
const u = (g, r, f) => ({ girls: { today: g }, cvs: { today: 1 }, robot_runs: { today: r }, runs_failed: { today: f }, wa_sends: { today: 0 } })
const rows = () => [
  { name: 'Nuzla', usage: u(3, 10, 2), last_backup: iso(3600e3), backup_old: false,
    pcs: [{ id: 'A', name: 'Office', last_seen: iso(60e3), new_errors: [{ source: 'server.log', line: 'database is locked', first: iso(600e3) }], freeze: { at: iso(1800e3), seconds: 95 } }] },
  { name: 'Quiet', usage: u(0, 0, 0), backup_old: true, last_backup: iso(5 * 86400e3), pcs: [{ id: 'B', name: 'Desk', last_seen: iso(2 * 86400e3), new_errors: [] }] },
  { name: 'Empty', usage: u(0, 0, 0), cvs: 0, backup_old: true, pcs: [] },
]

test('the daily text: per agency, totals, stuck things; no names of girls', () => {
  const r = rows(); r[2].usage.cvs.today = 0
  const t = dailyText(r, NOW)
  assert.match(t, /3 agencies · 3 new girls · 10 robot runs \(2 failed\)/)
  assert.match(t, /• Nuzla: 3 new girls, 1 CVs, 10 robot runs, 2 failed/)
  assert.match(t, /Office froze at .* \(95 s\)/)
  assert.match(t, /Desk not seen for 2 days/)
  assert.match(t, /no backup for 5 days/)
  assert.match(t, /1 agencies had nothing today/)
  assert.deepEqual(stuckOf(r[2], NOW), [])   // no PC yet: nothing to say
})

test('alerts: each error and freeze once', () => {
  const first = newAlerts(rows(), {})
  assert.equal(first.length, 2)
  const seen = Object.fromEntries(first.map(a => [a.key, 'x']))
  assert.equal(newAlerts(rows(), seen).length, 0)
})

test('long text is split under Telegram\'s limit', () => {
  const p = parts(Array.from({ length: 400 }, (_, i) => `line ${i} `.repeat(3)).join('\n'), 1000)
  assert.ok(p.length > 1 && p.every(x => x.length <= 1000))
})

test('sending: chat chosen, first look learns, alerts once, daily once a day, token hidden in errors', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'report-'))
  const sent = []
  let fail = false
  const fetchImpl = async (url, o) => {
    const b = JSON.parse(o.body)
    if (fail) throw new Error(`connect failed ${url}`)
    if (url.endsWith('/getUpdates')) return { json: async () => ({ ok: true, result: [{ message: { chat: { id: 4242, type: 'private', first_name: 'Owner' } } }] }) }
    sent.push(b.text); return { json: async () => ({ ok: true, result: {} }) }
  }
  let data = rows()
  const env = { TELEGRAM_BOT_TOKEN: '123:SECRET', ADAL_REPORT_HOUR: '20' }
  const R = reportApi({ dir, room: async () => ({ agencies: data }), env, fetchImpl, now: () => NOW })
  await R.tick(); assert.equal(sent.length, 0)                    // no chat yet: nothing
  assert.deepEqual((await R.routes['POST /api/report/find-chat']()).chats, [{ id: '4242', name: 'Owner' }])
  await R.routes['POST /api/report/chat']({}, { chat: '4242' }); assert.equal(sent.length, 1)
  await R.tick()                                                    // learns the 2 alerts there now, sends the daily
  assert.equal(sent.length, 2); assert.match(sent[1], /Adal Keep —/)
  await R.tick(); assert.equal(sent.length, 2)                      // daily once a day; nothing new
  data[1].pcs[0].new_errors = [{ source: 'robots.log', line: 'LMIS timed out', first: iso(60e3) }]
  await R.tick(); assert.equal(sent.length, 3); assert.match(sent[2], /Quiet — Desk \(robots.log\): LMIS timed out/)
  fail = true
  await assert.rejects(R.routes['POST /api/report/send-now'](), e => !e.message.includes('SECRET') && /\[bot\]/.test(e.message))
  const st = await R.routes['GET /api/report']()
  assert.equal(st.chat, true); assert.ok(!JSON.stringify(st).includes('SECRET'))
})

test('off: no daily, no alerts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'report-'))
  fs.writeFileSync(path.join(dir, 'report-state.json'), JSON.stringify({ chat: '4242' }))
  const sent = []
  const R = reportApi({ dir, room: async () => ({ agencies: rows() }), env: { TELEGRAM_BOT_TOKEN: 't', ADAL_ADMIN_DAILY_REPORT: '0', ADAL_ADMIN_ALERTS: '0' },
    fetchImpl: async (u, o) => { sent.push(o.body); return { json: async () => ({ ok: true }) } }, now: () => NOW })
  await R.tick(); assert.equal(sent.length, 0)
})
