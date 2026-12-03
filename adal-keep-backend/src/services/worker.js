/**
 * worker.js — runs queued automation jobs, each in its own browser tab.
 *
 * v10 — no agent pool. Every run gets its own tab (tabManager.openRunTab) and
 *       only ever touches that tab, so two runs at once never share a tab or
 *       steer each other's. One run works at the
 *       same time; the rest wait in line and start by themselves, oldest
 *       first, when a slot frees (runQueue.js).
 *
 * v9 — real backoff. A retry's deadline is stored in `updated_at` (a future
 *      ISO timestamp) and readyJobsQuery refuses retry-* jobs until that
 *      deadline passes. BASE is env-configurable and defaults to 2 min.
 *      Permanent errors (LMIS "not in pool" and the like) are not retried.
 */

import { viewOnlyNow } from './openClock.js'
import { robotsInApp, IN_LINE } from './robotsInApp.js'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'
import { getBrowser, openBrowserIfAny } from './browser.js'
import { needPerson, askCaptcha, doneWith, waiting, isWaiting, onWait, onTaskExpired, keepWhile, forgetRun } from './attention.js'
import { runFullWorkflow } from './lmisWorkflow.js'
import { decideAgencyActions } from './jev/agencyManager.js'
import { getActiveEmployee } from './activeEmployee.js'
import { isAppLocked } from './subscription.js'
import { towerHeld } from './tower.js'
import { plainReason, workflowName, withInternetCheck } from './runOutcome.js'
import { openRunTab, forgetRunTab, tabOfRun, handTabToPerson, findRunTab, activeRunIds, keepingRunIds, tidySiteTabs, hostOf, codeBoxUp, spaceForRun, peerOf, tabAnswers, closeTarget } from './tabManager.js'
import { registerTab, unregisterTab, noteLink } from './bandwidth.js'
import { createRunQueue } from './runQueue.js'
import { reportRuns } from './busy.js'
import { isCancelled, clearCancelled, markCancelled } from './cancellation.js'
import { assertPoliceReady } from './verification.js'
import { inCallback } from './steadyLoad.js'
import { nobodyAsked as isNobodys } from './personPress.js'
import { startRunClock, LIMIT_NOTE, RUN_LIMIT_MS } from './runLimit.js'
import { begin as beginHistory, finishRun as finishHistory, prune as pruneHistory, closeStale as closeStaleHistory } from './runHistory.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SAFE_STORAGE_DIR = path.join(__dirname, '../../data/SafeStorage')

// How many runs may work at the same time, each in its own tab.
// One agent at a time: it gets the whole internet, and nothing else competes with it.
const MAX_RUNS           = 1
const POLL_MS            = 5000
// Retry backoff: attempt 1 waits this long, attempt 2 waits 4× this.
const AGENCY_INTERVAL_MS = 30 * 60 * 1000   // 30 min
const AGENCY_PROFILE_LIMIT = Number(process.env.AGENCY_PROFILE_LIMIT || 200)

// Errors retrying can never fix. Add LMIS/companion-specific permanent
// reasons here so they don't burn attempts on a 2-minute loop.

let _interval      = null
let _agencyTimer   = null
let _agencyRunning = false

// --------------------------------------------------------------------------
// One small beep for every call, and nothing more: no voice, no alarm, no
// window. What the call is about shows in the notification bar.
// --------------------------------------------------------------------------
let _lastBeep = 0
export function beep() {
  if (Date.now() - _lastBeep < 3000 || process.env.ADAL_NO_SOUND === '1') return     // several calls at once: one beep
  _lastBeep = Date.now()
  try {
    let cmd, args
    // Windows' own soft notification sound; the plain beep only where it is missing.
    if (process.platform === 'win32') { cmd = 'powershell'; args = ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', "$f=\"$env:WINDIR\\Media\\Windows Notify System Generic.wav\"; if (Test-Path $f) { (New-Object Media.SoundPlayer $f).PlaySync() } else { [console]::beep(880,120) }"] }
    else if (process.platform === 'darwin') { cmd = 'afplay'; args = ['/System/Library/Sounds/Tink.aiff'] }
    else { cmd = 'paplay'; args = ['/usr/share/sounds/freedesktop/stereo/message.oga'] }
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.on('error', () => {})
    child.unref()
  } catch {}
}

/** One gentle sound per run, not per step (asked on 2026-11-21): its next human steps are quiet tasks. */
const _beeped = new Set()
export function beepFor(runId) {
  const id = Number(runId)
  if (_beeped.has(id)) return false
  _beeped.add(id)
  beep()
  return true
}
export const _forgetBeep = (runId) => _beeped.delete(Number(runId))

// A human step nobody answered in 10 minutes (attention.js): the run stops
// before its next step — nothing half-sent — and waits, paused, for a person
// to press Continue. Its tab stays as it is.
const _expired = new Set()
export const pausedForNoAnswer = (runId) => _expired.has(Number(runId))
export const NO_ANSWER = 'No answer for 10 minutes: paused before anything was sent. Press Continue when someone is there.'
let _expiryHooked = false
function hookTaskExpiry(db) {
  if (_expiryHooked) return
  _expiryHooked = true
  // A person is at its tab now (the live view, a click): the call stays, never paused under their hand.
  keepWhile((id) => { const p = tabOfRun(id); return !!p && Date.now() - Math.max(p.__adalLookedAt || 0, p.__adalInputAt || 0) < 60000 })
  onTaskExpired(async (runId, task) => {
    const row = await db('automation_queue').where('id', runId).first('status').catch(() => null)
    if (row?.status !== 'running') return          // paused already: only its task goes
    _expired.add(Number(runId))
    markCancelled(runId)
    console.log(`[worker] run #${runId}: "${task?.title}" had no answer for 10 minutes — pausing`)
  })
}

export const _hookTaskExpiryForTest = (db) => { _expiryHooked = false; hookTaskExpiry(db) }

// --------------------------------------------------------------------------
// File resolution
// --------------------------------------------------------------------------
async function resolveFilePaths(db, profileId) {
  // The newest file of that field that is really on disk. Files are kept as a
  // path under the program, in SafeStorage, or (moved in from another system,
  // attached by a run) with their full address — storedFilePath knows them all.
  const { storedFilePath } = await import('./musanedPreflight.js')
  const pick = async (fieldName, only) => {
    const q = db('files')
      .join('profile_fields', 'files.profile_field_id', 'profile_fields.id')
      .where('profile_fields.profile_id', profileId)
      .andWhere('profile_fields.name', fieldName)
    if (only) q.where(only)
    const rows = await q.select('files.path').orderBy('files.id', 'desc').limit(20)
    for (const r of rows) { const abs = r.path && storedFilePath(r.path); if (abs) return abs }
    return null
  }
  const get = (fieldName) => pick(fieldName)
  const getPassportImage = () => pick('Passport', function () {
    this.where('files.mimetype', 'like', 'image/%')
      .orWhere('files.path', 'like', '%.jpg')
      .orWhere('files.path', 'like', '%.jpeg')
      .orWhere('files.path', 'like', '%.png')
      .orWhere('files.path', 'like', '%.webp')
  })
  // The LMIS passport field takes a PDF. Use the newest passport PDF; fall back to
  // the newest passport file when the profile has no PDF (the job makes one).
  const getPassportPdf = () => pick('Passport', function () {
    this.where('files.mimetype', 'application/pdf').orWhere('files.path', 'like', '%.pdf')
  })

  return {
    photoPath: await get('Photo'),
    passportPath: (await getPassportPdf()) || (await get('Passport')),
    passportImagePath: await getPassportImage(),
    fullBodyPath: await get('Full Body Photo'),
    slipPath: await get('Slip'),
    // LMIS contract documents (lmisContract.js).
    contractPath: (await get('Contract (EPRO + Candidate signed)')) || (await get('Contract (PRO + Employer signed)')) || (await get('Contract')),
    insurancePath: await get('Insurance'),
    governmentIdPath: await get('Government ID'),
    visaPath: await get('Visa'),
  }
}

/** Agency choices the Wafid form uses (Settings → Wafid). */
async function wafidSettings(db) {
  const rows = await db('settings').whereIn('key', ['agency_email', 'wafid_city', 'wafid_issue_place', 'wafid_position']).catch(() => [])
  const get = (k) => String(rows.find(r => r.key === k)?.value || '').trim()
  return { email: get('agency_email'), city: get('wafid_city') || 'Addis Ababa', issuePlace: get('wafid_issue_place') || 'ADDIS ABABA', position: get('wafid_position') || 'House Maid' }
}

/** Agency choices the visa and insurance forms use (Settings, keys visa_* / insurance_*). */
async function visaSettings(db) {
  const rows = await db('settings').where('key', 'like', 'visa_%').orWhere('key', 'like', 'insurance_%').orWhere('key', 'agency_email').catch(() => [])
  return Object.fromEntries(rows.map(r => [r.key, String(r.value ?? '').trim()]))
}

// --------------------------------------------------------------------------
// Run execution — one run, one tab
// --------------------------------------------------------------------------
/** A run gets one try: it fails here and says why. A person presses it again. */
async function recordFailure(db, job, errText) {
  const why = await withInternetCheck(errText)
  await db('automation_queue').where('id', job.id).update({
    status: 'failed',
    pause_reason: why,
    finished_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })
  console.log(`[worker] run #${job.id} failed: ${why}`)
  if (['insurance_certificate', 'tasheer_schedule'].includes(job.workflow_id)) await import('./insuranceCertificate.js').then(m => m.settleMembers(db, job.id, 'failed', `the shared certificate (run #${job.id}) failed`)).catch(() => {})
  await noteFailure(db, job, why).catch(e => console.warn('[worker] note failed:', e.message))
}

/** Her profile says what went wrong, once (the same failure again adds nothing). */
async function noteFailure(db, job, errText) {
  const line = `${workflowName(job.workflow_id)}: ${plainReason(errText)}`
  const row = await db('profiles').where('id', job.profile_id).first('notes')
  if (String(row?.notes || '').split('\n').pop().endsWith(line)) return
  const dated = `[${new Date().toISOString().slice(0, 10)}] ${line}`
  await db('profiles').where('id', job.profile_id).update({ notes: row?.notes ? `${row.notes}\n${dated}` : dated, updated_at: new Date().toISOString() })
}

/**
 * Run one claimed job in the tab it owns. Returns true when the run paused
 * for a person (sign-in, OTP, Submit, SAVE): its tab then stays open for them.
 */
/** What a log line moves on its run (writeLog): updated_at, when running, at most once a minute. Off: ADAL_LOG_TOUCHES=0. */
export const logTouch = (row, ts = Date.now()) => process.env.ADAL_LOG_TOUCHES !== '0' && row?.status === 'running' && ts - new Date(row.updated_at || 0).getTime() >= 60e3 ? { updated_at: new Date(ts).toISOString() } : {}

async function executeRun(db, page, job) {
  const runId = job.id

  // One write at a time: steps log without waiting, and two read-modify-writes
  // at once used to drop lines.
  let logChain = Promise.resolve()
  const onLog = (level, msg) => { if (/^✓/.test(msg)) doneWith(runId); const ts = Date.now(); return (logChain = logChain.then(() => writeLog(level, msg, ts)).catch(() => {})) }
  const writeLog = async (level, msg, ts) => {
    const row = await db('automation_queue').where('id', runId).first()
    let log = []
    try { log = JSON.parse(row?.log || '[]') } catch {}
    log.push({ ts, level, msg })
    if (log.length > 200) log = log.slice(-200)
    // A working run's last sign of life is its last log line (review 2026-12-02): updated_at moves with it, only while
    // it is running (a waiting run's own times — a retry's, a sign-in's — stay). Off: ADAL_LOG_TOUCHES=0.
    // (At most once a minute: updated_at also tells the online copy what changed — Main's Wi-Fi is thin.)
    const touch = logTouch(row, ts)
    await db('automation_queue').where('id', runId).update({ log: JSON.stringify(log), ...touch })
  }

  const handleCancelled = async () => {
    // Stopped because a human step had no answer for 10 minutes: paused, not cancelled.
    if (_expired.delete(Number(runId))) {
      try {
        await db('automation_queue').where('id', runId).update({ status: 'paused', pause_reason: NO_ANSWER, updated_at: new Date().toISOString() })
        await onLog('warn', `⏸ ${NO_ANSWER}`)
      } catch {}
      return true
    }
    try {
      await db('automation_queue').where('id', runId).update({
        status: 'cancelled',
        pause_reason: _limited.has(runId) ? LIMIT_NOTE : 'Cancelled by user',
        finished_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      await onLog('warn', _limited.has(runId) ? `⛔ ${LIMIT_NOTE[0].toUpperCase()}${LIMIT_NOTE.slice(1)} — run stopped` : '⛔ Cancelled by user — run stopped')
    } catch {}
  }

  // Cancelled while it was waiting for the browser: never start it.
  if (isCancelled(runId)) { await handleCancelled(); return false }

  // The robots' self-test (robotSelfTest.js): no girl, no profile — its tab, a page read only, held, done.
  if (job.workflow_id === 'robot_selftest') {
    const r = await (await import('./robotSelfTest.js')).selfTestRun(page, { runId, log: onLog, holdMs: Number(JSON.parse(job.context || '{}').hold_ms) || 60000 })
    const now = new Date().toISOString()
    await db('automation_queue').where('id', runId).update(r.ok ? { status: 'done', pause_reason: r.reason, finished_at: now, updated_at: now } : { status: 'failed', pause_reason: r.error, finished_at: now, updated_at: now })
    console.log(`[worker] run #${runId} (self-test): ${r.ok ? r.reason : 'FAILED — ' + r.error}`)
    return false
  }

  const profile = await db('profiles').where('id', job.profile_id).first()
  if (!profile) throw new Error('Profile not found')

  const files    = await resolveFilePaths(db, job.profile_id)
  const savedCtx = JSON.parse(job.context || '{}')

  const musanedStage = (() => {
    if (!job.workflow_id.startsWith('musaned')) return 'start'
    if (savedCtx.musanedStage) return savedCtx.musanedStage
    if (job.status !== 'paused')               return 'start'
    if (!job.pause_reason)                     return 'start'
    if (job.pause_reason.startsWith('awaiting-musaned-')) return job.pause_reason
    return 'start'
  })()

  const isMusaned = job.workflow_id.startsWith('musaned')
  const isWafid = job.workflow_id.startsWith('wafid')
  const isVisa = job.workflow_id.startsWith('mofa')
  const isInsurance = job.workflow_id.startsWith('insurance')
  const isTasheer = job.workflow_id.startsWith('tasheer')
  // The visa platform's, insurance's and Tasheer's sign-in captcha is a picture on their own site: pictures on.
  // Musaned and Wafid have Google's reCAPTCHA, whose pictures always come (tabManager: Google's captcha hosts);
  // their own pages' pictures stay off — on a slow line they were most of each page (2026-11-24). Steps that
  // need a picture (a contract PDF, Wafid's slip) switch them on themselves.
  void isMusaned; void isWafid
  page.__adalAllowImages = isVisa || isInsurance || isTasheer
  console.log(
    `[worker] run #${runId} image policy: ` +
    (page.__adalAllowImages
      ? `ALLOW (${job.workflow_id} — its captcha is a picture)`
      : isMusaned || isWafid ? "BLOCK except Google's reCAPTCHA (bandwidth saver)" : 'BLOCK (bandwidth saver)')
  )

  const notify = async (title, body, level = 'info', opts = {}) => {
    try {
      // A human step (sign-in, code, captcha, Save) is a task of the run (attention.js),
      // gone when answered or after 10 minutes: no lasting notice for it.
      const human = !!(opts.login || opts.confirm)
      const [taskId] = human ? [Date.now()] : await db('tasks').insert({
        type: 'automation', title, description: body || '',
        status: 'pending', profile_id: job.profile_id, assigned_to: 1,
        is_ai_created: true, created_at: new Date().toISOString(), payload: JSON.stringify({ run: runId }),
      })
      console.log(`[notify] ${level.toUpperCase()} ${title}`)
      // The phones hear it at once (live link), not at their next look —
      // except an Enjaz captcha: that goes to the phones only after 30 s on the PC (askCaptcha).
      if (!(opts.login && /^mofa/.test(String(job.workflow_id || '')))) import('./liveChannel.js').then(L => L.broadcast({ t: 'ring', id: Number(taskId?.id ?? taskId) || 0, title, description: String(body || '').slice(0, 300), profile_id: job.profile_id, run: runId, at: Date.now() })).catch(() => {})
      if (onLog) await onLog(level, `🔔 ${title}`)
      // A sign-in, code or reCAPTCHA waits for a person: it stays in the bar
      // until the run goes on (its next "✓"). Paused runs show from the queue.
      const raised = opts.login ? await import('./browser.js').then(b => b.raiseForPerson(opts.login?.target ? opts.login : page)) : false
      if (human) needPerson(runId, title, raised ? `In the Adal Robots window on this PC. ${body || ''}` : body, { confirm: !!opts.confirm })
      beepFor(runId)
    } catch (e) {
      console.error('[notify] failed:', e.message)
    }
  }

  let activeEmployee = null
  try { activeEmployee = await getActiveEmployee(db) } catch {}

  const ctx = {
    runId,
    profileId: job.profile_id,
    workflowId: job.workflow_id,
    profileName: profile.full_name || `Profile #${job.profile_id}`,
    profile,
    employeeName: activeEmployee?.name || '',
    activeEmployee,
    login_value:       savedCtx.login_value || '',
    login_password:    savedCtx.login_password || '',
    account_name:      savedCtx.account_name || '',   // (an LMIS code from the phone names its account)
    account_id:        savedCtx.account_id || job.account_id || null,
    musaned_username:  savedCtx.musaned_username || '',
    musaned_password:  savedCtx.musaned_password || '',
    musaned_name:      savedCtx.musaned_name || '',
    cv_template_id:    savedCtx.cv_template_id || null,
    visa_username:     savedCtx.visa_username || '',
    visa_password:     savedCtx.visa_password || '',
    visa_name:         savedCtx.visa_name || '',
    insurance_username: savedCtx.insurance_username || '',
    insurance_password: savedCtx.insurance_password || '',
    insurance_name:    savedCtx.insurance_name || '',
    tasheer_username:  savedCtx.tasheer_username || '',
    tasheer_password:  savedCtx.tasheer_password || '',
    tasheer_name:      savedCtx.tasheer_name || '',
    tasheer: isTasheer ? await import('./tasheer.js').then(m => m.tasheerSettings(db)) : null,
    musanedStage,
    labor_id:          profile.labor_id || '',
    destination_country: profile.destination_country || '',
    photoPath:    files.photoPath,
    passportPath: files.passportPath,
    passportImagePath: files.passportImagePath,
    fullBodyPath: files.fullBodyPath,
    slipPath:     files.slipPath,
    contractPath: files.contractPath,
    insurancePath: files.insurancePath,
    governmentIdPath: files.governmentIdPath,
    visaPath:     files.visaPath,
    onLog,
    notify,
    wafid: isWafid ? await wafidSettings(db) : null,
    visa: isVisa ? await visaSettings(db) : null,
    insurance: isInsurance ? await visaSettings(db) : null,
    // Make insurance for several: everyone on one certificate (this profile first).
    group: (isInsurance || isTasheer) && Array.isArray(savedCtx.group_ids) && savedCtx.group_ids.length > 1
      ? (await db('profiles').whereIn('id', savedCtx.group_ids)).sort((a, b) => savedCtx.group_ids.indexOf(a.id) - savedCtx.group_ids.indexOf(b.id))
      : null,
  }

  ctx.page = page
  ctx.db = db
  // A follow-up task for a person (no sound: notify rings).
  ctx.addTask = async (title, description = '') => {
    try {
      await db('tasks').insert({
        type: 'automation', title, description, status: 'pending', profile_id: job.profile_id,
        assigned_to: 1, is_ai_created: true, created_at: new Date().toISOString(),
      })
    } catch (e) { console.error('[worker] task failed:', e.message) }
  }
  ctx.isCancelled = () => isCancelled(runId)
  // Enjaz (the visa platform): the captcha goes to this PC first (a Windows
  // notification with its picture); nobody in 30 s → to the phones. Nobody in
  // 10 minutes → its task goes and the run is paused (attention.js, hookTaskExpiry).
  const enjaz = /^mofa/.test(String(job.workflow_id || ''))
  const ringPhones = (opts) => import('./liveChannel.js').then(L => L.broadcast({ t: 'ring', id: Date.now(), title: opts?.title || 'Type the captcha', profile_id: job.profile_id, run: runId, at: Date.now() })).catch(() => {})
  const stillAsked = () => waiting().some(w => w.run_id === Number(runId) && w.asks)
  ctx.askCaptcha = (image, answer, opts) => {
    askCaptcha(runId, image, answer, enjaz ? { ...opts, phoneAfterMs: 30_000 } : opts)
    const first = beepFor(runId)
    if (!enjaz) { if (first) ringPhones(opts); return }
    clearTimeout(ctx._toPhones)
    ctx._toPhones = setTimeout(() => {
      if (!stillAsked()) return
      console.log(`[worker] run #${runId}: the captcha was not typed on the PC in 30 s — to the phones`)
      ringPhones(opts)
    }, 30_000)
  }
  // A code asked by notification and not answered in time (Tasheer, 10 minutes):
  // the call goes from the bar and the phones, and its task is closed.
  ctx.forgetCaptcha = () => {
    doneWith(runId, { force: true })
    db('tasks').where({ status: 'pending', payload: JSON.stringify({ run: runId }) }).where('title', 'like', '%code%')
      .update({ status: 'done', updated_at: new Date().toISOString() }).catch(() => {})
  }
  // A field the run cannot do without: asked as a task, kept on the profile,
  // and the run goes on. No answer in 10 minutes: the run is paused (it stops here).
  ctx.askField = (column, title, choices) => new Promise((resolve, reject) => {
    const watch = setInterval(() => { if (isCancelled(runId)) { clearInterval(watch); reject(Object.assign(new Error('Stopped'), { cancelled: true })) } }, 1000)
    watch.unref?.()
    needPerson(runId, title)
    ctx.askCaptcha(null, async (text) => {
      clearInterval(watch)
      await db('profiles').where('id', job.profile_id).update({ [column]: text, updated_at: new Date().toISOString() })
      ctx.profile = { ...ctx.profile, [column]: text }
      doneWith(runId)
      resolve(text)
    }, { title, choices, label: 'Answer' })
  })
  // A run writes what it found into the profile's notes (dated), and may set
  // a few profile fields with it.
  // (A busy database: tried again once after 3 s.) → true when written, false when not.
  ctx.noteProfile = async (text, fields = {}) => {
    for (let i = 0; i < 2; i++) {
      try {
        const row = await db('profiles').where('id', job.profile_id).first('notes')
        const line = `[${new Date().toISOString().slice(0, 10)}] ${text}`
        const notes = row?.notes ? `${row.notes}\n${line}` : line
        await db('profiles').where('id', job.profile_id).update({ ...fields, notes, updated_at: new Date().toISOString() })
        return true
      } catch (e) { console.error(`[worker] note failed${i ? '' : ' (again in 3 s)'}:`, e.message); if (!i) await new Promise(r => setTimeout(r, 3000)) }
    }
    return false
  }

  try { await noteLink(page) } catch {}
  try { await registerTab(runId, page) } catch {}

  try {
    await db('automation_queue').where('id', runId).update({
      status: 'running',
      started_at: new Date().toISOString(),
    })
    await onLog('info', page.__adalReused
      ? `▶ Run #${runId} took the free tab already open on ${hostOf(page.__adalReused)} (no other run uses it) and goes to its page`
      : `▶ Run #${runId} working in its own browser tab (no other run uses it)`)
    page.__adalReused = null

    const result = await runFullWorkflow(page, ctx)

    // Stopped at 10 minutes meanwhile: its end is written already and stays (a late answer never puts it back).
    if (_limited.has(runId)) return false
    if (isCancelled(runId)) {
      await handleCancelled()
      return false
    }
    // The PC it worked on went away: it ends here, said plainly (one try; nothing is sent again by itself).
    const went = !(result.ok && result.done) && await pcGone(db, job)
    if (went) { await recordFailure(db, job, went); return false }

    // The person finished the last step themselves and the run saw it.
    if (result.ok && result.done) {
      if (result.reason) await onLog('info', `✓ Finished: ${result.reason}`).catch(() => {})
      await db('automation_queue').where('id', runId).update({
        status: 'done',
        pause_reason: result.reason || null,   // finished with a reason (e.g. registered on Musaned by another agency)
        finished_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      console.log(`[worker] run #${runId} done`)
      return false
    }

    if (result.ok) {
      const pauseReason = result.pauseReason || 'awaiting-human-submit'
      await db('automation_queue').where('id', runId).update({
        status: 'paused',
        pause_reason: pauseReason,
        updated_at: new Date().toISOString(),
      })
      console.log(`[worker] run #${runId} paused: ${pauseReason}`)
      return true
    }

    // ---- Failure: retry vs permanent ----
    const errText = result.error || result.reason || ''
    if (await lostAndBack(db, job, page, errText)) return false
    await recordFailure(db, job, errText)
    return false
  } catch (e) {
    if (_limited.has(runId)) return false
    if (e?.cancelled || isCancelled(runId)) {
      await handleCancelled()
      return false
    }
    const gone = await pcGone(db, job)
    if (!gone && await lostAndBack(db, job, page, e.message)) return false
    await recordFailure(db, job, gone || e.message)
    return false
  }
}

/**
 * Claim → own tab → run. What happens to the tab afterwards depends on how
 * the run ended:
 *   paused (a person is needed)  → stays, still owned by the run
 *   waiting to retry             → stays, the retry continues in it
 *   failed                       → stays OPEN so the operator can see what
 *                                  LMIS/Musaned showed, but is released
 *   cancelled                    → closed
 * Never throws: whatever happens is written to the run's row.
 */
/** A run nobody pressed goes to a free, strong Companion (its context says so from now on). */
// Robots run on the PC itself, never handed to another PC over the office network (the owner,
// 2026-11-24; by themselves since 2026-11-25: selfAssign.js). ADAL_LAN_ROBOTS=0 is the emergency off switch.
const LAN_ROBOTS = process.env.ADAL_LAN_ROBOTS !== '0'

async function sendToFreeCompanion(db, job) {
  try {
    const rb = await import('./remoteBrowsers.js')
    const busy = new Set()
    for (const r of await db('automation_queue').where('status', 'running').whereNot('id', job.id).select('context')) {
      try { const d = JSON.parse(r.context || '{}').on_device; if (d) busy.add(d) } catch {}
    }
    const dev = rb.freeStrongDevice(busy, Date.now(), (await import('./officeHealth.js')).ownVersion())
    if (!dev) return
    let ctx = {}
    try { ctx = JSON.parse(job.context || '{}') } catch {}
    ctx.on_device = dev
    job.context = JSON.stringify(ctx)
    const { seal } = await import('./accountVault.js')
    await db('automation_queue').where('id', job.id).update({ context: seal(job.context) })
    console.log(`[worker] run #${job.id}: this PC's browser is closed — a free Companion does it`)
  } catch (e) { console.warn('[worker] no Companion for it:', e.message) }
}

/** A run another PC does for the one it came from (sharePower.js): out of sight there. */
function helpedRun(job) {
  try { return !!JSON.parse(job.context || '{}').quiet } catch { return false }
}

/** The Adal Companion this run was started on (its robot works there), or ''. */
function onDevice(job) {
  try { return String(JSON.parse(job.context || '{}').on_device || '') } catch { return '' }
}

/**
 * The browser this run works in: the Companion's it was started on when that
 * PC is on the office network (services/remoteBrowsers.js), else this PC's.
 */
async function browserForJob(db, job, { quiet = false } = {}) {
  const dev = onDevice(job)
  if (dev) {
    const rb = await import('./remoteBrowsers.js')
    const sp = await import('./sharePower.js')
    let next = []
    try { next = JSON.parse(job.context || '{}').place_order || [] } catch {}
    // The chosen PC, then the next best ones (a run that starts; one that goes on stays where its tab is), then this one.
    for (const id of quiet ? [dev] : [dev, ...next.filter(x => x !== dev)]) {
      try {
        // Never a Companion installing an update or restarting (sharePower.ready).
        const d = rb.liveDevices().find(x => x.id === id)
        if (d && !sp.ready(d, sp.ownPower())) throw new Error(d.updating ? `${d.name} is installing an update` : `${d.name} does not answer now or is on another release (${d.version || '?'})`)
        const b = await rb.browserForDevice(id, { quiet: true })
        if (id !== dev) await movedTo(db, job, id)
        if (!quiet) await appendLog(db, job.id, `Working in ${rb.deviceOf(b)?.name || 'the other PC'}'s robot browser (out of sight there)${rb.stepsOf(b)}`)
        return b
      } catch (e) {
        if (!quiet) await appendLog(db, job.id, `Not on ${rb.nameOf(id) || 'that PC'} (${e.message}) — ${next.length && id === dev ? 'the next best PC' : 'on this PC instead'}`, 'warn')
      }
    }
    if (!quiet) await movedTo(db, job, '')
  }
  return getBrowser()
}

/** The tab or browser was lost before anything was sent: back in line, once (services/lostBrowser.js). */
async function lostAndBack(db, job, page, message) {
  try {
    const line = await (await import('./lostBrowser.js')).backInLine(db, job, page, message)
    if (line) { await appendLog(db, job.id, line, 'warn'); console.warn(`[worker] run #${job.id}: ${line}`) }
    return !!line
  } catch { return false }
}

/** The PC this run worked on went away while it did (remoteBrowsers.watchOver): the words for it, or ''. */
async function pcGone(db, job) {
  const dev = onDevice(job)
  if (!dev) return ''
  try {
    const rb = await import('./remoteBrowsers.js')
    if (!rb.lostLately(dev)) return ''
    const name = rb.nameOf(dev) || 'The other PC'
    // Its PC answers: it did not go away (the run's own error stands) — remoteBrowsers.pcAnswers; off: ADAL_GONE_CHECK=0.
    if (rb.goneCheckOn() && await rb.pcAnswers(dev)) { console.warn(`[worker] run #${job.id}: ${name}'s browser connection broke, the PC is there — not "went away"`); return '' }
    // Started again by a person, it chooses anew.
    let ctx = {}
    try { ctx = JSON.parse(job.context || '{}') } catch {}
    delete ctx.placed; delete ctx.place_order; delete ctx.on_device; delete ctx.helped_by; delete ctx.helped_for
    job.context = JSON.stringify(ctx)
    const { seal } = await import('./accountVault.js')
    await db('automation_queue').where('id', job.id).update({ context: seal(job.context) }).catch(() => {})
    return `${name} went away (switched off, or off the network) while it worked. Nothing is sent again by itself: look whether it is saved on the site, then start it again`
  } catch { return '' }
}

/** The run works on another PC than first chosen ('' = this one). */
async function movedTo(db, job, id) {
  let ctx = {}
  try { ctx = JSON.parse(job.context || '{}') } catch {}
  if (id) ctx.on_device = id; else { delete ctx.on_device; delete ctx.helped_by }
  job.context = JSON.stringify(ctx)
  const { seal } = await import('./accountVault.js')
  await db('automation_queue').where('id', job.id).update({ context: seal(job.context) }).catch(() => {})
}

async function appendLog(db, id, msg, level = 'info') {
  try {
    const row = await db('automation_queue').where('id', id).first('log')
    let log = []
    try { log = JSON.parse(row?.log || '[]') } catch {}
    if (!Array.isArray(log)) log = []
    log.push({ ts: Date.now(), level, msg })
    await db('automation_queue').where('id', id).update({ log: JSON.stringify(log) })
  } catch {}
}

export const _limited = new Set()   // runs stopped by the 10-minute limit
/** The run is stopped: cooperatively first (its next step ends it), and for good here when it is stuck. */
export async function stopAtLimit(db, job, page) {
  _limited.add(job.id)
  markCancelled(job.id)
  console.log(`[worker] run #${job.id} (${job.workflow_id}) ${LIMIT_NOTE} — stopped, its tab released`)
  const now = new Date().toISOString()
  try {
    await db('automation_queue').where('id', job.id).whereIn('status', ['running', 'pending', 'paused']).update({ status: 'cancelled', pause_reason: LIMIT_NOTE, finished_at: now, updated_at: now })
    await appendLog(db, job.id, `⛔ ${LIMIT_NOTE[0].toUpperCase()}${LIMIT_NOTE.slice(1)} (${Math.round(RUN_LIMIT_MS / 60000)} min is the most a robot works at one task) — the tab is released`, 'warn')
  } catch (e) { console.warn(`[worker] run #${job.id}: could not write the stop: ${e.message}`) }
  try { await page?.close?.() } catch {}
}

/**
 * One run per girl and site across the agency's PCs (Umar's runClaims.js, through claimBridge.js): asked just before
 * the run starts; another PC doing it → the row waits in line again (a minute), said in its log; released in any case.
 */
// A run put back in line the moment it was claimed (no step worked) is not claimed again at once: it rests 30 s, and
// its third bounce in 3 minutes is said once in the log (2026-12-03, Yusra's PC: two Musaned runs "started — 1/8
// working" over and over, nothing done). Off: ADAL_BOUNCE_GUARD=0.
const _rest = new Map(), _bounces = new Map()
const bounceGuardOn = () => process.env.ADAL_BOUNCE_GUARD !== '0'
function notBefore(id, ms) { if (bounceGuardOn()) _rest.set(Number(id), Date.now() + ms) }
function resting(id) { const t = _rest.get(Number(id)); if (!t) return false; if (t > Date.now()) return true; _rest.delete(Number(id)); return false }
/** The run's browser is this PC's own (a Companion's robots, or its own name): never "handed to its own robots". */
export const selfDevice = (rb, job) => bounceGuardOn() && (_ownSlot !== null || myNames().includes(String(rb.nameOf(onDevice(job))).toLowerCase()))
export const _bounceForTest = { notBefore, resting, bounced, clear: () => { _rest.clear(); _bounces.clear() } }
async function bounced(db, job, startedAt) {
  if (!bounceGuardOn() || Date.now() - startedAt > 5000) return
  const row = await db('automation_queue').where('id', job.id).first('status').catch(() => null)
  if (row?.status !== 'pending') return
  notBefore(job.id, 30000)
  const now = Date.now(), list = (_bounces.get(Number(job.id)) || []).filter(t => now - t < 3 * 60e3)
  list.push(now); _bounces.set(Number(job.id), list)
  if (list.length === 3) console.warn(`[worker] run #${job.id} was put back in line ${list.length} times in 3 min without a step — it rests 30 s each time`)
}

async function claimedRun(db, job) {
  const t0 = Date.now()
  try { return await claimedRun0(db, job) } finally { await bounced(db, job, t0) }
}
async function claimedRun0(db, job) {
  const { claimForRun, releaseForRun } = await import('./claimBridge.js')
  const c = await claimForRun(db, job)
  if (c && c.ok === false) {
    await db('automation_queue').where({ id: job.id, status: 'running' }).update({ status: 'pending', started_at: null, pause_reason: `Waiting for ${c.by || 'another PC'}`, updated_at: new Date(Date.now() + 60000).toISOString() }).catch(() => {})
    await appendLog(db, job.id, `not started here: ${c.why || `${c.by || 'another PC'} is doing it`}`, 'info').catch(() => {})
    return
  }
  let result = 'failed'
  noteRunHere(job.id, true)
  try { const r = await (testRunner() ? testRun(db, job) : runJob(db, job)); result = 'done'; return r } finally { noteRunHere(job.id, false); await releaseForRun(db, job, result) }
}

// A test seam (Hamza's brain test, scripts/brain): ADAL_BRAIN_TEST_RUNNER=<module> does the run instead of a site —
// its default export (db, job) → { ok, note }; the row is marked done / failed here. Never set outside a test.
let _testRunner
const testRunner = () => (_testRunner === undefined ? (_testRunner = process.env.ADAL_BRAIN_TEST_RUNNER || null) : _testRunner)
async function testRun(db, job) {
  // ADAL_BRAIN_POWER=<json [{ id, name, cores, mem_gb, free_gb, load }]>, the main PC's id '': the real choice of the PC
  // (selfAssign, as a run on the main PC makes it) — the runner reads it in job.context (helped_by / on_device).
  if (process.env.ADAL_BRAIN_POWER) {
    try {
      const pcs = JSON.parse(fs.readFileSync(process.env.ADAL_BRAIN_POWER, 'utf8')).map(p => ({ answers: true, lan: true, browser: true, at: Date.now(), ...p }))
      const line = await (await import('./selfAssign.js')).selfAssign(db, job, { pcs, tabs: {}, running: {}, home: null })
      if (line) await appendLog(db, job.id, line, 'info').catch(() => {})
    } catch (e) { await appendLog(db, job.id, `brain test: no PC chosen (${e.message})`, 'warn').catch(() => {}) }
  }
  const mod = await import(testRunner())
  let r
  try { r = await mod.default(db, job) } catch (e) { r = { ok: false, note: e.message } }
  await appendLog(db, job.id, r?.note || (r?.ok ? 'done (test runner)' : 'failed (test runner)'), r?.ok ? 'info' : 'error').catch(() => {})
  await db('automation_queue').where({ id: job.id }).update({ status: r?.ok ? 'done' : 'failed', updated_at: new Date().toISOString() })
  return r
}

// A run that did not start (runPrecheck.js): a notice (the 🔔 list) and the live ring (the 3-s toast on every window).
const busyTold = new Set()   // runs told once that this PC is busy
/**
 * Too busy here and another PC's own robots are up and idle: the run goes there AT ONCE, said in plain words on the
 * run, its card and every window (2026-12-03: .6 at 100 % — Defender, Firefox, Word — held a Musaned run 91 s while
 * Yusra's PC sat at 3 %). → the line said, or '' (nobody idle: it waits here as before). Off: ADAL_BUSY_HANDOFF=0.
 */
export async function busyHandOff(db, job, reason = 'cpu', { me = process.env.ADAL_PC_NAME || os.hostname() } = {}) {
  if (process.env.ADAL_BUSY_HANDOFF === '0' || !runWherePressed()) return ''
  const to = (await import('./remoteBrowsers.js')).idleRobotsPC({ not: [me] })
  if (!to) return ''
  let ctx = {}
  try { ctx = JSON.parse(job.context || '{}') } catch {}
  delete ctx.on_device; delete ctx.helped_by; delete ctx.placed
  const { seal } = await import('./accountVault.js')
  await db('automation_queue').where('id', job.id).update({ status: 'pending', started_at: null, pause_reason: `${PRESSED}${to.name}`, context: seal(JSON.stringify(ctx)), updated_at: new Date().toISOString() })
  const line = `Running on ${to.name}, ${me} is too busy (${reason === 'cpu' ? 'processor' : 'memory'})`
  await appendLog(db, job.id, `➡️ ${line}`, 'warn')
  await notNow(db, job, line, { moved: true })
  console.warn(`[precheck] run #${job.id}: ${line}`)
  return line
}

export const PASSPORT_FIRST_LINE = 'Add her passport picture in Adal Keep first, then press Musaned again.'
/** No passport picture for a Musaned Add candidate: the run fails before any tab, said on the card and as a notice. */
export async function noPassportFirst(db, job) {
  if (process.env.ADAL_PASSPORT_FIRST === '0' || job?.workflow_id !== 'musaned_add_candidate' || !(job.profile_id > 0)) return false
  let files
  try { files = await resolveFilePaths(db, job.profile_id) } catch { return false }   // (not known: as before)
  if (files.passportImagePath || files.passportPath) return false
  // On record but not on this PC yet (its copy still coming): said so.
  const onRecord = await db('files').join('profile_fields', 'files.profile_field_id', 'profile_fields.id')
    .where({ 'profile_fields.profile_id': job.profile_id, 'profile_fields.name': 'Passport' }).first('files.id').catch(() => null)
  const pc = process.env.ADAL_PC_NAME || os.hostname()
  const line = onRecord ? `Her passport picture is not on ${pc} yet (still copying) — press Musaned again in a few minutes.` : PASSPORT_FIRST_LINE
  const now = new Date().toISOString()
  await db('automation_queue').where('id', job.id).update({ status: 'failed', pause_reason: `No passport picture: ${line}`.slice(0, 250), finished_at: now, updated_at: now })
  await appendLog(db, job.id, `⛔ No passport picture — ${line}`, 'warn')
  try {
    const name = (await db('profiles').where('id', job.profile_id).first('full_name').catch(() => null))?.full_name || 'A girl'
    const title = `⛔ ${name}: ${line}`.slice(0, 250)
    const [taskId] = await db('tasks').insert({ type: 'automation', title, description: `chosen|${job.profile_id}|NO PASSPORT #${job.id}`, status: 'pending', profile_id: job.profile_id, assigned_to: 1, is_ai_created: true, created_at: now, payload: JSON.stringify({ run: job.id, precheck: true, line }) })
    import('./liveChannel.js').then(L => L.broadcast({ t: 'chosen', id: Number(taskId?.id ?? taskId) || 0, profile_id: job.profile_id, name, stage: 'not started', title })).catch(() => {})
    import('./fcmPush.js').then(F => F.pushToPhones(db, { type: 'chosen', profile_id: job.profile_id, name, stage: 'not started', title })).catch(() => {})
  } catch {}
  console.warn(`[worker] run #${job.id}: no passport picture — not started`)
  return true
}

async function notNow(db, job, line, { moved = false } = {}) {
  try {
    const name = (await db('profiles').where('id', job.profile_id).first('full_name').catch(() => null))?.full_name || 'A girl'
    const title = (moved ? `➡️ ${name}: ${line}` : `⛔ ${name}: not started — ${line}`).slice(0, 250)
    // (2026-12-01, the owner did not see it: a ring alone shows on no window.) The notice feed every window and phone
    // reads (chosenNotify.js: 'chosen|…' rows → the 3-s toast on every PC's window, the 🔔 list, a phone push).
    const key = `chosen|${job.profile_id}|NOT STARTED #${job.id}`
    const [taskId] = await db('tasks').insert({ type: 'automation', title, description: key, status: 'pending', profile_id: job.profile_id, assigned_to: 1, is_ai_created: true, created_at: new Date().toISOString(), payload: JSON.stringify({ run: job.id, precheck: true, line }) })
    import('./liveChannel.js').then(L => L.broadcast({ t: 'chosen', id: Number(taskId?.id ?? taskId) || 0, profile_id: job.profile_id, name, stage: 'not started', title })).catch(() => {})
    import('./fcmPush.js').then(F => F.pushToPhones(db, { type: 'chosen', profile_id: job.profile_id, name, stage: 'not started', title })).catch(() => {})
  } catch (e) { console.warn('[precheck] notice not made:', e.message) }
}

async function runJob(db, job) {
  _limited.delete(job.id)
  let page = null, historyId = null
  // She has arrived (a night check or a run queued before): not worked, ended with why (services/girlTracker.js; off: ADAL_ARRIVED=0).
  if (job?.profile_id > 0 && await (await import('./girlTracker.js')).isArrived(db, job.profile_id)) {
    await db('automation_queue').where('id', job.id).update({ status: 'cancelled', pause_reason: 'She has arrived — not worked', finished_at: new Date().toISOString(), updated_at: new Date().toISOString() }).catch(() => {})
    return
  }
  try {
    // A run the scanner queued (nobody pressed a button now):
    // never opens Brave itself. While Brave is closed it waits, and it goes
    // on once Brave is open again. Brave that a person closed (or quit Adal
    // Keep) stays closed.
    // (A person's press counts from then on, through restarts: services/personPress.js.)
    // Meant for a Companion's browser whose own Adal Robots are up: they do it, there — this PC never drives that
    // browser from here (2026-12-03; DESKTOP-10RD4GN's Musaned runs driven from .6 and cut). Off: ADAL_NO_REMOTE_WHEN_ROBOTS=0.
    if (onDevice(job) && process.env.ADAL_NO_REMOTE_WHEN_ROBOTS !== '0' && runWherePressed()) {
      const rb = await import('./remoteBrowsers.js')
      // (Never to itself: a Companion's own robots meeting a run marked for its own browser handed it to "their own
      // robots" — themselves — and took it again at once, "started — 1/8 working" over and over, 2026-12-03 Yusra's PC.
      // That run is simply worked here, in its own browser. Off with the guard: ADAL_BOUNCE_GUARD=0.)
      if (selfDevice(rb, job)) await movedTo(db, job, '')
      else if (rb.robotsUpOn(onDevice(job))) {
        const name = rb.nameOf(onDevice(job))
        await db('automation_queue').where('id', job.id).update({ status: 'pending', pause_reason: `${PRESSED}${name}`, started_at: null, updated_at: new Date().toISOString() })
        await appendLog(db, job.id, `${name}'s own robots do it there (not driven from this PC)`).catch(() => {})
        console.log(`[worker] run #${job.id}: ${name}'s own Adal Robots are up — handed to them`)
        return
      }
    }
    const nobodyAsked = isNobodys(job)
    // Nobody pressed it and this PC's browser is closed: a free, strong Companion does it.
    if (chooserOn() && LAN_ROBOTS && nobodyAsked && !onDevice(job) && !(await openBrowserIfAny())) await sendToFreeCompanion(db, job)
    if (nobodyAsked && !onDevice(job) && !(await openBrowserIfAny())) {
      const at = new Date(Date.now() + 2 * 60000).toISOString()
      await db('automation_queue').where('id', job.id).update({
        status: 'pending',
        pause_reason: WAIT_BROWSER,
        updated_at: at,
      })
      return
    }
    // The best PC of the office, chosen by itself at the start (services/selfAssign.js, under a second). Any trouble: here.
    let alone = true
    if (chooserOn()) try {
      const { selfAssign } = await import('./selfAssign.js')
      const line = await selfAssign(db, job, { log: (m) => { alone = m === 'one PC'; if (!alone) console.log(`[share] run #${job.id}: ${m}`) } })
      if (line) { alone = false; await appendLog(db, job.id, line); console.log(`[share] run #${job.id}: ${line}`) }
    } catch (e) { console.warn(`[share] run #${job.id} stays where it is:`, e.message) }
    // Under 4 cores and no other PC can take it: it runs here, said in its log (never stopped silently, never waiting).
    try {
      const H = await import('./hardware.js')
      const hw = H.hardwareNow()
      if (chooserOn() && !onDevice(job) && hw.cores < H.MIN_CORES && process.env.ADAL_HW_GATE !== '0') {
        const note = `This PC has ${hw.cores} core${hw.cores === 1 ? '' : 's'} and no stronger office PC ${alone ? 'answers' : 'is free'} now: it runs here, slower`
        await appendLog(db, job.id, note)
        console.warn(`[hardware] run #${job.id}: ${note}`)
      }
    } catch (e) { console.warn(`[hardware] run #${job.id}: core check skipped (${e.message})`) }
    // One LMIS per account (services/lmisOne.js): where this account's LMIS is
    // open already, the run works there — never a second sign-in on another PC.
    if (peerOf(job.workflow_id) === 'lmis') {
      try {
        let acct = job.account_id
        let ctx = {}
        try { ctx = JSON.parse(job.context || '{}') } catch {}
        if (!acct) acct = ctx.account_id
        const home = await (await import('./lmisOne.js')).lmisHome(db, acct)
        if (home && home.device !== onDevice(job)) {
          if (home.device) ctx.on_device = home.device
          else { delete ctx.on_device; delete ctx.quiet }
          job.context = JSON.stringify(ctx)
          const { seal } = await import('./accountVault.js')
          await db('automation_queue').where('id', job.id).update({ context: seal(job.context) })
          await appendLog(db, job.id, `LMIS for this account is open on ${home.name} — working there (one LMIS per account)`)
        }
      } catch (e) { console.warn(`[worker] run #${job.id}: where LMIS is open could not be checked (${e.message})`) }
    }
    // Can this PC do it now (runPrecheck.js, about a second, no site visited)? Not able: it does not start — paused with
    // one plain line, a notice, and another able PC named; a person presses Start again (no retry by itself).
    if (!onDevice(job)) {
      const P = await import('./runPrecheck.js')
      const c = await P.precheck(db, job, { pc: process.env.ADAL_PC_NAME || (await import('os')).default.hostname() })
      // Too busy now (processor, memory): it waits in line on this PC, said once on this PC and the phones — never
      // moved, never "press Start again" (2026-12-01). (The old choosing: ADAL_RUN_CHOOSER=1.)
      // Too busy here and another PC's own robots are up and idle: it goes there AT ONCE, said in plain words
      // (2026-12-03: .6 at 100 % — Defender, Firefox, Word — held a Musaned run 91 s while Yusra's PC sat at 3 %).
      // Off: ADAL_BUSY_HANDOFF=0 (it waits in line here, as before).
      if (!c.ok && ['cpu', 'memory'].includes(c.reason) && await busyHandOff(db, job, c.reason)) return
      if (!c.ok && !chooserOn() && ['cpu', 'memory'].includes(c.reason)) {
        // (Its "Pressed on <this PC>" back — taken off when it was claimed — so no other PC takes it meanwhile.)
        await db('automation_queue').where('id', job.id).update({ status: 'pending', updated_at: new Date().toISOString(), ...(_ownSlot !== null && runWherePressed() ? { pause_reason: pressedHereTag() } : {}) })
        notBefore(job.id, 30000)   // (looked at again in 30 s — not claimed again the same second)
        if (!busyTold.has(job.id)) {
          busyTold.add(job.id)
          const line = `${c.line.replace(/ — wait or use another PC| — close programs you don't need, or use another PC/, '')} — this one starts when it is free`
          await appendLog(db, job.id, `⏳ ${line}`, 'warn')
          await notNow(db, job, line)
          console.warn(`[precheck] run #${job.id} waits in line here: ${line}`)
        }
        return
      }
      if (!c.ok) {
        const other = chooserOn() && ['cpu', 'memory', 'robots'].includes(c.reason) ? await P.otherAble() : ''
        const line = `${c.line}${other ? ` — ${other} can do it now` : ''}`
        await db('automation_queue').where('id', job.id).update({ status: 'paused', pause_reason: `Not started: ${line}`.slice(0, 250), updated_at: new Date().toISOString() })
        await appendLog(db, job.id, `⛔ Not started: ${line}`, 'warn')
        await notNow(db, job, line)
        console.warn(`[precheck] run #${job.id} not started: ${line}`)
        return
      }
      if (c.note) await appendLog(db, job.id, `ℹ️ ${c.note}`)
    }
    // Musaned's Add candidate needs her passport picture for its pre-check: without it the run does not start — no tab
    // touched, said plainly (2026-12-03, Yusra's PC: an empty "Candidate pre-check" with greyed fields looked stuck).
    // Off: ADAL_PASSPORT_FIRST=0 (the pre-check is left to a person, as before).
    if (await noPassportFirst(db, job)) return
    // Where it works, written on the run: its card says "… on <PC>" (off: ADAL_RUN_PC_LINE=0).
    if (process.env.ADAL_RUN_PC_LINE !== '0') await appendLog(db, job.id, `ℹ️ Working on ${process.env.ADAL_PC_NAME || (await import('os')).default.hostname()}`).catch(() => {})
    // The robot history (services/runHistory.js): who started it, where, and (in finally) how it ended.
    historyId = await beginHistory(db, {
      run_id: job.id, workflow_id: job.workflow_id, profile_id: job.profile_id,
      profile_name: (await db('profiles').where('id', job.profile_id).first('full_name').catch(() => null))?.full_name,
      employee: (await getActiveEmployee(db).catch(() => null))?.name,
    })
    const browser = await browserForJob(db, job)
    if (historyId) {
      const dev = (await import('./remoteBrowsers.js')).deviceOf(browser)
      if (dev?.name) await db('run_history').where('id', historyId).update({ pc: String(dev.name).slice(0, 80) }).catch(() => {})
    }
    // After a server restart the run finds the tab it worked in again.
    await findRunTab(browser, job.id, job.workflow_id, { bySite: false }).catch(() => null)
    // Otherwise a free tab already on the site (signed in), else a new one.
    // A portal account other than the main one works in its own browser space (its own sign-in).
    const space = await spaceForRun(db, browser, job).catch(e => { console.warn(`[worker] run #${job.id}: no space of its own (${e.message})`); return null })
    await (await import('./oneSitePage.js')).pageForRun(job.workflow_id, { log: (msg, level) => { appendLog(db, job.id, msg, level || 'info').catch(() => {}) } })
    page = await openRunTab(browser, job.id, { workflowId: job.workflow_id, busyRuns: await activeRunIds(db), keepRuns: await keepingRunIds(db), space, quiet: helpedRun(job) })
    // A Companion's tab that does not answer in 5 s (its browser's CDP is stuck): the run works on this PC
    // instead, at once — not 5 minutes on a blank page and "detached Frame" at the end (2026-11-23).
    if (onDevice(job) && !(await tabAnswers(page, 5000))) {
      const rb = await import('./remoteBrowsers.js')
      await appendLog(db, job.id, `${rb.deviceOf(browser)?.name || 'The Companion'}'s Adal Browser tab does not answer — working on the main PC instead`, 'warn')
      forgetRunTab(job.id)
      page.close().catch(() => {})
      let ctx = {}
      try { ctx = JSON.parse(job.context || '{}') } catch {}
      delete ctx.on_device; delete ctx.helped_by
      job.context = JSON.stringify(ctx)
      const { seal } = await import('./accountVault.js')
      await db('automation_queue').where('id', job.id).update({ context: seal(job.context) }).catch(() => {})
      const here = await getBrowser()
      const space2 = await spaceForRun(db, here, job).catch(() => null)
      page = await openRunTab(here, job.id, { workflowId: job.workflow_id, busyRuns: await activeRunIds(db), keepRuns: await keepingRunIds(db), space: space2, quiet: true })
    }
    // A tab taken on this PC that does not answer (2026-11-25, Main: a run started in a dead sign-in tab and hung):
    // closed, a fresh one at once.
    if (!onDevice(job) && page.__adalReused && !(await tabAnswers(page, 5000))) {
      await appendLog(db, job.id, 'The tab on the site does not answer — closed, a fresh one opened', 'warn')
      console.warn(`[worker] run #${job.id}: its tab (${page.url().slice(0, 60)}) does not answer — closed, a fresh one opened`)
      const dead = page
      forgetRunTab(job.id)
      page = await openRunTab(await getBrowser(), job.id, { workflowId: job.workflow_id, space, quiet: true, fresh: true })
      await closeTarget(dead)
    }
    // Which account the tab is: its title starts with the account's name.
    try {
      const { labelTab, accountLabel } = await import('./robotCheck.js')
      let acct = job.account_id
      if (!acct) { try { acct = JSON.parse(job.context || '{}').account_id } catch {} }
      const peer = peerOf(job.workflow_id)
      if (peer) {
        const label = await accountLabel(db, peer, acct)
        await labelTab(page, label)
        if (historyId && label) await db('run_history').where('id', historyId).update({ account: label.slice(0, 80) }).catch(() => {})
      }
    } catch {}
    // Never longer than 10 minutes of the robot's own work (services/runLimit.js): past it the run is stopped
    // for good, its tab released, and the queue goes on — even when the workflow itself is stuck.
    const clock = startRunClock({ waiting: () => isWaiting(job.id) })
    const work = executeRun(db, page, job).then(() => 'done', (e) => { if (!_limited.has(job.id)) throw e; return 'limit' })
    work.catch(() => {}).finally(() => { if (_limited.has(job.id)) setTimeout(() => _limited.delete(job.id), 1000).unref?.() })
    try {
      const first = await Promise.race([work, clock.hit.then(() => 'limit')])
      if (first === 'limit') await stopAtLimit(db, job, page)
    } finally { clock.stop() }
  } catch (e) {
    // Could not start at all: no browser, profile deleted, ...
    console.error(`[worker] run #${job.id} could not start: ${e.message}`)
    try { await recordFailure(db, job, e.message) } catch {}
  } finally {
    // The row's end, with the picture of the tab while it is still open.
    await finishHistory(db, job.id, page)
    const row = await db('automation_queue').where('id', job.id).first().catch(() => null)
    // Where this account is signed in now: its next runs go there (services/signInHome.js).
    try {
      if (row && (row.status === 'done' || (row.status === 'paused' && /-human-|epro-save/.test(String(row.pause_reason || ''))))) {
        const { rememberHome } = await import('./signInHome.js')
        let acct = job.account_id
        if (!acct) { try { acct = JSON.parse(job.context || '{}').account_id } catch {} }
        rememberHome(peerOf(job.workflow_id), acct, onDevice(job))
      }
    } catch {}
    try {
      // Done, failed or cancelled: the tab stays open for the person.
      doneWith(job.id, { keepCaptcha: row?.status === 'paused' })
      if (['cancelled', 'failed', 'done'].includes(row?.status)) {
        forgetRunTab(job.id)
        // One tab for the site: the extra ones runs opened there close.
        const b = onDevice(job) ? await browserForJob(db, job, { quiet: true }).catch(() => null) : await openBrowserIfAny().catch(() => null)
        if (b) await tidySiteTabs(b, job.workflow_id, await keepingRunIds(db), await activeRunIds(db)).catch(() => {})
      }
      // paused / pending (retry): the tab stays with the run; while a
      // person works in it, file dialogs open normally again.
      else { const t = tabOfRun(job.id); if (t) handTabToPerson(t) }
    } catch {}
    try { await unregisterTab(job.id) } catch {}
    clearCancelled(job.id)
    _expired.delete(Number(job.id))
    if (row?.status !== "paused") { forgetRun(job.id); _forgetBeep(job.id) }
  }
}

// --------------------------------------------------------------------------
// Run queue — which waiting run starts next
// --------------------------------------------------------------------------
/** pause_reason patterns of pending runs that wait until `updated_at`. */
export const WAIT_REASONS = ['Retry %', 'Waiting for %']

/**
 * Pending runs that may start now. A retry is only handed out after its
 * backoff deadline (stored in `updated_at` by recordFailure). Without this
 * check, retries fired on the very next poll and the browser looked like it
 * was reloading mid-workflow.
 */
export function readyJobsQuery(db) {
  const now = new Date().toISOString()
  // View-only ("Open until" passed, services/openClock.js): no new run starts; one already working finishes.
  if (viewOnlyNow(db)) return db('automation_queue').whereRaw('1 = 0')
  return db('automation_queue')
    .where('status', 'pending')
    .where(function () {
      // Runs with no wait → always ready.
      this.where(function () {
        this.whereNull('pause_reason')
          .orWhere(function () { for (const p of WAIT_REASONS) this.andWhere('pause_reason', 'not like', p) })
      })
      // Retries and runs sent back to wait (e.g. "Waiting for Adal Browser
      // to be open") → ready only once their wait time (`updated_at`) is
      // reached. Without this a waiting run was claimed again at once and
      // logged "started" over a thousand times.
      .orWhere(function () {
        this.where(function () { for (const p of WAIT_REASONS) this.orWhere('pause_reason', 'like', p) })
          .andWhere('updated_at', '<=', now)
      })
    })
}

const _hasPriority = new WeakMap()
async function queueHasPriority(db) {
  if (_hasPriority.get(db) !== true) _hasPriority.set(db, await db.schema.hasColumn('automation_queue', 'priority').catch(() => false))
  return _hasPriority.get(db)
}

/** A run's lane: its site and account ('musaned:3'); runs of one lane share one tab, one after another. '' = none. */
export function laneOf(job) {
  const peer = peerOf(job?.workflow_id)
  if (!peer) return ''
  let acct = job.account_id
  if (!acct) { try { acct = JSON.parse(job.context || '{}').account_id } catch {} }
  return `${peer}:${acct ? Number(acct) || String(acct) : 'main'}`
}

/**
 * Claim the oldest ready run, skipping runs this process is still finishing
 * and runs of a lane (site + account) another run holds now (`lanes`).
 */
/** A run waits in its site's tab for a person to sign in (a captcha, a code, a tick): not for a Save. */
export const SIGN_IN_WAIT = /^awaiting-[a-z]+-(login|captcha|otp|code|robot|precheck|agency-picker)$/
const SIGN_IN_FRESH_MS = 30 * 60e3

/**
 * Lanes held by a run paused for a sign-in in the last 30 minutes: the next run of that site and
 * account would only need the same sign-in (2026-11-23: 20 Musaned runs one after another, each
 * paused at the same reCAPTCHA, each one more beep and one more notice). It waits; once the person
 * signs in, the paused run goes on, ends, and the next one starts in the signed-in tab.
 */
export async function signInLanes(db, now = Date.now(), { tabLive = _tabLive } = {}) {
  const since = new Date(now - SIGN_IN_FRESH_MS).toISOString()
  const rows = await db('automation_queue').where('status', 'paused').where('updated_at', '>', since)
    .select('id', 'workflow_id', 'account_id', 'context', 'pause_reason').catch(() => [])
  // Only while its tab is really there: a run whose browser is gone (closed, restarted) holds nothing
  // (2026-11-24: the robot browser died, 4 runs stayed "waiting for the sign-in" and held 25 others).
  // (Also a sign-in nobody answered in 10 minutes, NO_ANSWER: its tab still waits at the box — the next run
  // would only open a second sign-in tab beside it and call again.)
  const lanes = new Set(rows.filter(r => (SIGN_IN_WAIT.test(String(r.pause_reason || '')) || /^No answer for /.test(String(r.pause_reason || ''))) && tabLive(r.id)).map(laneOf).filter(Boolean))
  // Forms waiting for a person's Save: each holds a tab with its filled form (8 Musaned tabs on this PC,
  // 2026-11-24, gigabytes on a weak PC). At most a few per site and account; the next run waits in line
  // until a person saves one (nothing is lost, nothing is filled twice).
  const saves = await db('automation_queue').where('status', 'paused').where('pause_reason', 'like', 'awaiting-%-save')
    .select('id', 'workflow_id', 'account_id', 'context').catch(() => [])
  const count = {}
  for (const r of saves) if (tabLive(r.id)) { const l = laneOf(r); if (l) count[l] = (count[l] || 0) + 1 }
  for (const [l, n] of Object.entries(count)) if (n >= maxSaveWaiting()) lanes.add(l)
  return lanes
}
/** How many forms may wait for Save per site and account: 3, 2 on a PC of 4 cores or fewer (ADAL_MAX_SAVE_WAITING). */
// One page a site (oneSitePage.js, 2026-11-26): one form waits for its Save, the next run of that site waits for it.
export const maxSaveWaiting = () => Number(process.env.ADAL_MAX_SAVE_WAITING) || (process.env.ADAL_ONE_PAGE !== '0' ? 1 : (os.cpus()?.length || 2) <= 4 ? 2 : 3)

/** The run's tab is open in a browser this PC is connected to. */
export function runTabLive(runId) {
  const t = tabOfRun(runId)
  try { return !!t && t.browser?.()?.connected !== false } catch { return false }
}

/**
 * After a restart: each paused run's tab (its form waiting for Save, its sign-in) is found again in the robot
 * browser (the tab carries the run's name), so the limits above count it and the run goes on in it.
 */
export async function adoptWaitingTabs(db) {
  const browser = await openBrowserIfAny().catch(() => null)
  if (!browser) return 0
  let n = 0
  for (const r of await db('automation_queue').where('status', 'paused').select('id', 'workflow_id').catch(() => [])) {
    if (await findRunTab(browser, r.id, r.workflow_id, { bySite: false }).catch(() => null)) n++
  }
  if (n) console.log(`[worker] ${n} waiting run(s) found their tab again after the restart`)
  return n
}

let _tabLive = (id) => runTabLive(id)
export const _setTabLiveForTest = (fn) => { _tabLive = fn || ((id) => runTabLive(id)) }
const SIGN_IN_GIVE_UP_MS = 6 * 3600e3
/**
 * A run paused for a sign-in whose tab is gone (its browser closed or died, the server restarted) never stays
 * paused for ever: it goes back in line at its step, opens the browser and the site's sign-in again, and calls
 * the person once more. Past 6 hours nobody expects it: it ends, saying why. At start and every minute.
 */
export async function reviveSignIns(db, now = Date.now(), { tabLive = _tabLive } = {}) {
  const rows = await db('automation_queue').where('status', 'paused').select('id', 'pause_reason', 'updated_at').catch(() => [])
  let back = 0, ended = 0
  for (const r of rows) {
    if (!SIGN_IN_WAIT.test(String(r.pause_reason || '')) || tabLive(r.id)) continue
    const at = Date.parse(r.updated_at || '') || 0
    const iso = new Date(now).toISOString()
    if (now - at > SIGN_IN_GIVE_UP_MS) {
      ended += await db('automation_queue').where({ id: r.id, status: 'paused' }).update({ status: 'cancelled', pause_reason: 'Nobody signed in within 6 hours (its browser was closed meanwhile): start it again', finished_at: iso, updated_at: iso }).catch(() => 0)
    } else {
      // Pending with its step kept (pause_reason): it goes on from the sign-in.
      back += await db('automation_queue').where({ id: r.id, status: 'paused' }).update({ status: 'pending', updated_at: iso }).catch(() => 0)
    }
  }
  if (back) console.log(`[worker] ${back} run(s) waiting for a sign-in had lost their browser — back in line, the sign-in opens again`)
  if (ended) console.log(`[worker] ${ended} run(s) waiting for a sign-in for over 6 hours without a browser — ended`)
  return { back, ended }
}

/**
 * Lanes of the runs working now, as the database says (one Musaned tab per account: the second run waits in line
 * until the first ends — also one another program of this PC started). One not touched for 15 minutes holds nothing.
 */
export async function workingLanes(db, mine = [], now = Date.now()) {
  const rows = await db('automation_queue').where('status', 'running').where('started_at', '>', new Date(now - 15 * 60e3).toISOString())
    .select('id', 'workflow_id', 'account_id', 'context').catch(() => [])
  return new Set(rows.map(laneOf).filter(Boolean))
}

// ── Pressed at another PC: that PC's own Adal Robots does it (the owner, 2026-12-01: "a run started on that PC works
// there"). The run carries pause_reason "Pressed on <PC name>" (a run in line, not a wait). A PC's robots that are not
// that PC leave it 90 s (it takes it there, the row comes back through the copying); then they take it as before. A
// Companion's robots take those pressed on it even while the main PC is on. Off: ADAL_RUN_WHERE_PRESSED=0.
export const PRESSED = 'Pressed on '
export const runWherePressed = (env = process.env) => env.ADAL_RUN_WHERE_PRESSED !== '0'
export const HAND_MS = 90000
// No choosing of a PC (the owner, 2026-12-01: "remove the brain that chooses for the intelligent PC"): a run works on
// the PC whose window pressed it, in its own robot window — never moved to a stronger or free PC, never handed on after
// 90 s. ADAL_RUN_CHOOSER=1: the old choosing (selfAssign, a free Companion, the 90-s hand-over).
export const chooserOn = (env = process.env) => env.ADAL_RUN_CHOOSER === '1'
const myNames = () => [process.env.ADAL_PC_NAME, os.hostname()].filter(Boolean).map(s => String(s).toLowerCase())
/** Pressed at another PC and still its turn there (a row of the queue). Pure but for the clock and the names. */
export function pressedElsewhere(row, now = Date.now(), names = myNames()) {
  const r = String(row?.pause_reason || '')
  if (!runWherePressed() || !r.startsWith(PRESSED)) return false
  if (names.includes(r.slice(PRESSED.length).trim().toLowerCase())) return false
  if (!chooserOn()) return true   // that PC's, for as long as it waits (no hand-over)
  // (From when it was pressed: a Continue on an old run sets updated_at — its created_at is long past.)
  return now - new Date(row.updated_at || row.created_at || 0).getTime() < HAND_MS
}
export const pressedHereTag = () => `${PRESSED}${process.env.ADAL_PC_NAME || os.hostname()}`
export const pressedHereTags = () => [...new Set([process.env.ADAL_PC_NAME, os.hostname()].filter(Boolean).map(n => `${PRESSED}${n}`))]
let _pressedOnly = false
/** A Companion while the main PC is on: only the runs pressed on it (adal-robots.mjs hereGate). */
export function setPressedOnly(v) { _pressedOnly = !!v }

// The columns of a run in line, its log cut to its start (where "Auto-discovered by scanner" stands): the polls look at
// up to 50 runs every few seconds (lightLoops above). → [cols] for .select(), or null (off / not known: '*').
// (The table's columns are read each time: a small PRAGMA, and a migration may add one.)
export async function lightJobColumns(db) {
  if (!lightLoops()) return null
  try {
    const all = Object.keys(await db('automation_queue').columnInfo())
    if (!all.includes('log')) return null
    return [...all.filter(c => c !== 'log').map(c => `automation_queue.${c}`), db.raw('substr(automation_queue.log, 1, 600) as log')]
  } catch { return null }
}

// Several runs at once on a PC that can (the owner, 2026-12-01: "if it can make 2 simply then do it, up to 10"):
// each in its own tab of the one robot window. Off: ADAL_PARALLEL_RUNS=0 (one at a time).
const parallelOn = () => process.env.ADAL_PARALLEL_RUNS !== '0' && process.env.ADAL_ROBOT_PROCESS === '1'
let _cap = null
const capacityNumber = () => { if (!_cap) { _cap = { n: 1 }; import('./capacity.js').then(C => { _cap = C; C.startCapacity({ runs: () => _runs?.snapshot().running.length || 0 }) }).catch(() => {}) } return _cap.capacityNow ? _cap.capacityNow().n : 1 }
let _roomSaid = ''
async function roomForOneMore(working) {
  try {
    const [C, P] = await Promise.all([import('./capacity.js'), import('./runPrecheck.js')])
    const c = C.capacityNow()
    const r = C.mayStartMore({ working, n: c.n, cpu: P.cpuBusy(), freeMB: os.freemem() / 1048576, totalMB: os.totalmem() / 1048576 })
    if (!r.ok && r.why !== _roomSaid) { _roomSaid = r.why; console.log(`[capacity] no other run starts now — ${r.why}; ${working} working go on`) }
    if (r.ok) _roomSaid = ''
    return r.ok
  } catch { return false }
}

const _toldClosed = new Set()
async function closedWait(db) {
  const C = await import('./personClosed.js')
  if (!C.closedByPerson()) { _toldClosed.clear(); return false }
  try {
    const rows = await readyJobsQuery(db).orderBy('id', 'asc').limit(10).select('id', 'pause_reason', 'updated_at', 'created_at')
    for (const r of rows) {
      if (_toldClosed.has(r.id) || pressedElsewhere(r)) continue
      _toldClosed.add(r.id)
      // Not pressed on a PC (a phone's, the scanner's): the strongest open PC takes it (phoneRuns.js).
      const P = await import('./phoneRuns.js')
      if (!String(r.pause_reason || '').startsWith(PRESSED) && P.phoneRunsOn() && runWherePressed()) {
        const pc = await P.choosePC({ closed: true })
        if (pc) {
          await db('automation_queue').where({ id: r.id, status: 'pending' }).update({ pause_reason: `${PRESSED}${pc.name}`, updated_at: new Date().toISOString() })
          await appendLog(db, r.id, `➡️ Running on ${pc.name} — the robot window here was closed`)
          continue
        }
        await appendLog(db, r.id, `⏸ ${P.NOBODY_LINE} — every PC's robot window is closed`)
        continue
      }
      await appendLog(db, r.id, `⏸ ${C.OPEN_LINE} — the robot window was closed`)
    }
  } catch {}
  return true
}

export async function claimNextJob(db, exclude = [], lanes = new Set(), { wait = null, profiles = new Set() } = {}) {
  if (isAppLocked()) return null // trial over and not unlocked: no runs start
  if (towerHeld()) return null   // Adal support held the robots on this PC (Admin → Fleet → Suspend)
  // Closed by the person (personClosed.js): no run starts — each would open the robot window. They wait, said once.
  if (await closedWait(db)) return null
  lanes = new Set([...lanes, ...(await signInLanes(db)), ...(await workingLanes(db, exclude))])
  for (let i = 0; i < 5; i++) {
    const q = readyJobsQuery(db)
    if (exclude.length) q.whereNotIn('id', exclude)
    // A Companion's robots (startWorker queueOnly): only the runs put in line on this PC — the last three digits of
    // a row's id are the slot of the PC that made it (sync/ids.js). Another PC's runs are never taken here.
    if (_ownSlot !== null) {
      // (Its own queue — or, the main PC on, only what was pressed on this PC: its own robots do that.)
      // (Its every name: ADAL_PC_NAME and its computer name — a press is tagged with the computer name, pressedPC.js.)
      const here = runWherePressed() ? pressedHereTags() : null
      // (Any case: a press tagged "Desktop-10rd4gn" is this PC's too.)
      const lower = here?.map(t => t.toLowerCase()), marks = lower?.map(() => '?').join(', ')
      if (_pressedOnly && here) q.whereRaw(`lower(pause_reason) in (${marks})`, lower)
      else if (here) q.where(function () { this.whereRaw('id >= ? AND (id % 1000) = ?', [1e15, _ownSlot]).orWhereRaw(`lower(pause_reason) in (${marks})`, lower) })
      else q.whereRaw('id >= ? AND (id % 1000) = ?', [1e15, _ownSlot])
    }
    // The highest priority first (a person moved it up, Robot history → Waiting), then the oldest.
    if (await queueHasPriority(db)) q.orderBy('priority', 'desc')
    const light = await lightJobColumns(db)
    if (light) q.select(light)
    const rows = await q.orderBy('id', 'asc').limit(lanes.size || profiles.size || runWherePressed() ? 50 : 1)
    let row = rows.find(r => !lanes.has(laneOf(r)) && !pressedElsewhere(r) && !profiles.has(Number(r.profile_id)) && !resting(r.id))
    if (!row) return null
    // A run only the scanner asked for, the robot browser closed: it waits in line, it is not started and put back
    // (2026-11-25, Main: two such runs "started — 1/1 working" in the same second, again and again).
    if (wait && isNobodys(row) && !onDevice(row) && await wait(row)) continue
    const now = new Date().toISOString()
    const updated = await db('automation_queue')
      .where('id', row.id)
      .andWhere('status', 'pending')
      .update({ status: 'running', started_at: now, updated_at: now, ...(String(row.pause_reason || '').startsWith(PRESSED) ? { pause_reason: null } : {}) })
    if (updated === 1) {
      const pressedHere = _ownSlot !== null && pressedHereTags().map(t => t.toLowerCase()).includes(String(row.pause_reason || '').toLowerCase())
      if (light) row = (await db('automation_queue').where('id', row.id).first()) || row   // the whole run, its log too
      // Pressed on this PC, done by its own robots: in its own browser, here (never driven from afar, never moved).
      if (pressedHere) { let c = {}; try { c = JSON.parse(row.context || '{}') } catch {} delete c.on_device; c.placed = 1; row = { ...row, context: JSON.stringify(c) }; console.log(`[worker] run #${row.id} was pressed on this PC: its own robots do it here`) }
      return { ...row, status: 'running' }
    }
  }
  return null
}

// Adal Robots (robots/adal-robots.mjs) on a weak PC: no new run starts while the processor is over 80 % busy
// (the run waits in line; the PC's person comes first). Set by the program that runs the robots; none = always.
let _claimGate = null, _gateAt = 0, _gateOk = true
export function setClaimGate(fn) { _claimGate = fn; _gateAt = 0 }
async function mayClaim() {
  if (!_claimGate) return true
  if (Date.now() - _gateAt < 4000) return _gateOk          // looked at a moment ago
  _gateAt = Date.now()
  try { _gateOk = !!(await _claimGate()) } catch { _gateOk = true }
  return _gateOk
}

const WAIT_BROWSER = 'Waiting for Adal Browser to be open'
const waitsForBrowser = (db) => async (row) => {
  try {
    if (await openBrowserIfAny()) return false
    if (LAN_ROBOTS) { const rb = await import('./remoteBrowsers.js'); await rb.hear?.(); if (rb.freeStrongDevice()) return false }
    await db('automation_queue').where({ id: row.id, status: 'pending' }).update({ pause_reason: WAIT_BROWSER, updated_at: new Date(Date.now() + 2 * 60000).toISOString() })
    return true
  } catch { return false }
}

let _runs = null
function runs(db) {
  if (!_runs) {
    _runs = createRunQueue({
      // How many at once: this PC's own number (capacity.js, 1-10, looked at again live; off: ADAL_PARALLEL_RUNS=0).
      max: () => parallelOn() ? capacityNumber() : MAX_RUNS,
      isIdle: (id) => isWaiting(id),
      claimNext: async (exclude, lanes, profiles = new Set(), working = 0) => {
        if (working > 0 && parallelOn() && !(await roomForOneMore(working))) return null
        return (await mayClaim()) ? claimNextJob(db, exclude, lanes, { wait: waitsForBrowser(db), profiles }) : null
      },
      laneOf,
      runJob: (job) => claimedRun(db, job),
    })
    reportRuns(() => _runs.snapshot().running.length)
    // The other processes of this PC hold their internet while a run works (runFocus.js; off: ADAL_RUN_FOCUS=0).
    import('./runFocus.js').then(f => f.startFocusBeacon(() => _runs?.snapshot().running.length || 0)).catch(() => {})
    onWait(() => setTimeout(() => _runs?.drain(), 50))
    hookTaskExpiry(db)
    // This PC's internet, measured while no robot works (services/sharePower.js picks the PC by it).
    import('./netQuality.js').then(n => n.startNetProbe({ busy: () => (_runs?.snapshot().running.length || 0) > 0 })).catch(() => {})
  }
  return _runs
}

/** Start as many waiting runs as there are free slots. */
export function drainQueue(db) {
  if (!robotsInApp()) return Promise.resolve()   // Adal Robots runs the queue (services/robotsInApp.js)
  return runs(db).drain()
}

/** The runs working right now, and how many may work at once. */
export function queueSnapshot() {
  return _runs ? _runs.snapshot() : { max: MAX_RUNS, running: [] }
}

/** Where a run stands: working now, or how many runs wait ahead of it. */
export async function runStatus(db, runId) {
  const snap = queueSnapshot()
  const base = { running: snap.running.length, max: snap.max }
  if (_runs && _runs.isRunning(runId)) return { state: 'running', ahead: 0, ...base }
  const me = await db('automation_queue').where('id', Number(runId)).first('priority')
  const mine = Number(me?.priority || 0)
  const q = readyJobsQuery(db)
  // Ahead of it: a higher priority, or the same and older.
  if (await queueHasPriority(db)) q.where(function () { this.where('priority', '>', mine).orWhere(function () { this.whereRaw('coalesce(priority, 0) = ?', [mine]).andWhere('id', '<', Number(runId)) }) })
  else q.where('id', '<', Number(runId))
  const r = await q.count({ c: '*' }).first()
  return { state: 'queued', ahead: Number(r?.c || 0), ...base }
}

/** Start a run now if a slot is free, then report where it stands. */
export async function dispatchRun(db, runId) {
  // A Companion with its own copy: the run waits in the queue, which goes to the
  // main PC with the rest of the data; the main PC's worker runs it (one PC runs robots).
  const { notMainPC } = await import('./mainPC.js')
  if (notMainPC()) return { ...(await runStatus(db, runId)), on_main: true }
  if (!robotsInApp()) {
    await db('automation_queue').where({ id: Number(runId?.id ?? runId), status: 'pending' }).whereNull('pause_reason').update({ pause_reason: IN_LINE }).catch(() => {})
    return { ...(await runStatus(db, runId)), in_line: true, message: IN_LINE }
  }
  await drainQueue(db)
  return runStatus(db, runId)
}

/**
 * A run that was working when the server stopped goes on by itself, out of
 * sight: nothing it does is final, since Save stays a person's. One from long
 * ago is parked: nobody expects it now.
 */
// Robots on every PC (robotsEverywhere.js, runClaims.js): this PC's copy also holds the other PCs' running runs. At a
// start only this PC's own (queued here) are its to end, and none goes on by itself (one agent, one try): failed,
// "stopped — PC went away". A row of another PC is left to it — unless it has not moved for 15 minutes (dead
// anywhere: a run's log moves while it works; one that waits for a person is paused, not running).
// ADAL_ROBOTS_EVERYWHERE=0: as before (recent ones go on, older ones paused).
export const GONE_NOTE = 'stopped — PC went away'
// The runs this PC's robots started and have not ended (data/runs-here.json, this PC only, never copied): a PC killed
// mid-run knows at its next start which "running" rows were its own — whichever PC queued them.
const RUNS_FILE = () => path.resolve(process.env.ADAL_ROBOTS_DATA || path.join(process.cwd(), 'data'), 'runs-here.json')
function readRunsHere() { try { const a = JSON.parse(fs.readFileSync(RUNS_FILE(), 'utf8')); return Array.isArray(a) ? a.map(Number) : null } catch { return null } }
function writeRunsHere(ids) { try { fs.mkdirSync(path.dirname(RUNS_FILE()), { recursive: true }); fs.writeFileSync(RUNS_FILE() + '.new', JSON.stringify([...ids])); fs.renameSync(RUNS_FILE() + '.new', RUNS_FILE()) } catch {} }
const _runsHere = new Set()
export function noteRunHere(id, on) { const n = Number(id); if (!n) return; if (on) _runsHere.add(n); else _runsHere.delete(n); writeRunsHere(_runsHere) }

export async function endInterruptedRuns(db, { slot, isMain, ranHere = readRunsHere(), now = Date.now() } = {}) {
  const { queuedHere } = await import('./runClaims.js')
  const rows = await db('automation_queue').where('status', 'running').select('id', 'updated_at', 'log')
  const mineSet = ranHere ? new Set(ranHere.map(Number)) : null
  let mine = 0, stale = 0
  for (const row of rows) {
    // Its own: the runs it started (the file); an install from before the file: the rows queued on it.
    const here = mineSet ? mineSet.has(Number(row.id)) : queuedHere(row, slot, isMain)
    const dead = now - new Date(row.updated_at || 0).getTime() > 15 * 60e3
    if (!here && !dead) continue
    let log = []; try { log = JSON.parse(row.log || '[]') } catch {}
    log.push({ ts: new Date(now).toISOString(), level: 'error', msg: `${GONE_NOTE} (${here ? 'this PC restarted while it worked' : 'no word from it for 15 minutes'})` })
    const n = await db('automation_queue').where({ id: row.id, status: 'running' }).update({ status: 'failed', pause_reason: GONE_NOTE, log: JSON.stringify(log), updated_at: new Date(now).toISOString() })
    if (n) { if (here) mine++; else stale++ }
  }
  writeRunsHere(_runsHere)   // (what it held before the start is done with)
  return { mine, stale, left: rows.length - mine - stale }
}

/**
 * A run "running" with no word for 30 minutes, not this PC's own working one: its PC died or lost it — ended now,
 * "stopped — PC went away", instead of showing "working" until that PC starts again (it was only looked at on a
 * start; a run's own limit is 10 minutes of work). Every 5 minutes on every PC. Off: ADAL_ORPHAN_SWEEP=0.
 */
export const ORPHAN_MS = 30 * 60e3
export async function endSilentRuns(db, { now = Date.now(), mine = _runsHere } = {}) {
  if (process.env.ADAL_ORPHAN_SWEEP === '0') return 0
  const old = new Date(now - ORPHAN_MS).toISOString()
  const rows = await db('automation_queue').where('status', 'running').where('updated_at', '<', old).select('id', 'updated_at', 'started_at', 'log').catch(() => [])
  let n = 0
  for (const row of rows) {
    if (mine.has(Number(row.id))) continue
    let log = []; try { log = JSON.parse(row.log || '[]') } catch {}
    const last = Math.max(new Date(row.updated_at || 0).getTime(), new Date(row.started_at || 0).getTime(), ...log.map(l => Number(l.ts) || new Date(l.ts || 0).getTime() || 0))
    if (now - last < ORPHAN_MS) continue
    log.push({ ts: now, level: 'error', msg: `${GONE_NOTE} (no word from it for ${Math.round((now - last) / 60e3)} minutes) — look whether it is saved on the site, then start it again` })
    n += await db('automation_queue').where({ id: row.id, status: 'running' }).update({ status: 'failed', pause_reason: GONE_NOTE, finished_at: new Date(now).toISOString(), log: JSON.stringify(log), updated_at: new Date(now).toISOString() }).catch(() => 0)
  }
  if (n) console.log(`[worker] ${n} run(s) silent for 30 minutes ended — ${GONE_NOTE}`)
  return n
}

async function parkInterruptedRuns(db) {
  try {
    const { everywhereOn } = await import('./robotsEverywhere.js')
    if (everywhereOn()) {
      const [{ currentSlot }, { notMainPC }] = await Promise.all([import('./sync/ids.js'), import('./mainPC.js')])
      const r = await endInterruptedRuns(db, { slot: currentSlot(), isMain: !notMainPC() })
      if (r.mine || r.stale) console.log(`[worker] ${r.mine} run(s) of this PC interrupted by a restart, ${r.stale} silent for 15 min — ${GONE_NOTE} (none goes on by itself)`)
      if (r.left) console.log(`[worker] ${r.left} running run(s) of other PCs left to them`)
      return
    }
    const recent = new Date(Date.now() - 6 * 3600_000).toISOString()
    const back = await db('automation_queue').where('status', 'running').where('updated_at', '>', recent)
      .update({ status: 'pending', updated_at: new Date().toISOString() })
    if (back) console.log(`[worker] ${back} run(s) interrupted by a restart — going on`)
    const n = await db('automation_queue').where('status', 'running').update({
      status: 'paused',
      pause_reason: 'Interrupted: the server restarted while this run was working. Press Continue to run it again.',
      updated_at: new Date().toISOString(),
    })
    if (n) console.log(`[worker] ${n} run(s) interrupted by a restart — parked as paused`)
  } catch (e) {
    console.error('[worker] could not park interrupted runs:', e.message)
  }
}

// --------------------------------------------------------------------------
// Agency manager loop
// --------------------------------------------------------------------------
/** Is a pending task of this type already open for the profile? */
async function openTaskExists(db, type, profileId) {
  const row = await db('tasks').where({ type, profile_id: profileId, status: 'pending' }).first().catch(() => null)
  return !!row
}

export async function runAgencyManager(db) {
  if (isAppLocked()) return
  if (_agencyRunning) {
    console.log('[agency] previous run still in flight — skipping')
    return
  }
  _agencyRunning = true
  const t0 = Date.now()

  try {
    // Only the girls changed since the last check (changedOnly.js): it looked at the same 200, with the AI, every 30 minutes.
    // (Off: ADAL_CHANGED_ONLY_AGENCY=0. Its own tasks are no change.)
    const look = await (await import('./changedOnly.js')).changedGirls(db, 'agency', { ignore: ['tasks'] })
    if (look.ids && !look.ids.size) { look.done(); return }
    const q = db('profiles').select('profiles.*')
    const profiles = await (look.ids ? q.whereIn('id', [...look.ids].slice(0, AGENCY_PROFILE_LIMIT)) : q.limit(AGENCY_PROFILE_LIMIT))

    for (const p of profiles) {
      const files = await db('files')
        .join('profile_fields', 'files.profile_field_id', 'profile_fields.id')
        .where('profile_fields.profile_id', p.id)
        .select('profile_fields.name as name')
      p.files_present = files.map(f => f.name)
      // JEV's rule "police only when there was no prior run" needs this.
      const lastPolice = await db('automation_queue')
        .where({ profile_id: p.id, workflow_id: 'police_certificate' })
        .orderBy('id', 'desc').first()
      p.last_status = lastPolice ? lastPolice.status : 'never'
    }

    // Her CVs, told to JEV (it was never filled in: every girl looked like she had none) — agencyTasks.js.
    const AT = await import('./agencyTasks.js')
    if (AT.realTasksOn() && profiles.length) { const n = await AT.cvCounts(db, profiles.map(p => p.id)); for (const p of profiles) p.cv_count = n[p.id] || 0 }
    const byId = new Map(profiles.map(p => [p.id, p]))

    if (profiles.length === 0) {
      console.log('[agency] no profiles to evaluate')
      return
    }

    const { decisions } = await decideAgencyActions(profiles)
    if (!Array.isArray(decisions)) {
      console.warn('[agency] decideAgencyActions returned no decisions array')
      return
    }

    let queued = 0, skipped = 0, tasks = 0

    for (const d of decisions) {
      if (!d || !d.next_action || d.next_action === 'wait') { skipped++; continue }

      switch (d.next_action) {
        case 'make_cv': {
          // The manager runs every 30 min: never pile up the same open task.
          if (await openTaskExists(db, 'cv', d.profileId)) { skipped++; break }
          if (!AT.agencyTaskNeeded(d, byId.get(d.profileId))) { skipped++; break }
          await db('tasks').insert({
            type: 'cv',
            title: `Generate CV for profile #${d.profileId}`,
            description: d.reason || '',
            status: 'pending',
            profile_id: d.profileId,
            assigned_to: 1,
            payload: JSON.stringify({ source: 'agency_manager', decision: d }),
            is_ai_created: true,
            created_at: new Date().toISOString(),
          })
          tasks++
          break
        }

        case 'submit_police_certificate': {
          // Never a second police run by itself, however the first ended (one try; a person presses it again).
          const existing = await db('automation_queue').where({ profile_id: d.profileId, workflow_id: 'police_certificate' }).first('id')
          if (existing) { skipped++; break }
          const gate = await assertPoliceReady(d.profileId, { handle: db })
          if (!gate.ok) {
            console.log(
              `[agency] skip police_certificate for profile ${d.profileId}: ${gate.blockers.join('; ')}`
            )
            skipped++
            break
          }
          if (!(await (await import('./taskGate.js')).taskNeeded(db, { profileId: d.profileId, workflowId: 'police_certificate', by: 'the agency manager' })).ok) { skipped++; break }
          await db('automation_queue').insert({
            profile_id: d.profileId,
            workflow_id: 'police_certificate',
            status: 'pending',
            current_step: 0,
            context: JSON.stringify({}),
            log: JSON.stringify([{ ts: Date.now(), level: 'info', msg: `queued by agency_manager: ${d.reason || ''}` }]),
            pause_reason: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          queued++
          break
        }

        case 'send_message': {
          if (await openTaskExists(db, 'message', d.profileId)) { skipped++; break }
          if (!AT.agencyTaskNeeded(d, byId.get(d.profileId))) { skipped++; break }
          await db('tasks').insert({
            type: 'message',
            title: d.title || `Message for profile #${d.profileId}`,
            description: d.message || d.reason || '',
            status: 'pending',
            profile_id: d.profileId,
            assigned_to: 1,
            payload: JSON.stringify({ channel: d.channel || 'whatsapp', source: 'agency_manager', decision: d }),
            is_ai_created: true,
            created_at: new Date().toISOString(),
          })
          tasks++
          break
        }

        default: {
          console.warn(`[agency] unknown next_action "${d.next_action}" for profile #${d.profileId} — skipping`)
          skipped++
        }
      }
    }

    if (!look.ids || look.ids.size <= AGENCY_PROFILE_LIMIT) look.done()
    const secs = Math.round((Date.now() - t0) / 1000)
    console.log(
      `[agency] evaluated ${profiles.length} profiles in ${secs}s — ` +
      `${queued} automation job(s), ${tasks} task(s), ${skipped} skipped`
    )
  } catch (e) {
    console.error('[agency] manager failed:', e.message)
  } finally {
    _agencyRunning = false
  }
}

// (2026-11-27, Main: "select id, profile_id, workflow_id, log … where status = ? and workflow_id = ?" 8.9 s, and even
// "select 1" waited 1-1.3 s: Adal Robots' own thread was full.) The loops every few seconds read no run's whole log
// (each a long text, made into a string on the main thread every 3 s); the log is read only for a run that changes.
// Off: ADAL_LIGHT_LOOPS=0.
export const lightLoops = (env = process.env) => env.ADAL_LIGHT_LOOPS !== '0'

/** A person pressed Save in the live view and Musaned said SAVED: Musaned is done. */
export async function closeSavedRuns(db) {
  const rows = await db('automation_queue').where({ status: 'paused', workflow_id: 'musaned_add_candidate', pause_reason: 'awaiting-human-save' })
    .where('updated_at', '>', new Date(Date.now() - 48 * 3600_000).toISOString()).select(lightLoops() ? ['id', 'profile_id', 'workflow_id'] : ['id', 'profile_id', 'workflow_id', 'log'])
  if (!rows.length) return
  const browser = await openBrowserIfAny()
  if (!browser) return
  const { savedOnPage } = await import('./musanedWorkflow.js')
  const liveRuns = await activeRunIds(db)
  for (const r of rows) {
    const page = await findRunTab(browser, r.id, r.workflow_id, { liveRuns })
    if (!page || !(await savedOnPage(page))) continue
    const now = new Date().toISOString()
    let log = []
    try { log = JSON.parse((lightLoops() ? (await db('automation_queue').where('id', r.id).first('log'))?.log : r.log) || '[]') } catch {}
    log.push({ ts: Date.now(), level: 'info', msg: '✅ Musaned said SAVED — done' })
    await db('automation_queue').where('id', r.id).where('status', 'paused').update({ status: 'done', pause_reason: null, finished_at: now, updated_at: now, log: JSON.stringify(log) })
    doneWith(r.id, { force: true })
    forgetRunTab(r.id)
    console.log(`[worker] run #${r.id}: Musaned said SAVED — done`)
  }
}

/** A run paused at Musaned's sign-in goes on by itself once its tab is signed in. */
async function hasAuthenticator(run) {
  let saved = {}
  try { saved = JSON.parse(run.context || '{}') } catch {}
  return !!(await import('./musanedTotp.js')).authenticatorInfo(saved.account_id || run.account_id)
}

/** Musaned's menu is on this page, beyond doubt (services/instantScreen.js; off: never). */
export async function dashboardNow(page) {
  try { const i = await import('./instantScreen.js'); return i.instantOn() && i.sure(await i.lookNow(page)) === 'dashboard' } catch { return false }
}

export async function continueSignedIn(db) {
  const rows = await db('automation_queue').where('status', 'paused')
    .whereIn('pause_reason', ['awaiting-musaned-login', 'awaiting-musaned-otp', 'awaiting-musaned-captcha', 'awaiting-musaned-agency-picker', 'awaiting-musaned-unknown'])
    .where('updated_at', '>', new Date(Date.now() - 12 * 3600_000).toISOString()).select('id', 'workflow_id', 'account_id', 'context', 'pause_reason')
  if (!rows.length) return
  const browser = await openBrowserIfAny()
  if (!browser) return
  const liveRuns = await activeRunIds(db)
  for (const r of rows) {
    const page = await findRunTab(browser, r.id, r.workflow_id, { liveRuns })
    if (!page) continue
    // At the list of agencies (or a page still loading): goes on only once Musaned's menu is certainly there.
    if (/agency-picker|unknown/.test(r.pause_reason) && !(await dashboardNow(page))) continue
    // A person pressed Sign in on a waiting run: its code box is up and Adal Keep has the code.
    if (hostOf(page.url()) !== 'tawtheeq.musaned.com.sa' && !(await codeBoxUp(page) && await hasAuthenticator(r))) continue
    // The sign-in is still coming back (its app loads): not yet (a run started over it, 2026-11-25).
    if (inCallback(page.url())) continue
    // A blank Musaned page is not signed in: going on there paused the run again every 15 s.
    if (hostOf(page.url()) === 'tawtheeq.musaned.com.sa' && await page.evaluate(() => !(document.body?.innerText || '').trim()).catch(() => true)) continue
    await db('automation_queue').where('id', r.id).where('status', 'paused').update({ status: 'pending', updated_at: new Date().toISOString() })
    console.log(`[worker] run #${r.id} is signed in — going on`)
    drainQueue(db).catch(() => {})
  }
}

// A run paused at "I'm not a robot" (its 10 minutes over) and the person ticks it later in the live view
// (2026-11-30, Main: run 1796023317062001 "it just froze" — the tick was seen by nobody: continueSignedIn above goes on
// only once Musaned is signed in, and nobody pressed Sign In). Every second its tab is looked at: ticked, the name and
// password still in the form → Sign In is pressed (as waitForTick does in the run), and the run goes on at once when
// Musaned answers (its code box with the authenticator, or Musaned itself). Off: ADAL_TICK_WATCH=0.
let _tickRows = { at: 0, rows: [] }, _tickBusy = false
export async function tickedWhilePaused(db, { now = Date.now() } = {}) {
  if (process.env.ADAL_TICK_WATCH === '0' || _tickBusy) return 0
  _tickBusy = true
  try {
    if (now - _tickRows.at > 5000) {
      _tickRows = { at: now, rows: await db('automation_queue').where({ status: 'paused', pause_reason: 'awaiting-musaned-captcha' })
        .where('updated_at', '>', new Date(now - 12 * 3600_000).toISOString()).select('id', 'workflow_id', 'account_id', 'context').catch(() => []) }
    }
    if (!_tickRows.rows.length) return 0
    const browser = await openBrowserIfAny()
    if (!browser) return 0
    const { robotCheck } = await import('./robotCheck.js')
    const liveRuns = await activeRunIds(db)
    let n = 0
    for (const r of _tickRows.rows) {
      const page = await findRunTab(browser, r.id, r.workflow_id, { liveRuns }).catch(() => null)
      if (!page) continue
      const c = await robotCheck(page)
      if (!c.ticked) continue
      const filled = await page.evaluate(() => { const u = document.querySelector('#username, input[name="username"]'), p = document.querySelector('#password, input[name="password"], input[type="password"]'); return !!(u?.value && p?.value) }).catch(() => false)
      if (!filled) continue
      console.log(`[worker] run #${r.id}: "I'm not a robot" ticked while it waited — Sign In pressed, the run goes on`)
      await page.evaluate(() => (document.querySelector('#kc-login') || document.querySelector('button[type="submit"], input[type="submit"]'))?.click()).catch(() => {})
      // Musaned answers: its code box (the authenticator types it in the run) or Musaned itself.
      for (const end = Date.now() + 15000; Date.now() < end;) {
        await new Promise(res => setTimeout(res, 400))
        const there = hostOf(page.url()) === 'tawtheeq.musaned.com.sa' && !inCallback(page.url())
        if (there || (await codeBoxUp(page) && await hasAuthenticator(r))) {
          await db('automation_queue').where('id', r.id).where('status', 'paused').update({ status: 'pending', updated_at: new Date().toISOString() })
          _tickRows.at = 0; n++
          drainQueue(db).catch(() => {})
          break
        }
      }
    }
    return n
  } catch { return 0 } finally { _tickBusy = false }
}

// --------------------------------------------------------------------------
// Lifecycle
// --------------------------------------------------------------------------
// queueOnly (a Companion's robots, robotsEverywhere.js): only the runs this PC starts from its queue. Nothing that
// changes other runs' rows — the main PC's runs are in this copy too (no parking, reviving, closing saved runs, no
// agency manager queueing work twice).
let _ownSlot = null
export const _setOwnSlotForTest = (v) => { _ownSlot = v }
export function startWorker(db, { queueOnly = false, slot = null } = {}) {
  if (_interval) return
  // (Slot 0 or none: not joined, or the main PC's — a Companion then takes no run.)
  if (queueOnly) _ownSlot = Number(slot) > 0 ? Number(slot) : -1
  if (!robotsInApp()) { console.log('[worker] robots run in Adal Robots: this app runs no robot job (ADAL_ROBOTS_IN_APP=1 to run them here)'); return }

  console.log(
    `[worker] polling every ${POLL_MS}ms — ${parallelOn() ? 'as many runs at once as this PC can (capacity.js)' : 'one run at a time'}, each in its own tab`
  )
  if (queueOnly) {
    console.log('[worker] a Companion: its own queue only (robotsEverywhere.js)')
    // Killed mid-run before: those runs end now, "stopped — PC went away" (none goes on by itself).
    endInterruptedRuns(db, { slot: _ownSlot, isMain: false }).then(r => { if (r.mine || r.stale) console.log(`[worker] ${r.mine} run(s) of this PC interrupted, ${r.stale} silent for 15 min — ${GONE_NOTE}`) }).catch(e => console.warn('[worker] interrupted runs:', e.message))
    _interval = setInterval(() => { drainQueue(db).catch(e => console.error('[worker] poll error:', e)) }, POLL_MS)
    drainQueue(db).catch(() => {})
    // (No processor guard: the browser is the one the main PC drives too, its tabs are not this program's to stop.)
    import('./deadTabs.js').then(d => d.startDeadTabs(db)).catch(e => console.warn('[dead] not started:', e.message))
    setInterval(() => endSilentRuns(db).catch(() => {}), 5 * 60e3).unref?.()
    return
  }
  setInterval(() => endSilentRuns(db).catch(() => {}), 5 * 60e3).unref?.()   // (a run its PC lost: ended, not "working" for ever)
  closeStaleHistory(db).then(() => pruneHistory(db))
  setInterval(() => pruneHistory(db), 6 * 3600_000).unref?.()
  parkInterruptedRuns(db).then(() => adoptWaitingTabs(db)).then(() => reviveSignIns(db)).catch(() => {}).finally(() => drainQueue(db))
  setInterval(() => reviveSignIns(db).then(r => { if (r.back) drainQueue(db) }).catch(e => console.warn('[worker] sign-in revive:', e.message)), 60000).unref?.()
  // The poll only matters for retries whose backoff has run out and for runs
  // queued by the scanner: a click or a finished run starts the next one at once.
  _interval = setInterval(() => {
    drainQueue(db).catch(e => console.error('[worker] poll error:', e))
  }, POLL_MS)
  // No robot tab holds this PC: one that uses the processor without end is stopped (services/robotGuard.js).
  // A tab that answers nothing any more: closed, and its run goes on in a fresh one (a waiting sign-in at once).
  import('./deadTabs.js').then(d => d.startDeadTabs(db, { afterClose: async () => {
    for (const ms of [500, 4000, 12000]) setTimeout(() => reviveSignIns(db).then(() => drainQueue(db)).catch(() => {}), ms).unref?.()
  } })).catch(e => console.warn('[dead] not started:', e.message))
  import('./robotGuard.js').then(g => g.startRobotGuard(db)).catch(e => console.warn('[guard] not started:', e.message))
  setInterval(() => continueSignedIn(db).catch(e => console.warn('[worker] sign-in look:', e.message)), 15000).unref?.()
  setInterval(() => tickedWhilePaused(db).catch(() => {}), 1000).unref?.()
  setInterval(() => closeSavedRuns(db).catch(e => console.warn('[worker] saved look:', e.message)), 3000).unref?.()

  // ADAL_AGENCY_MANAGER=0: no runs put in line by the agency manager (Adal Robots' first start on a PC: only the runs a person queues).
  if (process.env.ADAL_AGENCY_MANAGER === '0') { console.log('[worker] agency manager off (ADAL_AGENCY_MANAGER=0)'); return }
  console.log(`[worker] agency manager every ${AGENCY_INTERVAL_MS / 60000}min`)
  _agencyTimer = setInterval(() => {
    runAgencyManager(db).catch(e => console.error('[agency]', e))
  }, AGENCY_INTERVAL_MS)

  setTimeout(() => {
    runAgencyManager(db).catch(e => console.error('[agency]', e))
  }, 10_000)
}

export function stopWorker() {
  if (_interval)    clearInterval(_interval)
  if (_agencyTimer) clearInterval(_agencyTimer)
  _interval    = null
  _agencyTimer = null
}
export { runJob as _runJobForTest }   // (tests)
