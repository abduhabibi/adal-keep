// Per employee: see / change / delete profiles (2026-12-03). A role saved before keeps both new toggles on.
import test from 'node:test'
import assert from 'node:assert/strict'
import { permNeeded, cleanPerms, PRESETS, seeChangeOn } from '../src/services/staffRoles.js'

test('which toggle each request needs', () => {
  assert.equal(permNeeded('GET', '/profiles'), 'see_profiles')
  assert.equal(permNeeded('GET', '/files/3/download'), 'see_profiles')
  assert.equal(permNeeded('PUT', '/profiles/5'), 'change_profiles')
  assert.equal(permNeeded('POST', '/new-profile/read'), 'change_profiles')
  assert.equal(permNeeded('DELETE', '/profiles/5'), 'delete_profiles')
  assert.equal(permNeeded('POST', '/profiles/5/erase'), 'delete_profiles')
  assert.equal(permNeeded('POST', '/profiles/5/automations/musaned_add/start'), 'run_robots')
  assert.equal(permNeeded('GET', '/settings'), null)
})
test('a role saved before: see and change stay on; the presets; off switch', () => {
  assert.deepEqual([cleanPerms({ delete_profiles: true }).see_profiles, cleanPerms('{}').change_profiles], [true, true])
  assert.equal(cleanPerms({ see_profiles: false }).see_profiles, false)
  for (const p of PRESETS) assert.equal(p.perms.see_profiles, true, p.name)
  process.env.ADAL_PERMS_SEE_CHANGE = '0'
  try { assert.equal(seeChangeOn(), false); assert.equal(permNeeded('GET', '/profiles'), null); assert.equal(permNeeded('PUT', '/profiles/5'), null) } finally { delete process.env.ADAL_PERMS_SEE_CHANGE }
})
