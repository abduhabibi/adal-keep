// A working run's log line moves its updated_at (its last sign of life), at most once a minute, only while running.
import test from 'node:test'
import assert from 'node:assert/strict'
const W = await import('../src/services/worker.js')

test('running: moved once a minute; waiting or done: never; off: never', () => {
  const now = Date.now(), at = (s) => new Date(now - s * 1000).toISOString()
  assert.deepEqual(W.logTouch({ status: 'running', updated_at: at(90) }, now), { updated_at: new Date(now).toISOString() })
  assert.deepEqual(W.logTouch({ status: 'running', updated_at: at(20) }, now), {}, 'moved 20 s ago: not again yet')
  assert.deepEqual(W.logTouch({ status: 'paused', updated_at: at(900) }, now), {}, 'a waiting run keeps its own time')
  assert.deepEqual(W.logTouch({ status: 'pending', updated_at: at(900) }, now), {})
  process.env.ADAL_LOG_TOUCHES = '0'
  assert.deepEqual(W.logTouch({ status: 'running', updated_at: at(900) }, now), {})
  delete process.env.ADAL_LOG_TOUCHES
})
