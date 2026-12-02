// An employee's password cannot be guessed (2026-12-02).
import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import http from 'http'
import { passwordTries, _resetTries } from '../src/services/passwordTries.js'

test('8 wrong passwords → wait; another employee is not held; a right one clears; off switch', async () => {
  _resetTries()
  const app = express(); app.use(express.json())
  app.post('/login', passwordTries, (req, res) => (req.body.password === 'right' ? res.json({ ok: true }) : res.status(401).json({ error: 'Wrong password' })))
  const server = http.createServer(app).listen(0); const u = `http://127.0.0.1:${server.address().port}/login`
  const go = (employeeId, password) => fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ employeeId, password }) }).then(r => r.status)
  try {
    for (let i = 0; i < 8; i++) assert.equal(await go(1, 'guess' + i), 401)
    assert.equal(await go(1, 'right'), 429)   // held, even with the right one
    assert.equal(await go(2, 'right'), 200)   // another employee is not
    process.env.ADAL_PASSWORD_TRIES = '0'
    assert.equal(await go(1, 'right'), 200)
    delete process.env.ADAL_PASSWORD_TRIES
    _resetTries()
    for (let i = 0; i < 3; i++) await go(3, 'x')
    assert.equal(await go(3, 'right'), 200)
    for (let i = 0; i < 7; i++) assert.equal(await go(3, 'y'), 401)   // the right one cleared the count
    const byName = (username, password) => fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) }).then(r => r.status)
    for (let i = 0; i < 8; i++) await byName('Amina', 'g' + i)
    assert.equal(await byName('amina', 'right'), 429)   // the older sign-in, by username
  } finally { delete process.env.ADAL_PASSWORD_TRIES; server.close() }
})
