#!/usr/bin/env node
/**
 * The quick gate (2026-12-01, the owner: "when anything changes, nothing else breaks"): the tests of what an office
 * lives on, in under 5 minutes, before a LAN release is signed (build-lan-release.mjs runs it; --skip-tests skips it).
 *
 *   node adal-keep-backend/scripts/quick-gate.mjs          exit 0 only when every part passed
 *
 *   1. the key test files, side by side (no browser): the start, robots, sync between PCs, backup, CV, the profile
 *      form, the labour ID, updates, the account vault, the access gate, Admin's suspend / unsuspend and usage;
 *   2. the Telegram backup and restore onto a new PC, end to end (scripts/test-backup-restore.mjs).
 * A file named here that does not exist is a failure (a renamed test is not skipped quietly).
 */
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'

const BACK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
export const KEY_TESTS = {
  start: ['safeStart.test.js', 'quietStart.test.js', 'safety.test.js', 'noAutoOpen.test.js', 'neverLocksItself.test.js', 'noPay.test.js', 'quietMove.test.js'],
  robots: ['robotGate.test.js', 'robotGuard.test.js', 'robotOneTab.test.js', 'robotsEverywhere.test.js', 'robotsOff.test.js', 'siteTabs.test.js', 'oneWindowFiveTabs.test.js'],
  sync: ['syncEngine.test.js', 'syncNodes.test.js', 'syncJoin.test.js', 'syncRoleSteady.test.js', 'syncSlots.test.js', 'syncTrust.test.js'],
  backup: ['backupDelta.test.js', 'backupUploads.test.js', 'backupVerify.test.js', 'backupSeal.test.js', 'accountVault.test.js', 'agencyPassword.test.js'],
  cv: ['cvComplete.test.js', 'cvLocal.test.js', 'cvRender.test.js', 'cvFast.test.js'],
  profile_form: ['profileFields.test.js', 'freshForm.test.js'],
  labour_id: ['labourId.test.js', 'labourIdRule.test.js'],
  updates: ['updatesV2.test.js', 'updateSupabaseOnly.test.js', 'lanUpdate.test.js', 'peerUpdate.test.js'],
  access: ['networkGate.test.js', 'cloudGuard.test.js'],
  admin: ['suspendEndToEnd.test.js', 'lockPath.test.js', 'usageNumbers.test.js', 'adminLock.test.js'],
}
const LIMIT_MS = 5 * 60_000

function runNode(args, label) {
  return new Promise(ok => {
    const t0 = Date.now(); let out = ''
    const p = spawn(process.execPath, args, { cwd: BACK, env: { ADAL_ROBOTS_IN_APP: '1', ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] })
    p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { out += d })
    const kill = setTimeout(() => { out += `\n(stopped after ${LIMIT_MS / 60000} minutes)`; p.kill('SIGKILL') }, LIMIT_MS)
    p.on('close', code => { clearTimeout(kill); ok({ label, ok: code === 0, ms: Date.now() - t0, out }) })
  })
}

export async function quickGate({ log = console.log } = {}) {
  const t0 = Date.now()
  const all = Object.values(KEY_TESTS).flat()
  const missing = all.filter(f => !fs.existsSync(path.join(BACK, 'tests', f)))
  // One after the other (side by side on a busy PC, a photo's upload timed out in the end-to-end run).
  const tests = await runNode(['--test', '--test-force-exit', '--test-reporter=spec', '--test-concurrency=4', ...all.filter(f => !missing.includes(f)).map(f => path.join('tests', f))], 'key tests')
  const e2e = await runNode([path.join('scripts', 'test-backup-restore.mjs')], 'backup and restore')
  const failed = [...(missing.length ? [`missing test files: ${missing.join(', ')}`] : [])]
  for (const r of [tests, e2e]) {
    log(`${r.ok ? '✓' : '✗'} ${r.label} (${Math.round(r.ms / 1000)} s)`)
    if (!r.ok) {
      failed.push(r.label)
      const lines = r.out.split('\n').filter(l => /^(✖|not ok|  ✗|FAIL)|failing tests|Error/.test(l)).slice(0, 25)
      log(lines.join('\n') || r.out.slice(-3000))
    }
  }
  const ok = !failed.length
  log(`${ok ? 'PASS' : 'FAIL'} — the quick gate, ${all.length} test files + backup/restore, ${Math.round((Date.now() - t0) / 1000)} s${ok ? '' : ': ' + failed.join('; ')}`)
  return { ok, failed, ms: Date.now() - t0 }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const r = await quickGate()
  process.exit(r.ok ? 0 : 1)
}
