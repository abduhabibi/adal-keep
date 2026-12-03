// Admin → Fleet: a PC's own health lines and its update show in its light (tower.mjs healthOf).
import test from 'node:test'
import assert from 'node:assert/strict'
import { healthOf } from '../tower.mjs'

test('health lines and a waiting or failed update make the light amber, with the reason', () => {
  const at = new Date().toISOString()
  assert.deepEqual(healthOf({ at, health: [], update: { waiting: false } }), { light: 'green', why: [] })
  assert.deepEqual(healthOf({ at, health: ["Yusra's PC has not copied with this PC since 30 hours ago"], update: { waiting: true, newest: 'abc1234', checked_at: at } }).why,
    ["Yusra's PC has not copied with this PC since 30 hours ago", 'update abc1234 waiting'])
  assert.deepEqual(healthOf({ at, update: { error: 'Telegram: 403' } }).why, ['update: Telegram: 403'])
})
