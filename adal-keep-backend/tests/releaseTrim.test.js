// Each release removes what it replaces, keeping the one before it (services/releaseTrim.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { unneeded, namedBy } from '../src/services/releaseTrim.js'

const A = 'a'.repeat(40), B = 'b'.repeat(40), C = 'c'.repeat(40)
const rel = (sha, n, prev) => ({ sha, file: `release/${sha}.tar.gz`, patches: [{ file: `release/patches/${n}-from-x.adalpatch` }],
  programs: [{ name: 'AdalKeep.exe', file: `programs/${n}-AdalKeep.exe`, patch: { file: `programs/patches/${n}.adalpatch` } }],
  online: { file: `online/${n}.tar.gz` }, ...(prev ? { rollback: { manifest: prev, signature: 'x' } } : {}) })

test('the new release and the one before it stay; older ones, their programs and patches go; nothing else is touched', () => {
  const a = rel(A, 'a1'), b = rel(B, 'b1', a), c = rel(C, 'c1', b)
  const files = [...namedBy(a), ...namedBy(b), ...namedBy(c), 'release/latest.json', 'release/early.json', 'release/rollout.json',
    'phone/AdalKeep.apk', 'licenses/1.json', 'billing/payments/1.json', 'programs/zz-old-adal-agent.exe']
  const gone = unneeded([...new Set(files)], c)
  assert.deepEqual(gone.sort(), [`release/${A}.json`, `release/${A}.tar.gz`, 'release/patches/a1-from-x.adalpatch', 'programs/a1-AdalKeep.exe',
    'programs/patches/a1.adalpatch', 'online/a1.tar.gz', 'programs/zz-old-adal-agent.exe'].sort())
  for (const p of ['release/latest.json', 'phone/AdalKeep.apk', 'licenses/1.json', `release/${B}.tar.gz`, `release/${C}.json`, 'programs/b1-AdalKeep.exe']) assert.ok(!gone.includes(p), p)
  assert.deepEqual(unneeded(files, null), [], 'no manifest: nothing')
})
