// No secret in a log line (2026-12-02).
import test from 'node:test'
import assert from 'node:assert/strict'
import { redact, installLogRedact } from '../src/utils/logRedact.js'

test('tokens, keys and passwords are blanked; ordinary words stay', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop'
  assert.equal(redact(`key ${jwt} end`), 'key [token hidden] end')
  assert.equal(redact('Authorization: Bearer abcdefghijklmnopqrstuvwx'), 'Authorization: Bearer [hidden]')
  assert.equal(redact('GEMINI AIzaSyA1234567890abcdefghijklmnopqrstu'), 'GEMINI [key hidden]')
  assert.equal(redact('{"username":"amina","password":"Secret#123"}'), '{"username":"amina","password":"[hidden]"}')
  assert.equal(redact('login password=hunter22&next=1'), 'login password=[hidden]&next=1')
  assert.equal(redact('[vault] 3 password record(s) locked'), '[vault] 3 password record(s) locked')
  assert.equal(redact('Musaned: the passport EP1234567 read'), 'Musaned: the passport EP1234567 read')
})

test('the console is wrapped once; errors too; off switch', () => {
  const said = []
  const c = { log: (...a) => said.push(a), info() {}, warn: (...a) => said.push(a), error: (...a) => said.push(a), debug() {} }
  assert.equal(installLogRedact(c), true); assert.equal(installLogRedact(c), false)
  c.log('token: abcdef123456'); c.error(new Error('failed with password=topsecret1'))
  assert.equal(said[0][0], 'token: [hidden]'); assert.match(said[1][0].message, /password=\[hidden\]/)
  process.env.ADAL_LOG_REDACT = '0'
  try { assert.equal(installLogRedact({ log() {}, info() {}, warn() {}, error() {}, debug() {} }), false) } finally { delete process.env.ADAL_LOG_REDACT }
})
