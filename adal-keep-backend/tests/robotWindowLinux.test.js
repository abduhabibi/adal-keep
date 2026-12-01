// The robot window on Linux's screen (2026-12-01, the MacBook Pro): the display found from a service, else headless.
import test from 'node:test'
import assert from 'node:assert/strict'
const { findDisplay, noWindows } = await import('../src/services/noWindows.js')

test('the display: given, else the Wayland socket, else X :0, else none (headless)', () => {
  assert.equal(findDisplay({ env: { WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: '/run/user/1000' } }).what, 'Wayland wayland-0')
  assert.equal(findDisplay({ env: { DISPLAY: ':1' } }).what, 'X :1')
  // A systemd --user service with neither: the socket in the runtime folder.
  const w = findDisplay({ env: {}, uid: 1000, exists: (p) => p === '/run/user/1000/wayland-0' })
  assert.deepEqual(w, { what: 'Wayland wayland-0', env: { WAYLAND_DISPLAY: 'wayland-0', XDG_RUNTIME_DIR: '/run/user/1000' } })
  assert.deepEqual(findDisplay({ env: {}, uid: 1000, exists: (p) => p === '/tmp/.X11-unix/X0' }), { what: 'X :0', env: { DISPLAY: ':0' } })
  assert.equal(findDisplay({ env: {}, uid: 1000, exists: () => false }), null)
})

test('Linux: a window only in Adal Robots with its window on; everything else headless as before', { skip: process.platform !== 'linux' && 'Linux only' }, () => {
  const keep = { ...process.env }
  try {
    delete process.env.ADAL_SHOW_WINDOWS
    process.env.ADAL_ROBOT_PROCESS = '1'; process.env.ADAL_ROBOTS_WINDOW = '1'
    assert.equal(noWindows(), false)
    delete process.env.ADAL_ROBOTS_WINDOW
    assert.equal(noWindows(), true)
    delete process.env.ADAL_ROBOT_PROCESS; process.env.ADAL_ROBOTS_WINDOW = '1'
    assert.equal(noWindows(), true, 'Adal Keep itself (WhatsApp, …) never shows one')
  } finally { process.env = keep }
})
