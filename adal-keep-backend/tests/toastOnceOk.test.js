// The same success text shows once at a time (review 2026-12-02: "Saved" twice stacked two boxes): one id per
// text, a given id kept. Off (?adal_off=toastonce-ok): as before. Errors were once already (2026-11-23).
import test from 'node:test'
import assert from 'node:assert/strict'

const { onceBy } = await import('../../adal-keep-frontend/src/lib/toastOnce.js')

test('success: one id per text, a given id kept, other options kept', () => {
  const calls = []
  const ok = onceBy((m, o) => calls.push([m, o]), 'success')
  ok('Saved'); ok('Saved', { id: 'mine' }); ok('Sent', { duration: 5000 })
  assert.deepEqual(calls, [['Saved', { id: 'success:Saved' }], ['Saved', { id: 'mine' }], ['Sent', { duration: 5000, id: 'success:Sent' }]])
  assert.equal(ok.__once, true)
})
