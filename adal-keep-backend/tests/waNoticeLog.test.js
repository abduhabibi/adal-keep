// Every message the notify sends makes a record (who, what kind, ok or the error); the words themselves are not kept. Off: ADAL_WA_NOTICE_LOG=0.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { logNotice, readNoticeLog, noticeLogOn, _setDirForTests } from '../src/services/waNoticeLog.js'
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wanotice-')); _setDirForTests(dir)
after(() => fs.rmSync(dir, { recursive: true, force: true }))
test('ok and failed attempts are recorded, newest first; the words are cut to their first 60 characters', () => {
  assert.equal(logNotice({ key: 'owner', by: 'Aziza', to: 'agent', profile_id: 7, name: 'ALEM', ok: true, text: 'SELECTED '.repeat(30) }), true)
  assert.equal(logNotice({ key: 'owner', by: 'Aziza', to: 'broker', profile_id: 8, name: 'BETE', ok: false, error: 'her broker has no phone number', text: 'hello' }), true)
  const rows = readNoticeLog(10)
  assert.equal(rows.length, 2); assert.equal(rows[0].name, 'BETE'); assert.equal(rows[0].ok, false); assert.match(rows[0].error, /no phone number/)
  assert.equal(rows[1].chars, 270); assert.equal(rows[1].head.length, 60); assert.equal(rows[1].text, undefined)
})
test('off: nothing is written', () => {
  process.env.ADAL_WA_NOTICE_LOG = '0'
  try { assert.equal(noticeLogOn(), false); assert.equal(logNotice({ name: 'X' }), false); assert.equal(readNoticeLog(10).length, 2) } finally { delete process.env.ADAL_WA_NOTICE_LOG }
})
