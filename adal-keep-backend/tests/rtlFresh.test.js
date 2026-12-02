// Arabic, right to left (review 2026-12-02): src/rtl.css had fallen 12 rules behind the pages (left-4, pl-4,
// mr-auto, float-right … stayed on the English side). The build now makes it first (npm prebuild; off:
// ADAL_RTL_GEN=0), and this test fails when a page uses a left/right class that rtl.css does not turn.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'

const FRONT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'adal-keep-frontend')

test('rtl.css turns every left/right class the pages use', () => {
  const r = spawnSync(process.execPath, [path.join(FRONT, 'scripts/gen-rtl.mjs'), '--check'], { encoding: 'utf8', cwd: FRONT })
  assert.equal(r.status, 0, r.stdout + r.stderr)
})
