// A failed run's reason in plain words with its next step (adal-keep-frontend lib/plainFailure.js).
import test from 'node:test'
import assert from 'node:assert/strict'
const { plainFailure } = await import('../../adal-keep-frontend/src/lib/plainFailure.js')

test('the browser\'s words → what happened and what to do; plain ones and unknown ones as they are', () => {
  assert.match(plainFailure('Protocol error (Runtime.callFunctionOn): Target closed'), /^its tab was closed while it worked — look on the site/)
  assert.match(plainFailure('Navigation timeout of 60000 ms exceeded'), /did not answer in time — check the internet/)
  assert.match(plainFailure('Requesting main frame too early!'), /not ready yet — press Start again/)
  assert.match(plainFailure('Google said "Try again later"'), /wait about 45 minutes/)
  assert.equal(plainFailure('stopped — PC went away'), 'stopped — PC went away')
  assert.equal(plainFailure('Her passport number is missing'), 'Her passport number is missing')
  assert.equal(plainFailure(''), '')
})
