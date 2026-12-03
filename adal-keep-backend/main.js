// First: names always resolve (a router with broken DNS made Telegram ENOTFOUND).
import './src/utils/netFix.js'
import './src/utils/logRedact.js'   // no secret in a log line (off: ADAL_LOG_REDACT=0)
import net from 'net'
// Slow or busy office lines: give a connection 2.5 s to open (Node's 250 ms
// default makes calls to Supabase / Telegram fail with ETIMEDOUT).
net.setDefaultAutoSelectFamilyAttemptTimeout?.(2500)
import os from 'os'
import sharp from 'sharp'
// Pictures: no open files held by sharp's cache (Windows cannot move or delete
// a file sharp still holds), and on a 4 GB PC a smaller cache and 2 threads a
// picture, so pictures, Chromium and WhatsApp fit without swapping.
sharp.cache({ files: 0 })
if (os.totalmem() < 6 * 1024 ** 3) { sharp.cache({ memory: 24, files: 0, items: 50 }); sharp.concurrency(Math.min(2, os.cpus().length || 1)) }
import express from 'express'
import musanedAccountsRouter, { accountsRouter } from './src/routes/musanedAccounts.js'
import cors from 'cors'
import knex from 'knex'
import dotenv from 'dotenv'
import bcrypt from 'bcryptjs'
import { exec } from 'child_process'
import helmet from 'helmet'
import cron from 'node-cron'
import knexConfig from './knexfile.js'
import { withLivingTown, fillTown } from './src/services/livingTown.js'
import { withChildren, fillChildren } from './src/services/childrenCount.js'
import filesRouter from './src/routes/files.js'
import multer from 'multer'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'
import tasksRouter from './src/routes/tasks.js'
import updatesRouter from './src/routes/updates.js'
import tutorRouter from './src/routes/tutor.js'
import systemUpdateRouter, { startUpdateWatcher } from './src/routes/systemUpdate.js'
import aiKeysRouter from './src/routes/aiKeys.js'
import hardwareRouter from './src/routes/hardware.js'
import { startMedicalWatcher } from './src/services/medicalValidity.js'
import { startAppointmentWatcher } from './src/services/appointmentReminders.js'
import { startCloudSync } from './src/services/cloudSync.js'
import { startLiveChannel } from './src/services/liveChannel.js'
import quickLinksRouter from "./src/routes/quickLinks.js"
import tenancyRouter, { attachAuth } from "./src/routes/tenancy.js"
import employeesRouter from "./src/routes/employees.js"
import staffRolesRouter from './src/routes/staffRoles.js'
import { staffGuard } from './src/services/staffRoles.js'
import employeeRegisterRouter from "./src/routes/employeeRegister.js"
import aiTasksRouter from "./src/routes/aiTasks.js"
import branchesRouter from "./src/routes/branches.js"
import { ensureTenancySchema, adoptOrphanData } from "./src/services/tenancy.js"
import { subscriptionGuard, statusPayload, maybeNotify } from "./src/services/subscription.js"
import authRouter from "./src/routes/auth.js"
import cvRouter from './src/routes/cv.js'
import automationsRouter from './src/routes/automations.js'
import lmisAccountsRouter from './src/routes/lmisAccounts.js'
import settingsRouter from './src/routes/settings.js'
import { startFolderWatcher } from "./src/services/aiIngestion.js"
import { startWorker } from './src/services/worker.js'
import { robotsInApp } from './src/services/robotsInApp.js'
// Robots in their own program (Adal Robots) unless ADAL_ROBOTS_IN_APP=1 (services/robotsInApp.js).
const ROBOTS_HERE = robotsInApp()
import { startScanner } from './src/services/autoScanner.js'
import verificationRouter from './src/routes/verification.js'
import newProfileRouter from './src/routes/newProfile.js'
import tessFilesRouter from './src/routes/tessFiles.js'
import cropReviewsRouter from './src/routes/cropReviews.js'
import runHistoryRouter from './src/routes/runHistory.js'
import runPriorityRouter from './src/routes/runPriority.js'
import chatRouter, { watchPaid } from './src/routes/chat.js'
import trashRouter from './src/routes/trash.js'
import mainPCRouter from './src/routes/mainPC.js'
import mobileRouter from './src/routes/mobile.js'
import branchMergeRouter from './src/routes/branchMerge.js'
import standbyRouter from './src/routes/standby.js'
import lanUpdateRouter from './src/routes/lanUpdate.js'
import companionDocsRouter from './src/routes/companionDocs.js'
import wafidRouter from './src/routes/wafid.js'
import backupRouter from './src/routes/backup.js'
import replicaRouter from './src/routes/replica.js'
import officeRouter from './src/routes/office.js'
import contractsRouter from './src/routes/contracts.js'
import embassyRouter from './src/routes/embassy.js'
import pcAccessRouter from './src/routes/pcAccess.js'
import userLoginRouter from './src/routes/userLogin.js'
import phoneStaffRouter from './src/routes/phoneStaff.js'
import lastPlaceRouter from './src/routes/lastPlace.js'
import { networkGate, originOk } from './src/services/networkGate.js'
import { trackUserUploads } from './src/services/userUploads.js'
import whatsappRouter from './src/routes/whatsapp.js'
import transitionsRouter from './src/routes/transitions.js'
import appRouter from './src/routes/app.js'
import clipboardRouter from './src/routes/clipboard.js'
import notesRouter from './src/routes/notes.js'
import { watchChanges } from './src/services/changes.js'
import { answerCache, forget as forgetAnswer } from './src/services/answerCache.js'
import { diagMiddleware, diagReport } from './src/services/diag.js'
import { featureUseMiddleware, startFeatureUse } from './src/services/featureUse.js'
import { removeSecret } from './src/services/secretStore.js'
import { startContractChecker } from './src/services/musanedContracts.js'
import { startBackupSchedule, applyRestoredDatabase } from './src/services/telegramBackup.js'
import { startWafidChecker } from './src/services/wafidStatus.js'
import { isFollower, isCompanion, notMainPC, mainURL, instanceId } from './src/services/mainPC.js'
import { startSync, syncRoutes, isMainRole } from './src/services/sync/index.js'
import { moveToTrash } from './src/services/trash.js'
import { profileFields } from './src/services/profileFields.js'
import { packAnswers } from './src/services/packAnswers.js'
import { pageFiles, keepPageFiles } from './src/services/pageFiles.js'
import { startDiscoveryResponder } from './src/services/discovery.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const envPath = path.join(__dirname, '.env')

dotenv.config()

const app = express()
const PORT = process.env.PORT || 4000

// Initialize Knex with configuration
applyRestoredDatabase() // a database restored from the Telegram backup goes in first
const db = knex(knexConfig.development)

// Store db in app.locals for routes to access
app.locals.db = db
import('./src/services/liveChanges.js').then(m => m.watchWrites(db)).catch(() => {})   // robots' and the AI's own changes reach the phones at once (off: ADAL_LIVE_CHANGES=0)
watchChanges(db)   // every window is told at once when something changes
import('./src/services/bodySize.js').then(b => import('./src/services/changes.js').then(c => b.keepBodySizesFilled(db, c.onChanged))).catch(() => {})

app.use(diagMiddleware)
app.use(featureUseMiddleware)   // how much each feature is used (Adal Keep Admin → Usage)
if (process.env.ADAL_ISOLATED !== '1') startFeatureUse(db)
// Security headers first, for every answer.
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" }, frameguard: false }))
// Only Adal Keep's own pages may call it from a browser (no other website).
app.use(cors((req, cb) => cb(null, { origin: originOk(req) ? (req.headers.origin || false) : false, credentials: true })))
// From another computer: only one this PC said "Yes" to (services/networkGate.js).
app.use(networkGate)
// A scan from a computer this PC has not said Yes to goes to the file tray only (services/ingestGuard.js; off: ADAL_INGEST_GUARD=0).
{ const { ingestGuard } = await import('./src/services/ingestGuard.js'); app.post('/api/companion/ingest', ingestGuard) }
// The user's own uploads first: the online copy and the backup wait (services/userUploads.js).
app.use(trackUserUploads)
app.use(packAnswers)   // big answers go packed (services/packAnswers.js)
// strict: false — a body of just null (an older Update button sent one) is taken as nothing, not refused.
app.use(express.json({ limit: '15mb', strict: false }))   // CV designs preview with their header image
app.use((req, res, next) => { if (req.body === null || typeof req.body !== 'object') req.body = {}; next() })
// Any change (from the PC, a phone or Admin): what it touches goes online in
// about a second and the phones refresh their own copy (services/cloudSync.js).
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && !/^\/api\/(chat|mobile|tutor|system|updates|employees\/device|app\/clip|sync|scan)/.test(req.originalUrl) && !/^\/api\/profiles\/\d+\/opened/.test(req.originalUrl)) {
    res.on('finish', () => {
      if (res.statusCode < 400) import('./src/services/cloudSync.js').then(c => { c.pushSoon(req.app.locals.db, req.originalUrl); if (req.method === 'DELETE' || /\/(trash|restore)\b/.test(req.originalUrl)) c.pushKeysSoon(req.app.locals.db, ['/trash', '/profiles']) }).catch(() => {})
    })
  }
  next()
})
// (Big answers are packed once, by the gzip step above: a second one here made
// every big list JSON twice and packed it on the main thread, freezing the PC
// for a moment on each profiles list.)

// The agency's PCs copying to each other (services/sync): before the lock, so
// a locked Companion still hears that the main PC was paid for.
app.use('/api', await syncRoutes())
app.use('/api', (await import('./src/services/claimBridge.js')).claimRoutes(express))   // Adal Robots asks the run claims here (this PC only, its token)
// Locked after the trial: every API call and stored document is refused.
app.use(subscriptionGuard)
// Serve uploaded SafeStorage files statically
app.use('/uploads', express.static(path.join(process.cwd(), 'data/SafeStorage')))

app.use(attachAuth)
// Staff roles: each change needs the toggle its role has (services/staffRoles.js).
app.use('/api', (await import('./src/services/quietInstall.js')).notePerson)   // when a person last changed something: updates install when nobody works (off: ADAL_UPDATE_QUIET=0)
app.use('/api', staffGuard)
// Who changed or deleted what (services/auditLog.js; off: ADAL_AUDIT_LOG=0): names of the fields only, never values.
{ const A = await import('./src/services/auditLog.js'); app.use('/api', A.auditMiddleware); app.get('/api/audit', A.auditRoute) }
// "Open until" (services/openClock.js; off: ADAL_CLOCK=0): after the date and 3 grace days, view-only — no change on the server.
{ const C = await import('./src/services/openClock.js'); app.use('/api', C.viewOnlyGuard); app.use('/api', (await import('./src/routes/openClock.js')).default) }
app.use('/api', (await import('./src/routes/idleSignOut.js')).default)   // sign out when nobody is at the PC (off: ADAL_IDLE_SIGNOUT=0)
app.use('/api', (await import('./src/services/audit.js')).auditViews)   // who viewed / downloaded whose data
app.use('/api', staffRolesRouter)
// The big lists every page asks for: made once, kept until their tables change.
app.use(answerCache())

// Core Feature Routes
app.use("/api", tenancyRouter)
app.use('/api', pcAccessRouter)   // other computers ask to open Adal Keep; this PC answers
app.use('/api', userLoginRouter)  // sign in with a username and password (off: ADAL_USER_LOGIN=0)
app.use('/api', phoneStaffRouter)  // the employee sign-in on the phone (off: ADAL_PHONE_STAFF=0)
app.use('/api', lastPlaceRouter)   // "Continue where you left off" kept on the PC too (off: ADAL_LAST_PLACE=0)
app.use("/api", transitionsRouter)
app.use('/api', notesRouter)         // the Notes page
app.use('/api', clipboardRouter())   // the Paste button of a document box (services/clipboardRead.js)
app.use('/api', appRouter)          // its window on this PC: closing the last one ends Adal Keep
app.post('/api/employees/device-login', (await import('./src/services/passwordTries.js')).passwordTries)
app.post('/api/auth/login', (await import('./src/services/passwordTries.js')).passwordTries)   // no guessing an employee's password (off: ADAL_PASSWORD_TRIES=0)
app.use("/api/employees", employeesRouter)
app.use("/api/employees", employeeRegisterRouter)
app.use("/api/tasks", tasksRouter)
app.use('/api', (await import('./src/routes/epro.js')).default)   // each Saudi agent's EPRO design (services/eproDesigns.js; off: ADAL_EPRO_DESIGNS=0)
app.use("/api/ai-tasks", aiTasksRouter)
app.use("/api/branches", branchesRouter)


// NOTE: the frontend static files AND the SPA fallback are registered at the
// BOTTOM of this file on purpose. Express matches routes in registration
// order, so `app.get('*')` here would shadow every route defined below it —
// which silently broke /api/system/update/check, /api/subscription/status,
// /api/auth/me, /api/settings, /api/cv/*, /api/lmis/* and /api/musaned/*.

// Subscription & Management Routes

// Updates & System Routes
app.use('/api/updates', updatesRouter)
app.use('/api', tutorRouter)   // daily in-app tutor
app.use('/api/system', systemUpdateRouter)
app.use('/api/system', hardwareRouter)   // this PC's cores, RAM, 32/64-bit, network link
app.use('/api/system', (await import('./src/routes/pcCheck.js')).default)   // Settings → This PC: the equipment check (off: ADAL_PC_CHECK=0)
app.get('/api/app/fast-agent-switch', (req, res) => res.set('Cache-Control', 'no-store').json({ on: process.env.ADAL_FAST_AGENT_SWITCH !== '0' }))   // a broker's page from the list in memory (frontend BrokerDetailPage); off: ADAL_FAST_AGENT_SWITCH=0
app.get('/api/app/status-board', (req, res) => res.set('Cache-Control', 'no-store').json({ on: process.env.ADAL_STATUS_BOARD !== '0' }))   // the profiles by status, drag to change (frontend StatusBoardPage); off: ADAL_STATUS_BOARD=0
app.get('/api/app/fast-edit', (req, res) => res.set('Cache-Control', 'no-store').json({ on: process.env.ADAL_FAST_EDIT !== '0' }))   // Edit profile at once (frontend lib/fastEdit.js); off: ADAL_FAST_EDIT=0
app.get('/api/app/short-words', (req, res) => res.set('Cache-Control', 'no-store').json({ on: process.env.ADAL_SHORT_WORDS !== '0' }))   // Only the words a person needs, the rest behind ⓘ (frontend lib/shortWords.jsx); off: ADAL_SHORT_WORDS=0
app.get('/api/app/no-inner-browser', (req, res) => res.set('Cache-Control', 'no-store').json({ on: process.env.ADAL_NO_INNER_BROWSER !== '0' }))   // no browser view inside Adal Keep, the robot's own window on a click (frontend lib/noInnerBrowser.js); off: ADAL_NO_INNER_BROWSER=0
app.get('/api/app/wa-page', (req, res) => res.set('Cache-Control', 'no-store').json({ on: process.env.ADAL_WA_PAGE !== '0' }))   // the WhatsApp page instead of the Profiles tab (services/waAgentPage.js); off: ADAL_WA_PAGE=0
app.get('/api/app/dismiss-notice', (req, res) => res.set('Cache-Control', 'no-store').json({ on: process.env.ADAL_DISMISS_NOTICE !== '0' }))   // a "passport read" / "already has a profile" notice clicked or ✕ is gone for good (frontend lib/dismissNotice.js); off: ADAL_DISMISS_NOTICE=0
app.use('/api', (await import('./src/services/girlTracker.js')).girlRoutes(express))   // each girl's step times, after Wafid, dates that run out, country documents, same girl, family (services/girlTracker.js; each part off: ADAL_STAGE_TIMES / ADAL_AFTER_WAFID / ADAL_EXPIRIES / ADAL_COUNTRY_DOCS / ADAL_DUP_NAME_DOB / ADAL_FAMILY =0)
app.get('/api/app/profile-checks', (req, res) => res.set('Cache-Control', 'no-store').json({ on: process.env.ADAL_PROFILE_CHECKS !== '0' }))   // passport expiry / age warnings, same passport on the form, sort by passport expiry (frontend lib/profileChecksOn.js); off: ADAL_PROFILE_CHECKS=0
app.get('/api/app/fast-step', (req, res) => res.set('Cache-Control', 'no-store').json({ on: process.env.ADAL_FAST_STEP !== '0' }))   // the step pop-up shows its action at once, never a lasting "…"; the AI actions on the Musaned stage (frontend lib/fastStep.js); off: ADAL_FAST_STEP=0
app.get('/api/app/labour-id-rule', (req, res) => res.set('Cache-Control', 'no-store').json({ on: process.env.ADAL_LABOUR_ID_RULE !== '0' }))   // EF + 8 digits (src/services/labourIdRule.js); off: ADAL_LABOUR_ID_RULE=0
app.use('/api/system', aiKeysRouter)   // Settings → Photo refining keys (this PC only)
app.use("/api/quick-links", quickLinksRouter)
app.use("/api/auth", authRouter)
app.use('/api/lmis', lmisAccountsRouter)
app.use('/api/musaned', musanedAccountsRouter)
app.use('/api/visa', accountsRouter('visa_accounts', 'visa_account'))
app.use('/api/tasheer', accountsRouter('tasheer_accounts', 'tasheer_account'))
app.use('/api/insurance', accountsRouter('insurance_accounts', 'insurance_account'))
app.use('/api/portals', (await import('./src/routes/agencyPassword.js')).default)   // Settings → Portals: one password for the agency (off: ADAL_AGENCY_PASSWORD=0)
app.use('/api', (await import('./src/routes/agencyDetails.js')).default)   // Settings → Agency: the owner's name and the phones, changeable after the first start (off: ADAL_AGENCY_DETAILS=0)
app.get('/api/setup-checklist', async (req, res) => {   // Settings → Agency: the new agency's setup checklist, read only (services/setupChecklist.js); off: ADAL_SETUP_CHECKLIST=0
  const c = await import('./src/services/setupChecklist.js')
  if (!c.setupChecklistOn()) return res.set('Cache-Control', 'no-store').json({ on: false, items: [] })
  try { res.set('Cache-Control', 'no-store').json(await c.setupChecklist(req.app.locals.db)) } catch (e) { res.status(500).json({ error: e.message }) }
})
app.use('/api/cv', cvRouter)
app.use('/api', (await import('./src/routes/runClaims.js')).default)   // which PC runs which girl and site now (robots on every PC)
app.use('/api', (await import('./src/routes/stepPopup.js')).default)   // the "Her CV" pop-up: the agency's mobile number
app.use('/api/settings', settingsRouter)
app.use('/api', (await import('./src/routes/mainProxy.js')).default)   // a Companion: the robots' live calls go to the main PC
// Robots in Adal Robots (services/robotsInApp.js): a run's tab, the person's clicks, Stop and Continue go there.
app.use('/api', (await import('./src/services/robotsLink.js')).robotsLink)
app.use('/api', (await import('./src/routes/musanedAsk.js')).default)   // "Make Musaned": asked only when it may be
app.use('/api', automationsRouter)
// 3-green-tick verification gate + the LAN endpoints the Employee-PC Companion talks to
app.use('/api', verificationRouter)
app.use('/api', newProfileRouter)
app.use('/api', (await import('./src/routes/scan.js')).default)   // the Scan button (WIA)
app.use('/api', (await import('./src/routes/refineCompare.js')).default)   // faithful Refine with before / after
app.use('/tess', tessFilesRouter)   // the passport reader's files for another PC's window
app.use('/api', runHistoryRouter)   // what each robot did, 30 days
app.use('/api', (await import('./src/routes/money.js')).default)   // money per girl, only for a role that may see money (services/money.js; off: ADAL_MONEY=0)
app.use('/api', (await import('./src/routes/reportsExcel.js')).default)   // the reports page, Excel export and bulk import (off: ADAL_REPORTS=0, ADAL_EXCEL=0)
app.use('/api', runPriorityRouter)  // runs waiting to start: move up/down, run next
app.use('/api', (await import('./src/routes/tower.js')).default)   // crash reports from the pages and Go programs (Admin → Fleet)
app.use('/api', cropReviewsRouter)   // crops a person checks before they go into her boxes
app.use('/api', chatRouter)
app.use('/api', trashRouter)
app.use('/api', (await import('./src/routes/dataRights.js')).default)   // consent, export / erase one candidate, audit log
app.use('/api', mainPCRouter)
app.use('/api', mobileRouter)   // the phone app pairs with this PC
app.use('/api', branchMergeRouter)
app.use('/api', (await import('./src/routes/girlSms.js')).default)   // SMS to the girls when their status changes, sent by the agency's phone (off by default; ADAL_GIRL_SMS=0 hard off)
app.use('/api', (await import('./src/routes/codesPhone.js')).default)   // which phone is the codes phone (off: ADAL_CODES_PHONE=0)
app.use('/api', (await import('./src/routes/waBusiness.js')).default)   // the official WhatsApp Business as an optional sender (off by default; ADAL_WA_BUSINESS=0 hard off)
app.use('/api', (await import('./src/routes/agentPage.js')).default)   // the agent page: a private link, the agent chooses online (off: ADAL_AGENT_PAGE=0)
app.use('/api', (await import('./src/routes/branchShare.js')).default)   // branches linked with one password, a profile shared with one click (off: ADAL_BRANCH_SHARE=0)
app.use('/api', companionDocsRouter)   // a Companion's own photos and documents: what changed
app.use('/api', lanUpdateRouter)   // the signed release this PC runs, for its own Companions
app.use('/api', standbyRouter)   // every Companion: the server in waiting, and its merge back
app.use('/api', wafidRouter)
app.use('/api', backupRouter)
app.use('/api', officeRouter)    // office health, morning backup line, end-of-day card
app.use('/api', replicaRouter)   // Companions keep a locked copy; /safety (backup age, licence end)
app.use('/api', contractsRouter)
app.use('/api', (await import('./src/routes/robotResults.js')).default)   // the robots' results page (off: ADAL_ROBOT_RESULTS=0)
app.use('/api', (await import('./src/routes/nightChecks.js')).default)   // Settings → Robots at night (off: ADAL_NIGHT_CHECKS=0)
app.use('/api', (await import('./src/routes/statusSweep.js')).default)   // "Update all statuses" (off: ADAL_STATUS_SWEEP=0)
app.use('/api', (await import('./src/routes/codeNotices.js')).default)   // the 🔑 code notices: ✕, newest only (off: ADAL_CODE_NOTICE_ONE=0)
app.use('/api', embassyRouter)   // the embassy print (3 pages a girl)
app.use('/api', (await import('./src/routes/waOwn.js')).default)   // own WhatsApp on each PC (behind a switch)
app.use('/api', (await import('./src/routes/waSend.js')).default)   // "Send on WhatsApp" (CV preview) and the WhatsApp page
app.use('/api', whatsappRouter)   // Settings → WhatsApp, CVs to agents
app.use('/api', (await import('./src/routes/agencyConfig.js')).default)   // per-agency config record + first-run sign-up (flags)
watchPaid(db)

// Utility function to safely check/add missing columns
async function ensureColumn(table, column, addFn) {
  const has = await db.schema.hasColumn(table, column)
  if (!has) await db.schema.table(table, addFn)
}

// 1. Initialize the database on startup
async function initSystem() {
  try {
    // Run migrations dynamically
    try {
      await db.migrate.latest()
      console.log('✅ Database migrations up to date')
      await ensureTenancySchema(db)
      // The Google keys pasted in Settings (photo refining), ready before the first Refine.
      import('./src/services/aiKeys.js').then(k => k.loadAiKeys(db)).catch(() => {})
      // Once, a minute after start: profiles whose passport left place of birth /
      // issue date empty get them read from the passport picture.
      setTimeout(async () => {
        try {
          if (notMainPC()) return   // (the main PC does it once for the agency)
          const KEY = 'passport_details_backfill_v1'
          if (await db('settings').where('key', KEY).first()) return
          const { backfillPassportDetails } = await import('./src/services/passportDetails.js')
          const n = await backfillPassportDetails(db)
          await db('settings').insert({ key: KEY, value: new Date().toISOString() }).catch(() => {})
          console.log(`[passport details] checked ${n} profile(s) missing place of birth / issue date`)
        } catch (e) { console.warn('[passport details] backfill:', e.message) }
      }, 60000)
      // A passport whose place of birth / issue date was not read is tried again later (not skipped for ever).
      if (process.env.ADAL_ISOLATED !== '1') import('./src/services/passportRetry.js').then(m => m.startPassportRetry(db, { main: !notMainPC() })).catch(e => console.warn('[passport retry]', e.message))
      // (ADAL_ISOLATED=1, a scratch copy for tests: no WhatsApp, no browser — they would reach this PC's real ones.)
      if (process.env.ADAL_ISOLATED !== '1') {
        if (!notMainPC()) import('./src/services/whatsapp.js').then(w => w.startWhatsApp(db)).catch(e => console.warn('[whatsapp]', e.message))
        import('./src/services/browser.js').then(b => b.startBrowserQuietly())
      }
      import('./src/services/secretStore.js').then(s => s.moveSecretsToVault())
      import('./src/services/accountVault.js').then(async v => {
        const lock = () => v.sealStored(db).catch(e => console.warn('[vault]', e.message))
        // First: the key really opens this database's passwords (else the kept copy
        // that does is put back) — nothing is locked with a wrong key meanwhile.
        await import('./src/services/keySafe.js').then(k => k.guardVaultKey(db)).catch(e => console.warn('[keys]', e.message))
        lock()
        setInterval(lock, 60_000).unref()
      })
    } catch (migErr) {
      console.warn('⚠️ Migration check skipped or non-critical issue:', migErr.message)
    }

    // Handle initial schema checks/updates for Profiles & Brokers
    const hasProfiles = await db.schema.hasTable('profiles')
    if (!hasProfiles) {
      await db.schema.createTable('profiles', (table) => {
        table.increments('id').primary()
        table.string('full_name')
        table.string('phone_number')
        table.string('national_id')
        table.string('passport_number')
        table.string('status').defaultTo('pending')
        table.integer('broker_id').nullable()
        table.string('notes')
        table.string('room')
        table.string('table_name')
        table.string('box_number')
        table.timestamps(true, true)
      })
    } else {
      await ensureColumn('profiles', 'broker_id', (t) => t.integer('broker_id').nullable())
      await ensureColumn('profiles', 'notes', (t) => t.string('notes'))
      await ensureColumn('profiles', 'room', (t) => t.string('room'))
      await ensureColumn('profiles', 'table_name', (t) => t.string('table_name'))
      await ensureColumn('profiles', 'box_number', (t) => t.string('box_number'))
    }

    const hasBrokers = await db.schema.hasTable('brokers')
    if (!hasBrokers) {
      await db.schema.createTable('brokers', (table) => {
        table.increments('id').primary()
        table.string('name')
        table.string('address')
        table.string('contact1')
        table.string('contact2')
        table.string('notes')
        table.timestamps(true, true)
      })
    } else {
      await ensureColumn('brokers', 'contact2', (t) => t.string('contact2'))
      await ensureColumn('brokers', 'notes', (t) => t.string('notes'))
      await ensureColumn('brokers', 'created_by', (t) => t.integer('created_by'))
    }

    // The company-setup password (first run). Locking and paying are handled
    // by subscription.js; the old hardware-fingerprint lock is gone.
    if (!(await db('license').first())) {
      const defaultDevHash = await bcrypt.hash(process.env.DEV_MASTER_PASSWORD || '759126348', 10)
      await db('license').insert({ fingerprint: '', dev_password_hash: defaultDevHash })
    }
    // Every PC of the agency on its own full copy, kept the same (docs/companion-full.md).
    try { await import('./src/services/verification.js').then(v => v.ensureVerificationSchema(db)) } catch {}
    try { await startSync(db) } catch (e) { console.error('❌ The copying between PCs did not start:', e.message) }
    // A run pressed here came in through the copying: this PC's Adal Robots looks at once (robotsNudge.js; off: ADAL_ROBOTS_NUDGE=0).
    try { const [S, N, L] = await Promise.all([import('./src/services/sync/index.js'), import('./src/services/robotsNudge.js'), import('./src/services/robotsLink.js')]); N.startRobotsNudge({ node: S.syncNode(), ask: L.askRobots, robotsHere: ROBOTS_HERE }) } catch (e) { console.warn('[robots] nudge:', e.message) }
  } catch (err) {
    console.error('❌ System initialization failed:', err)
    process.exit(1)
  }
}

app.locals.runInit = initSystem
if (process.env.ADAL_ISOLATED !== '1') setInterval(async () => { try { await maybeNotify(app.locals.db, statusPayload()) } catch {} }, 3600000)

// Helper function to filter object keys
function pick(obj, keys) {
  const out = {}
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined) {
      out[key] = obj[key]
    }
  }
  return out
}

// Sign-in codes are typed by people only: what an older version kept (the
// Musaned authenticator key, the SMS link key, the phone mark) is deleted.
for (const name of ['totp_musaned', 'otp_sms_key']) { try { if (removeSecret(name)) console.log(`🧹 removed the saved ${name}`) } catch {} }
try { fs.rmSync(path.join(__dirname, 'data/otp-phone.json'), { force: true }) } catch {}

// 2. Core Application Routes
app.get('/api/system/diag', (req, res) => res.json(diagReport(app.locals.db)))
// Is each government portal answering? (?now=1 checks again first)
app.get('/api/system/portals', async (req, res) => {
  const p = await import('./src/services/portalHealth.js')
  res.json(req.query.now ? await p.checkPortals({ retryMs: 5000 }) : p.portalStatus())
})
// The office's PCs sharing their power: how strong each is now, what it does (services/sharePower.js).
app.get('/api/system/share-power', async (req, res) => {
  try { res.json(await (await import('./src/services/sharePower.js')).shareReport(app.locals.db)) }
  catch (e) { res.status(500).json({ error: e.message }) }
})
// Settings → Health: each robot's last success and failure (read-only, starts nothing).
app.get('/api/system/automation-health', async (req, res) => {
  try { res.json(await (await import('./src/services/automationHealth.js')).automationHealth(app.locals.db)) }
  catch (e) { res.status(500).json({ error: e.message }) }
})
app.get('/api/health', (req, res) => {
  // role/instance let another PC check it is choosing a real main PC.
  // acting: an Adal Companion (the older Go kind) standing in for the main PC while it is away (services/standby).
  res.json({ status: 'ok', role: isCompanion() ? 'companion' : isFollower() ? 'follower' : 'main', main_url: mainURL() || undefined, instance: instanceId(), ...(process.env.ADAL_FIND_MAIN_FAST !== '0' ? { host: os.hostname() } : {}), ...(process.env.ADAL_ACTING_MAIN === '1' ? { acting: true, acting_since: process.env.ADAL_ACTING_SINCE || null } : {}) })
})

app.get('/api/dashboard', async (req, res) => {
  try {
    const profiles = await db('profiles').count('id as count').first()
    const brokers = await db('brokers').count('id as count').first()
    const byStatus = await db('profiles')
      .select('status')
      .count('id as count')
      .groupBy('status')

    const statusCounts = { pending: 0, in_progress: 0, completed: 0 }
    for (const row of byStatus) {
      const key = row.status || 'pending'
      statusCounts[key] = Number(row.count) || 0
    }

    const recent = await db('profiles')
      .leftJoin('brokers', 'profiles.broker_id', 'brokers.id')
      .select(
        'profiles.id',
        'profiles.full_name',
        'profiles.phone_number',
        'profiles.status',
        'profiles.created_at',
        'brokers.name as broker_name'
      )
      .orderBy('profiles.created_at', 'desc')
      .limit(5)

    res.json({
      totalProfiles: Number(profiles?.count) || 0,
      totalBrokers: Number(brokers?.count) || 0,
      statusCounts,
      recent,
    })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to load dashboard' })
  }
})

app.get('/api/profiles', async (req, res) => {
  try {
    const { q, status, broker_id } = req.query
    let query = db('profiles')
      .leftJoin('brokers', 'profiles.broker_id', 'brokers.id')
      .select('profiles.*', 'brokers.name as broker_name')
      .orderBy('profiles.created_at', 'desc')

    if (q && String(q).trim()) {
      const term = `%${String(q).trim()}%`
      query = query.where(function () {
        this.where('profiles.full_name', 'like', term)
          .orWhere('profiles.phone_number', 'like', term)
          .orWhere('profiles.national_id', 'like', term)
          .orWhere('profiles.passport_number', 'like', term)
          .orWhere('profiles.labor_id', 'like', term)
      })
    }

    if (status && status !== 'all') {
      query = query.where('profiles.status', status)
    }

    if (broker_id) {
      query = query.where('profiles.broker_id', broker_id)
    }

    res.json((await query).map(p => fillChildren(fillTown(p))))
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to load profiles' })
  }
})

// The Profiles page and the others that need every girl: what a list shows, searches and
// filters (her whole row is 3.5 kB, megabytes for all: 1.8 MB on the office PC). A window
// that has it gets only the rows that changed (services/changedRows.js).
app.get('/api/profiles/list', async (req, res) => {
  try {
    res.json(await db('profiles')
      .leftJoin('brokers', 'profiles.broker_id', 'brokers.id')
      .select(...['id', 'full_name', 'phone_number', 'national_id', 'passport_number', 'labor_id', 'order_id', 'status', 'broker_id', 'created_by', 'created_at', 'updated_at',
        'last_opened_at', 'work_experience', 'date_of_birth', 'marital_status', 'destination_country', 'skills', 'religion', 'chosen_at', 'musaned_stage',
        ...(process.env.ADAL_PROFILE_CHECKS !== '0' ? ['passport_expiry_date'] : [])].map(c => `profiles.${c}`), 'brokers.name as broker_name')   // passport_expiry_date: the list's passport warning and sort (review 2026-12-02)
      .orderBy('profiles.created_at', 'desc'))
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to load profiles' })
  }
})

// The search pad beside every page: only what it shows and searches (the full
// list is 3 MB+ for a thousand profiles and was fetched on every page).
app.get('/api/profiles/brief', async (req, res) => {
  try {
    res.json(await db('profiles')
      .leftJoin('brokers', 'profiles.broker_id', 'brokers.id')
      .select('profiles.id', 'profiles.full_name', 'profiles.passport_number', 'profiles.labor_id', 'profiles.phone_number',
        'profiles.order_id', 'profiles.updated_at', 'profiles.broker_id', 'profiles.destination_country', 'brokers.name as broker_name')
      .orderBy('profiles.created_at', 'desc'))
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to load profiles' })
  }
})

// A profile was opened: it becomes the most recent one on the list.
app.post('/api/profiles/:id/opened', async (req, res) => {
  try {
    await db('profiles').where('id', Number(req.params.id)).update({ last_opened_at: new Date().toISOString() })
    forgetAnswer('/api/profiles'); forgetAnswer('/api/profiles/list')
    res.json({ ok: true })
  } catch (err) {
    res.status(500).json({ error: 'Could not note it' })
  }
})

app.get('/api/profiles/:id', async (req, res) => {
  try {
    const profile = await db('profiles')
      .leftJoin('brokers', 'profiles.broker_id', 'brokers.id')
      .select('profiles.*', 'brokers.name as broker_name')
      .where('profiles.id', req.params.id)
      .first()

    if (!profile) return res.status(404).json({ error: 'Not found' })
    res.json(fillChildren(fillTown(profile)))
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to load profile' })
  }
})

// Labor IDs are capitals, however they were typed.
function capitalIds(data) {
  for (const k of ['labor_id', 'emergency_labor_id']) if (typeof data[k] === 'string') data[k] = data[k].trim().toUpperCase()
  // The Labour ID's own form, EF + 8 digits (src/services/labourIdRule.js; a value not fitting is kept as typed).
  if (typeof data.labor_id === 'string' && labourIdRule) data.labor_id = labourIdRule.normalLabour(data.labor_id)
}
const labourIdRule = await import('./src/services/labourIdRule.js').catch(() => null)

app.post('/api/profiles', async (req, res) => {
  try {
    const data = pick(req.body, [
      'full_name',
      'middle_name',
      'order_id',
      'phone_number',
      'national_id',
      'passport_number',
      'status',
      'broker_id',
      'notes',
      'room',
      'table_name',
      'box_number',
      'religion',
      'marital_status',
      'children_count',
      'weight',
      'height',
      'complexion',
      'living_town',
      'mother_name',
      'father_name',
      'spouse_name',
      'education_level',
      'speaks_english',
      'speaks_arabic',
      'skills',
      'previous_employment',
      'work_experience',
      'experience_country',
      'experience_years',
      'region',
      'zone_subcity',
      'labor_id',
      'personal_number',
      'emergency_name',
      'emergency_phone',
      'emergency_gender',
      'emergency_relationship',
      'emergency_labor_id',
      'visa_stage', 'visa_application_number', 'medical_valid_from', 'medical_valid_until',
      'tasheer_date', 'tasheer_time', 'tasheer_center', 'tasheer_ref', 'wafid_appt_date', 'wafid_appt_time', 'wafid_center', 'wafid_slip_number',
      'cooking_skill',
      'destination_country',
      'date_of_birth',
      'gender',
      'nationality',
      'place_of_birth',
      'passport_issue_date',
      'passport_expiry_date',
      'first_name',
      'last_name',
      'phone_number_2',
      'created_by',
    ])
    capitalIds(data)

    if (!data.full_name?.trim() || !data.phone_number?.trim()) {
      return res.status(400).json({ error: 'Full name and phone are required' })
    }

    data.status = data.status || 'pending'
    data.created_by = (data.created_by || '').toString().trim() || 'System'
    if (data.broker_id === '' || data.broker_id === null) data.broker_id = null
    else if (data.broker_id !== undefined) data.broker_id = Number(data.broker_id)
    withLivingTown(data)   // empty living town: her place of birth
    withChildren(data)     // no number of children: 0

    const [id] = await db('profiles').insert(data)
    const profile = await db('profiles')
      .leftJoin('brokers', 'profiles.broker_id', 'brokers.id')
      .select('profiles.*', 'brokers.name as broker_name')
      .where('profiles.id', id)
      .first()

    // Saved: the page goes on at once; what the robots start because of it runs behind.
    res.status(201).json(profile)
    setImmediate(async () => {
      try {
        const { onProfileUpdated } = await import('./src/services/autoTrigger.js')
        await onProfileUpdated(db, id)
      } catch (e) {
        console.error('[profiles] autoTrigger after create:', e.message)
      }
    })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to create profile' })
  }
})

app.put('/api/profiles/:id', async (req, res) => {
  try {
    const existing = await db('profiles').where('id', req.params.id).first()
    if (!existing) return res.status(404).json({ error: 'Not found' })

    const data = pick(req.body, [
      'full_name',
      'middle_name',
      'order_id',
      'phone_number',
      'national_id',
      'passport_number',
      'status',
      'broker_id',
      'notes',
      'room',
      'table_name',
      'box_number',
      'religion',
      'marital_status',
      'children_count',
      'weight',
      'height',
      'complexion',
      'living_town',
      'mother_name',
      'father_name',
      'spouse_name',
      'education_level',
      'speaks_english',
      'speaks_arabic',
      'english_read', 'english_write', 'arabic_read', 'arabic_write',
      'skills',
      'previous_employment',
      'work_experience',
      'experience_country',
      'experience_years',
      'region',
      'zone_subcity',
      'labor_id',
      'personal_number',
      'emergency_name',
      'emergency_phone',
      'emergency_gender',
      'emergency_relationship',
      'emergency_labor_id',
      'visa_stage', 'visa_application_number', 'medical_valid_from', 'medical_valid_until',
      'tasheer_date', 'tasheer_time', 'tasheer_center', 'tasheer_ref', 'wafid_appt_date', 'wafid_appt_time', 'wafid_center', 'wafid_slip_number',
      'cooking_skill',
      'destination_country',
      'date_of_birth',
      'gender',
      'nationality',
      'place_of_birth',
      'passport_issue_date',
      'passport_expiry_date',
      'first_name',
      'last_name',
      'phone_number_2',
      // Visa & Contract (filled by the Musaned contract check, editable by hand)
      'musaned_stage', 'musaned_payment', 'musaned_pro', 'contract_number', 'visa_number', 'tawassut_number',
      'employer_name', 'employer_id', 'employer_phone', 'employer_address', 'work_city', 'salary',
      'contract_date', 'issuing_authority', 'job_title',
    ])
    capitalIds(data)

    if (data.full_name !== undefined && !String(data.full_name).trim()) {
      return res.status(400).json({ error: 'Full name is required' })
    }
    if (data.phone_number !== undefined && !String(data.phone_number).trim()) {
      return res.status(400).json({ error: 'Phone is required' })
    }

    if (data.broker_id === '' || data.broker_id === null) data.broker_id = null
    else if (data.broker_id !== undefined) data.broker_id = Number(data.broker_id)

    withLivingTown(data, existing)   // empty living town: her place of birth
    withChildren(data, existing)     // no number of children: 0
    data.updated_at = new Date().toISOString()
    await db('profiles').where('id', req.params.id).update(data)

    const profile = await db('profiles')
      .leftJoin('brokers', 'profiles.broker_id', 'brokers.id')
      .select('profiles.*', 'brokers.name as broker_name')
      .where('profiles.id', req.params.id)
      .first()

    // AUTO-TRIGGER HOOK
    res.json(profile)
    const changedId = req.params.id
    setImmediate(async () => {
      try {
        const { onProfileUpdated } = await import('./src/services/autoTrigger.js')
        await onProfileUpdated(db, changedId)
      } catch (e) {
        console.error('[profiles] autoTrigger after update:', e.message)
      }
    })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to update profile' })
  }
})

app.delete('/api/profiles/:id', async (req, res) => {
  try {
    // To the Trash (with its documents), restorable from the main PC.
    const deleted = await moveToTrash(db, 'profile', req.params.id, req)
    if (!deleted) return res.status(404).json({ error: 'Not found' })
    res.json({ success: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to delete profile' })
  }
})

app.post('/api/brokers/assign', async (req, res) => {
  try {
    const db = req.app.locals.db
    const profileId = Number(req.body.profileId ?? req.body.profile_id)
    const brokerId = Number(req.body.brokerId ?? req.body.broker_id)
    if (!profileId || !brokerId) {
      return res.status(400).json({ error: 'profileId and brokerId required' })
    }
    await db('profiles').where({ id: profileId }).update({
      broker_id: brokerId,
      updated_at: db.fn.now()
    })
    res.json({ message: 'Assigned', profileId, brokerId })
  } catch (e) {
    console.error(e)
    res.status(500).json({ error: e.message })
  }
})

app.post('/api/brokers/unassign', async (req, res) => {
  try {
    const db = req.app.locals.db
    const profileId = Number(req.body.profileId ?? req.body.profile_id)
    if (!profileId) return res.status(400).json({ error: 'profileId required' })
    await db('profiles').where({ id: profileId }).update({ broker_id: null, updated_at: db.fn.now() })
    res.json({ message: 'Unassigned' })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.get('/api/brokers', async (req, res) => {
  try {
    const { q } = req.query
    let query = db('brokers').select('brokers.*').orderBy('brokers.name')
    const uid = req.session?.userId || req.auth?.userId
    const role = req.session?.role || req.auth?.role
    if (uid && role === 'employee') {
      query = query.where(function () {
        this.where('brokers.created_by', uid).orWhereNull('brokers.created_by')
      })
    }

    if (q && String(q).trim()) {
      const term = `%${String(q).trim()}%`
      query = query.where(function () {
        this.where('name', 'like', term)
          .orWhere('address', 'like', term)
          .orWhere('contact1', 'like', term)
          .orWhere('contact2', 'like', term)
      })
    }

    const brokers = await query
    const counts = await db('profiles')
      .select('broker_id')
      .count('id as count')
      .whereNotNull('broker_id')
      .groupBy('broker_id')

    const countMap = Object.fromEntries(
      counts.map((r) => [String(r.broker_id), Number(r.count) || 0])
    )

    res.json(
      brokers.map((b) => ({
        ...b,
        profile_count: countMap[String(b.id)] || 0,
      }))
    )
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to load brokers' })
  }
})

app.get('/api/brokers/:id', async (req, res) => {
  try {
    const broker = await db('brokers').where('id', req.params.id).first()
    if (!broker) return res.status(404).json({ error: 'Not found' })

    const profile_count = await db('profiles')
      .where('broker_id', broker.id)
      .count('id as count')
      .first()

    res.json({
      ...broker,
      profile_count: Number(profile_count?.count) || 0,
    })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to load broker' })
  }
})

app.post('/api/brokers', async (req, res) => {
  try {
    const data = pick(req.body, ['name', 'address', 'contact1', 'contact2', 'notes', 'created_by'])
    if (!data.name?.trim()) {
      return res.status(400).json({ error: 'Name is required' })
    }

    data.created_by = (data.created_by || '').toString().trim() || null

    const [id] = await db('brokers').insert(data)
    const broker = await db('brokers').where('id', id).first()
    res.status(201).json({ ...broker, profile_count: 0 })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to create broker' })
  }
})

app.put('/api/brokers/:id', async (req, res) => {
  try {
    const existing = await db('brokers').where('id', req.params.id).first()
    if (!existing) return res.status(404).json({ error: 'Not found' })

    const data = pick(req.body, ['name', 'address', 'contact1', 'contact2', 'notes'])
    if (data.name !== undefined && !String(data.name).trim()) {
      return res.status(400).json({ error: 'Name is required' })
    }

    data.updated_at = new Date().toISOString()
    await db('brokers').where('id', req.params.id).update(data)

    const broker = await db('brokers').where('id', req.params.id).first()
    const profile_count = await db('profiles')
      .where('broker_id', broker.id)
      .count('id as count')
      .first()

    res.json({
      ...broker,
      profile_count: Number(profile_count?.count) || 0,
    })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to update broker' })
  }
})

app.delete('/api/brokers/:id', async (req, res) => {
  try {
    // To the Trash; its profiles are kept (and get the broker back on restore).
    const deleted = await moveToTrash(db, 'broker', req.params.id, req)
    if (!deleted) return res.status(404).json({ error: 'Not found' })
    res.json({ success: true })
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to delete broker' })
  }
})

// Fetch & auto-create permanent profile fields
app.get('/api/profiles/:id/fields', async (req, res) => {
  try {
    res.json(await profileFields(req.app.locals.db, req.params.id))
  } catch (err) {
    console.error('Fields error:', err)
    res.status(500).json({ error: 'Failed to load profile fields' })
  }
})

// File upload routes
app.use('/api', filesRouter)

// Checklist route for bulk status resolution
app.get('/api/checklist', async (req, res) => {
  try {
    const database = req.app.locals.db

    const profiles = await database('profiles')
      .leftJoin('brokers', 'profiles.broker_id', 'brokers.id')
      .select(
        'profiles.id',
        'profiles.full_name',
        'profiles.phone_number',
        'profiles.status',
        'profiles.national_id',
        'profiles.passport_number',
        'brokers.name as broker_name'
      )
      .orderBy('profiles.created_at', 'desc')

    const result = []
    for (const p of profiles) {
      const fields = await database('profile_fields')
        .leftJoin('files', 'profile_fields.id', 'files.profile_field_id')
        .where('profile_fields.profile_id', p.id)
        .select('profile_fields.name', 'files.id as file_id')

      const fieldStatus = {}
      fields.forEach((f) => {
        fieldStatus[f.name] = !!f.file_id
      })

      result.push({ ...p, fieldStatus })
    }

    res.json(result)
  } catch (err) {
    console.error('Checklist error:', err)
    res.status(500).json({ error: 'Failed to load checklist' })
  }
})

// One status page's profiles and documents at once: the page asks every few seconds.
app.get('/api/checklists/:id/live', async (req, res) => {
  try {
    const db = req.app.locals.db
    const profiles = await db('checklist_profiles')
      .join('profiles', 'checklist_profiles.profile_id', 'profiles.id')
      .leftJoin('brokers', 'profiles.broker_id', 'brokers.id')
      .where('checklist_id', req.params.id)
      .select('profiles.*', 'brokers.name as broker_name')
    const rows = await db('profile_fields').whereIn('profile_id', profiles.map(p => p.id)).orderBy('id').select('id', 'profile_id', 'name')
    const files = await db('files').whereIn('profile_field_id', rows.map(r => r.id)).select('id', 'profile_field_id', 'original_name', 'mimetype')
    const filesOf = new Map()
    for (const f of files) filesOf.set(f.profile_field_id, [...(filesOf.get(f.profile_field_id) || []), f])
    const fields = {}
    for (const r of rows) {
      const list = fields[r.profile_id] ||= []
      let same = list.find(f => f.name === r.name)
      if (!same) list.push(same = { id: r.id, name: r.name, files: [] })
      same.files.push(...(filesOf.get(r.id) || []))
    }
    res.json({ profiles, fields })
  } catch (err) {
    console.error('Checklist live error:', err)
    res.status(500).json({ error: 'Failed to load checklist' })
  }
})

// Checklists management
app.get('/api/checklists', async (req, res) => {
  try {
    const db = req.app.locals.db
    const checklists = await db('checklists').orderBy('created_at', 'desc')
    // Three reads for all of them (not three per checklist): the page opens at once.
    const members = await db('checklist_profiles')
      .join('profiles', 'checklist_profiles.profile_id', 'profiles.id')
      .leftJoin('brokers', 'profiles.broker_id', 'brokers.id')
      .select('checklist_profiles.checklist_id as __checklist', 'profiles.*', 'brokers.name as broker_name')
    const cellRows = await db('checklist_cells').select('checklist_id', 'profile_id', 'column', 'value').catch(() => [])
    const by = (rows, key) => rows.reduce((m, r) => { (m[r[key]] ||= []).push(r); return m }, {})
    const profilesOf = by(members, '__checklist'), cellsOf = by(cellRows, 'checklist_id')
    res.json(checklists.map(c => {
      let columns = null
      try { columns = c.columns ? JSON.parse(c.columns) : null } catch {}
      const profiles = (profilesOf[c.id] || []).map(({ __checklist, ...p }) => p)
      const cells = (cellsOf[c.id] || []).map(({ checklist_id, ...x }) => x)
      return { ...c, columns, cells, profiles }
    }))
  } catch (err) {
    console.error(err)
    res.status(500).json({ error: 'Failed to load checklists' })
  }
})

app.post('/api/checklists', async (req, res) => {
  try {
    const db = req.app.locals.db
    const name = String(req.body?.name || '').trim().slice(0, 120)
    if (!name) return res.status(400).json({ error: 'Name is required' })
    // Made from profiles picked on the list: they go in at once.
    const ids = [...new Set((req.body?.profile_ids || []).map(Number).filter(Boolean))].slice(0, 2000)
    const id = await db.transaction(async (t) => {
      const [newId] = await t('checklists').insert({ name })
      for (let i = 0; i < ids.length; i += 200) await t('checklist_profiles').insert(ids.slice(i, i + 200).map(profile_id => ({ checklist_id: newId, profile_id })))
      return newId
    })
    res.status(201).json({ id, name, added: ids.length, profiles: [] })
  } catch (err) {
    res.status(500).json({ error: 'Failed to create checklist' })
  }
})

app.delete('/api/checklists/:id', async (req, res) => {
  try {
    await moveToTrash(req.app.locals.db, 'checklist', req.params.id, req)
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete checklist' })
  }
})

// The checklist's columns: [{ key, kind: 'doc' | 'info' | 'own', label, type?: 'tick' | 'text' }].
app.put('/api/checklists/:id/columns', async (req, res) => {
  try {
    const cols = Array.isArray(req.body?.columns) ? req.body.columns.slice(0, 80).map(c => ({
      key: String(c.key || '').slice(0, 80), kind: ['doc', 'info', 'own'].includes(c.kind) ? c.kind : 'own',
      label: String(c.label || c.key || '').slice(0, 60), ...(c.kind === 'own' ? { type: c.type === 'text' ? 'text' : 'tick' } : {}),
    })).filter(c => c.key) : null
    await req.app.locals.db('checklists').where('id', req.params.id).update({ columns: cols ? JSON.stringify(cols) : null, updated_at: new Date().toISOString() })
    res.json({ success: true, columns: cols })
  } catch (err) {
    res.status(500).json({ error: 'Failed to save the columns' })
  }
})

// What is written in one of the checklist's own columns for one profile.
app.put('/api/checklists/:id/cells', async (req, res) => {
  try {
    const db = req.app.locals.db
    const { profile_id, column } = req.body || {}
    const value = req.body?.value == null ? '' : String(req.body.value).slice(0, 500)
    const where = { checklist_id: Number(req.params.id), profile_id: Number(profile_id), column: String(column || '').slice(0, 80) }
    if (!where.profile_id || !where.column) return res.status(400).json({ error: 'profile_id and column are needed' })
    const n = await db('checklist_cells').where(where).update({ value })
    if (!n) await db('checklist_cells').insert({ ...where, value })
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to save' })
  }
})

app.post('/api/checklists/:id/profiles', async (req, res) => {
  try {
    const db = req.app.locals.db
    const ids = [...new Set([...(req.body?.profile_ids || []), req.body?.profile_id].map(Number).filter(Boolean))].slice(0, 2000)
    const checklist_id = Number(req.params.id)
    const had = new Set((await db('checklist_profiles').where({ checklist_id }).whereIn('profile_id', ids).pluck('profile_id')).map(Number))
    const fresh = ids.filter(i => !had.has(i))
    for (let i = 0; i < fresh.length; i += 200) await db('checklist_profiles').insert(fresh.slice(i, i + 200).map(profile_id => ({ checklist_id, profile_id })))
    res.json({ success: true, added: fresh.length })
  } catch (err) {
    res.status(500).json({ error: 'Failed to add profile' })
  }
})

app.delete('/api/checklists/:id/profiles/:profileId', async (req, res) => {
  try {
    await req.app.locals.db('checklist_profiles')
      .where({ checklist_id: req.params.id, profile_id: req.params.profileId })
      .del()
    res.json({ success: true })
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove profile' })
  }
})

// Ensure public directory exists for wallpaper
if (!fs.existsSync('./public')) {
  fs.mkdirSync('./public')
}

// Wallpaper routes
const wallpaperStorage = multer.diskStorage({
  destination: './public',
  filename: (req, file, cb) => cb(null, 'wallpaper.jpg')
})
const uploadWallpaper = multer({ 
  storage: wallpaperStorage,
  limits: { fileSize: 5 * 1024 * 1024 }
})

app.post('/api/settings/wallpaper', uploadWallpaper.single('wallpaper'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' })
  res.json({ success: true, url: '/api/wallpaper' })
})

app.get('/api/wallpaper', (req, res) => {
  const filePath = path.resolve('./public/wallpaper.jpg')
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath)
  } else {
    res.status(404).json({ error: 'No wallpaper set' })
  }
})

app.delete('/api/settings/wallpaper', (req, res) => {
  const filePath = path.resolve('./public/wallpaper.jpg')
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath)
  }
  res.json({ success: true })
})

// Save Host/Port Settings to .env
app.post('/api/settings', (req, res) => {
  try {
    const { host, port } = req.body
    let envContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : ''

    const lines = envContent.split('\n').filter((line) => line.trim() !== '')
    let hostUpdated = false
    let portUpdated = false

    const newLines = lines.map((line) => {
      if (line.startsWith('HOST=')) {
        hostUpdated = true
        return `HOST=${host}`
      }
      if (line.startsWith('PORT=')) {
        portUpdated = true
        return `PORT=${port}`
      }
      return line
    })

    if (!hostUpdated) newLines.push(`HOST=${host}`)
    if (!portUpdated) newLines.push(`PORT=${port}`)

    fs.writeFileSync(envPath, newLines.join('\n') + '\n', 'utf8')

    res.json({
      success: true,
      message: 'Settings saved. Restart backend to apply network changes.',
    })
  } catch (err) {
    console.error('❌ SETTINGS SAVE ERROR:', err)
    res.status(500).json({ error: err.message })
  }
})

// --- AI CHAT ENDPOINT ---
app.post('/api/chat', async (req, res) => {
  try {
    const { message } = req.body
    if (!message) return res.status(400).json({ error: 'Message required' })

    const response = await fetch('https://api.deepseek.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.DEEPSESTREAM_API_KEY || process.env.DEEPSEEK_API_KEY}`
      },
      body: JSON.stringify({
        model: process.env.AI_MODEL || 'deepseek-chat',
        messages: [
          { role: 'system', content: 'You are a helpful assistant for Adal, an Ethiopian employment agency CRM. Answer in Amharic or English as appropriate.' },
          { role: 'user', content: message }
        ],
        max_tokens: 500
      })
    })

    const data = await response.json()
    res.json({ reply: data.choices[0].message.content })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// ---------------------------------------------------------------------------
// Frontend (SPA) hosting — MUST remain after every API route.
// ---------------------------------------------------------------------------
const FRONTEND_CANDIDATES = [
  path.join(__dirname, '..', 'adal-keep-frontend', 'dist'), // packaged + updater layout
  path.join(__dirname, '..', 'frontend'),                   // legacy layout
  path.join(__dirname, '..', 'adal-keep-frontend'),         // source fallback
]

function resolveFrontendDir() {
  return FRONTEND_CANDIDATES.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) || null
}

const frontendDir = process.env.FRONTEND_DIR || resolveFrontendDir()
app.locals.frontendDir = frontendDir

if (frontendDir) {
  // Fast pages: the built files (their names change with every build) are
  // kept by the browser for good and sent gzipped; index.html is always fresh.
  app.use('/assets', pageFiles(frontendDir))   // a missing one is 404; an older build's are kept (services/pageFiles.js)
  setTimeout(() => keepPageFiles(frontendDir), 3 * 60 * 1000).unref()
  app.use(express.static(frontendDir, {
    setHeaders: (res, file) => res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache'),
  }))
  console.log(`🖥️  Serving UI from ${frontendDir}`)
} else {
  console.warn('⚠️  No built UI found — run "npm run build" inside adal-keep-frontend')
}

// Unmatched API calls must return JSON, never the SPA shell.
app.use('/api', (req, res) => {
  res.status(404).json({ error: `Unknown API route: ${req.method} ${req.originalUrl}` })
})

// SPA fallback for every non-API path.
if (frontendDir) {
  app.get('*', (req, res) => {
    res.sendFile(path.join(frontendDir, 'index.html'))
  })
}

// Global error handler
app.use((err, req, res, next) => {
  // A refused upload (wrong kind of file, too big) is the person's to fix: said plainly, not "internal error".
  if (err?.name === 'MulterError' || (err?.status >= 400 && err.status < 500)) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'The file is too big (10 MB at most)' : err.message
    console.warn('[upload] refused:', msg)
    return res.status(err.status && err.status < 500 ? err.status : 400).json({ error: msg })
  }
  console.error('Unhandled error:', err)
  res.status(err.status || 500).json({
    error: process.env.NODE_ENV === 'production'
      ? 'ውስጣዊ ስህተት ተፈጥሯል'
      : err.message
  })
})

// Auto-delete completed tasks older than 7 days
cron.schedule('0 2 * * *', async () => {
  try {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
    const deleted = await db('tasks')
      .where('status', 'done')
      .andWhere('updated_at', '<', cutoff)
      .del()
    if (deleted > 0) {
      console.log(`🗑️ Auto-deleted ${deleted} completed tasks older than 7 days`)
    }
  } catch (err) {
    console.error('Auto-delete failed:', err.message)
  }
})

// 5. Start Server
initSystem().then(() => {
  // A Companion standing in for the main PC listens on this PC only (127.0.0.1): the
  // office comes through adal-companion.exe (services/standby, ADAL_LISTEN_HOST).
  // Another copy of this server holds its port (2026-12-01, DESKTOP-RPFQ8LN: an own copy an earlier start left running
  // held 4140 and the database; the new one fought it — "SQLITE_BUSY" — and started no robots): said in one line, and
  // this one stops at once — no robots, no database work beside it (its program starts it again; adal-companion stops
  // an own copy whose program is gone first). Off: ADAL_STOP_ON_PORT_TAKEN=0.
  const portTaken = (e) => {
    if (e?.code !== 'EADDRINUSE' || process.env.ADAL_STOP_ON_PORT_TAKEN === '0') throw e
    console.error(`[server] another Adal Keep already holds port ${PORT} on this PC — this one stops (no robots, no database work beside it)`)
    process.exit(1)
  }
  const listening = app.listen(PORT, process.env.ADAL_LISTEN_HOST || undefined, () => {
    console.log(`🚀 Backend running on http://localhost:${PORT}`)
    // ADAL_ISOLATED=1: pages and data only — no robots, no scanner, no online copy, no
    // backups, no discovery, no updates (checking a copy of an agency on another PC).
    // A scratch copy in a test (ADAL_RUN_CLAIMS_SWEEP=1): a PC gone mid-run is still failed, "stopped — PC went away".
    if (process.env.ADAL_RUN_CLAIMS_SWEEP === '1') import('./src/services/runClaims.js').then(r => r.startRunClaims(app.locals.db)).catch(e => console.warn('[run claims]', e.message))
    // (Hamza's brain test: a scratch copy runs the real queue, claims and gate with a test runner instead of sites.)
    if (process.env.ADAL_ISOLATED === '1' && process.env.ADAL_BRAIN_TEST_RUNNER && ROBOTS_HERE) {
      (async () => {
      const [W, C, E, S] = await Promise.all([import('./src/services/worker.js'), import('./src/services/runClaims.js'), import('./src/services/robotsEverywhere.js'), import('./src/services/sync/index.js')])
      C.startRunClaims(db)
      if (notMainPC()) { E.startRobotsHere({ main: () => !notMainPC(), full: () => S.companionFullOn(), node: () => S.syncNode() }); W.setClaimGate(async () => E.robotsMayRunHere().may) }
      W.startWorker(db, notMainPC() ? { queueOnly: true, slot: (await import('./src/services/sync/ids.js')).currentSlot() } : {})
      console.log('🔒 Isolated, brain test: the real queue, claims and gate, a test runner instead of sites')
      })().catch(e => console.warn('[brain test]', e.message))
      return
    }
    if (process.env.ADAL_ISOLATED === '1') { console.log('🔒 Isolated: no background work'); return }
    startUpdateWatcher(app.locals.db) // a new version installs by itself when no run is working
    // Every PC: heartbeat, Adal's signed commands, crash reports (Admin → Fleet; behind a flag).
    import('./src/services/runClaims.js').then(r => r.startRunClaims(app.locals.db)).catch(e => console.warn('[run claims]', e.message))   // a PC gone mid-run: its run failed, "stopped — PC went away"
    import('./src/services/tower.js').then(async t => t.startTower(app.locals.db, { installedVersion: (await import('./src/services/cloudSync.js')).installedVersion })).catch(e => console.warn('[tower]', e.message))
    import('./src/services/screenClip.js').then(c => c.startClipWatcher(PORT)).catch(e => console.warn('[clip]', e.message)) // double C crops the screen anywhere on this PC
    import('./src/services/waOwn.js').then(w => w.startOwnWhatsApp(app.locals.db)).then(() => import('./src/services/waOwnHere.js')).then(w => w.startOwnLink(app.locals.db)).catch(e => console.warn('[own-whatsapp]', e.message))   // off unless switched on
    import('./src/services/clipRelay.js').then(c => c.startClipRelay()).catch(e => console.warn('[clip]', e.message))   // a Companion: its crops reach its own window on the main PC's pages
    // New selections on Musaned, every hour, on ONE PC of the agency (the main PC picks the strongest).
    if (ROBOTS_HERE) import('./src/services/selectionCheck.js').then(s => s.startSelectionCheck(app.locals.db)).catch(e => console.warn('[selection-check]', e.message))
    import('./src/services/nightChecks.js').then(s => s.startNightChecks(app.locals.db)).catch(e => console.warn('[night]', e.message))   // the read-only checks at night (off: ADAL_NIGHT_CHECKS=0)
    import('./src/services/pressedPC.js').then(s => s.startPressedRescue(app.locals.db)).catch(e => console.warn('[pressed]', e.message))   // a run pressed on a PC no robots answer to (off: ADAL_PRESSED_RESCUE=0)
    if (isFollower()) {
      // Another PC is the main PC: all work happens there, nothing here.
      console.log(`🔗 This PC follows the main PC at ${mainURL()} — no automations, no discovery here`)
      return
    }
    // Every PC: its own scans, read here at once (the passport, the document's kind), on its own copy.
    startFolderWatcher(db, 1)     // watches the inbox for new files
    // Every PC of the agency answers on the LAN: its agency's PCs asking for each other
    // (services/sync/peers.js), and — the PC holding the main PC's role only —
    // Employee PCs asking "where is Adal Keep?". A busy UDP port never stops the server.
    startDiscoveryResponder({
      port: Number(process.env.DISCOVERY_PORT) || undefined,
      name: 'Adal Keep',
      answerServer: () => !notMainPC() && isMainRole() !== false,
      // A Companion standing in for the main PC: the office reaches it on its Companion's port (4000).
      getInfo: () => ({ port: Number(process.env.ADAL_ADVERTISE_PORT) || Number(PORT) }),
    })
    // Every PC says who it is (its permanent id) every 5 s; the others find it by that, never by an old IP.
    // Sign-in codes from the one Adal number: every PC with a robot at a code page (codeRouter.js; off: ADAL_CODE_CENTRAL=0).
    import('./src/services/codeRouter.js').then(C => C.startCodeCentral(app.locals.db)).catch(e => console.warn('[codes]', e.message))
    // The main PC moved to another address: found again within seconds (services/findMain.js; off: ADAL_FIND_MAIN_FAST=0).
    import('./src/services/findMain.js').then(F => F.startMainWatch()).catch(e => console.warn('[main-pc]', e.message))
    import('./src/services/pcPresence.js').then(P => P.startOnThisPC({ port: () => Number(process.env.ADAL_ADVERTISE_PORT) || Number(PORT), role: () => (!notMainPC() && isMainRole() !== false ? 'main' : 'pc') })).catch(e => console.warn('[presence]', e.message))
    if (notMainPC() || isMainRole() === false) {
      // A Companion with its own copy: everything a person does happens here, at once;
      // the main PC's jobs (robots, backups, the online copy, phones, reminders) stay there.
      console.log(`🔁 A Companion of the main PC at ${mainURL() || '(not known yet)'} — its own copy; backups and the online copy are the main PC's`)
      // Every office PC has its own Adal Robots (the owner, 2026-12-01: "update every companion to create new browser
      // window" — all PCs equal): its own robot browser, one window, the five standing site tabs, its own runs
      // (robots/adal-robots.mjs on a Companion: robotsEverywhere decides which runs it takes). Off: ADAL_ROBOTS_EVERY_PC=0.
      if (!ROBOTS_HERE && process.env.ADAL_ROBOTS_EVERY_PC !== '0') import('./src/services/robotsLink.js').then(r => { r.keepRobotsRunning(); r.restartOnNewCode() }).catch(e => console.warn('[robots]', e.message))
      // Its robots are told whether they take the queue (2026-12-01, DESKTOP-RPFQ8LN: "Adal Keep has not said yet" for
      // ever — this copy returned before it ever wrote data/robots-here.json): main PC off → they take it as before.
      if (!ROBOTS_HERE && process.env.ADAL_ROBOTS_EVERY_PC !== '0') Promise.all([import('./src/services/robotsEverywhere.js'), import('./src/services/sync/index.js')]).then(([E, S]) => E.startRobotsHere({ main: () => !notMainPC(), full: () => S.companionFullOn(), node: () => S.syncNode() })).catch(e => console.warn('[robots-here]', e.message))
      return
    }
    startMedicalWatcher(app.locals.db) // the medical's battery: warnings as it runs out
    if (ROBOTS_HERE) import('./src/services/sessionKeeper.js').then(k => k.startSessionKeeper(app.locals.db)).catch(e => console.warn('[sessions]', e.message)) // signed in once, kept all day
    // Memory is checked every 5 min: short of memory and no robot working → the idle Adal Browser is quit (never under a person's window).
    if (ROBOTS_HERE) Promise.all([import('./src/services/memoryGuard.js'), import('./src/services/browser.js'), import('./src/services/worker.js')]).then(([g, b, w]) => g.startMemoryGuard({
      working: () => w.queueSnapshot().running.length,
      // Never a browser holding a site signed in: the day's sign-ins stay (2026-11-24).
      quit: async () => { if ((await import('./src/services/sessionKeeper.js')).holdsSignIns()) return; const br = await b.openBrowserIfAny().catch(() => null); if (!br) return; const pages = await br.pages().catch(() => []); if (pages.some(p => p.__adalBorrowed || p.__adalPerson)) return; await b.quitBrowser() },
    })).catch(e => console.warn('[memory]', e.message))
    import('./src/services/plans.js').then(p => p.startLicenseWatch(app.locals.db)).catch(e => console.warn('[plans]', e.message)) // Adal's signed licence: plan, dates, features
    import('./src/services/agencyConfig.js').then(async C => { const cl = await import('./src/services/chatCloud.js'); C.startAgencyConfigWatch(app.locals.db, (m, p, o) => m === 'POST' ? cl.cloudCall(app.locals.db, m, p, o) : cl.cloudCall(app.locals.db, m, p, undefined, o), () => cl.cloudAgencyId(app.locals.db)) }).catch(e => console.warn('[config]', e.message)) // the agency's config record from Adal (flag)
    startAppointmentWatcher(app.locals.db) // Tasheer / Wafid appointments: a reminder the day before
    startCloudSync(app.locals.db)      // the online copy phones use when this PC is off
    import('./src/services/userLogin.js').then(m => m.startUserLogin(app.locals.db)).catch(() => {})
    Promise.all([import('./src/services/openClock.js'), import('./src/routes/openClock.js')]).then(([C, R]) => { let list = []; const look = () => R.pcs().then(p => { list = p }); look(); setInterval(look, 60000).unref?.(); C.startClock(app.locals.db, () => list) }).catch(() => {})   // Adal's open-until date   // the sign-ins online, this PC's addresses
    startLiveChannel(app.locals.db)    // phones ↔ this PC, instant (Supabase Realtime)
    startWorker(db)               // runs queued jobs, each in its own tab
    if (ROBOTS_HERE) import("./src/services/transition.js").then(m => m.resumeTransitions(db)).catch(() => {})            // a move cut off by a restart goes on
    if (ROBOTS_HERE) startScanner(db)              // discovers new work every 2 min
    if (ROBOTS_HERE) startWafidChecker(db)         // Medical · Applied → Fit / Rejected from wafid.com
    if (process.env.ADAL_NEEDS_ACTION === '1') import('./src/services/needsAction.js').then(n => n.startNeedsAction(db, { isFollower: notMainPC })).catch(e => console.warn('[needs-action]', e.message))   // "Needs action today": one notification a day (off: the dashboard shows no counts)
    import('./src/services/portalHealth.js').then(p => p.startPortalHealth()).catch(() => {})
    setTimeout(() => import('./src/services/placement.js').then(p => p.sweepRecent(db)).catch(() => {}), 4 * 60 * 1000).unref?.()   // pictures put in the wrong box (last 7 days) set right
    import('./src/services/pcHealth.js').then(p => p.startPCHealth(db)).catch(() => {})   // disk space, database check, freezes (Admin sees it)   // is each portal answering? (Admin sees it)
    import('./src/services/officeHealth.js').then(o => o.startOfficeDay(db)).catch(e => console.warn('[office-day]', e.message))   // 17:30: one push with the day's summary
    import('./src/services/agentPage.js').then(a => a.startAgentPage(db, { isFollower: notMainPC })).catch(e => console.warn('[agent page]', e.message))   // the agents' answers: a task each
    import('./src/services/branchShare.js').then(b => b.startBranchShare(db, { isFollower: notMainPC })).catch(e => console.warn('[branch]', e.message))   // profiles a linked branch shared: taken in (one PC of the agency)
    startBackupSchedule(db)       // locked copy to Telegram: within minutes of switching on, then every 2 h
    if (ROBOTS_HERE) startContractChecker(db)      // chosen by a Saudi employer? contract + PDFs from Musaned
    import('./src/services/profileDays.js').then(d => d.startProfileDays(db)).catch(e => console.warn('[days]', e.message)) // each profile's status, per day
    console.log(ROBOTS_HERE ? '🤖 Automation: worker + scanner running' : '🤖 Robots: in Adal Robots (none in this app; ADAL_ROBOTS_IN_APP=1 runs them here)')
    if (!ROBOTS_HERE) import('./src/services/robotsLink.js').then(r => { r.keepRobotsRunning(); r.restartOnNewCode() }).catch(e => console.warn('[robots]', e.message))   // Adal Robots, its own program (Windows: started here, no window)
    // A Companion's robots take runs while the main PC is off (services/robotsEverywhere.js; off: ADAL_ROBOTS_EVERYWHERE=0).
    if (notMainPC()) Promise.all([import('./src/services/robotsEverywhere.js'), import('./src/services/sync/index.js')]).then(([E, S]) => E.startRobotsHere({ main: () => !notMainPC(), full: () => S.companionFullOn(), node: () => S.syncNode() })).catch(e => console.warn('[robots-here]', e.message))

  })
  listening.on('error', portTaken)
})

// The old Brave agent (its own Brave, its own profile, the same control port
// 9222 as Adal Keep's Brave): only when asked for. It fought services/browser.js
// for the port, so runs landed in a Brave that closed on every restart.
const AUTO_START_BRAVE = process.env.AUTO_START_BRAVE === 'true' && !notMainPC()
if (AUTO_START_BRAVE) {
  setTimeout(async () => {
    try {
      const { startAgent } = await import('./src/services/braveAgent.js')
      const r = await startAgent({ openPextran: false })
      console.log('[Brave]', r.ok ? r.message : r.error)
    } catch (e) {
      console.warn('[Brave] auto-start skipped:', e.message)
    }
  }, 2500)
}