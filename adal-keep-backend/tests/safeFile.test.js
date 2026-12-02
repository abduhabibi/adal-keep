// A power cut while a state file is written never leaves it empty (services/safeFile.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { writeJsonSafe, readJsonSafe } from '../src/services/safeFile.js'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'safe-file-'))
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('written whole, the one before kept; empty or half after a power cut: the one before is read', () => {
  const f = path.join(dir, 'main-pc.json')
  writeJsonSafe(f, { mode: 'companion', main_url: 'http://192.168.1.6:4000' })
  writeJsonSafe(f, { mode: 'companion', main_url: 'http://192.168.1.15:4000' })
  assert.equal(readJsonSafe(f).main_url, 'http://192.168.1.15:4000')
  assert.equal(JSON.parse(fs.readFileSync(`${f}.bak`, 'utf8')).main_url, 'http://192.168.1.6:4000')
  assert.equal(fs.existsSync(`${f}.tmp`), false)
  fs.writeFileSync(f, '')                         // (cut while written in place by an older version)
  assert.equal(readJsonSafe(f).main_url, 'http://192.168.1.6:4000')
  fs.writeFileSync(f, '{"mode":"compa')           // (half)
  assert.equal(readJsonSafe(f).mode, 'companion')
  // A cut before the rename: the .tmp is half, the file itself still whole.
  writeJsonSafe(f, { n: 1 }); fs.writeFileSync(`${f}.tmp`, '{"n":')
  assert.equal(readJsonSafe(f).n, 1)
  assert.deepEqual(readJsonSafe(path.join(dir, 'none.json'), { none: true }), { none: true })
})

test('off switch: ADAL_SAFE_FILES=0 reads and writes as before', () => {
  process.env.ADAL_SAFE_FILES = '0'
  try {
    const f = path.join(dir, 'b.json')
    writeJsonSafe(f, { a: 1 }); writeJsonSafe(f, { a: 2 })
    assert.equal(fs.existsSync(`${f}.bak`), false)
    fs.writeFileSync(f, '')
    assert.deepEqual(readJsonSafe(f, {}), {})
  } finally { delete process.env.ADAL_SAFE_FILES }
})
