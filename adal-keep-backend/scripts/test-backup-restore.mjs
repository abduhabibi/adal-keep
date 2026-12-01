#!/usr/bin/env node
/**
 * The Telegram backup end to end, one command, PASS or FAIL (2026-12-01):
 *
 *   node adal-keep-backend/scripts/test-backup-restore.mjs [girls=6]
 *
 * A test agency only, on this PC, no internet: two throwaway Adal Keep servers made from this checkout (the old PC
 * and a brand-new one, nothing shared) and a stand-in for Telegram.
 *   1. the old PC: girls, their Photo / Full Body Photo / a PDF, two site passwords in the account vault;
 *   2. its own Telegram channel, proven by a test message; its backup there (database, every document and photo, the
 *      index with the vault key) — every piece in that channel, none in Adal's shared chat; Admin's backups list has it;
 *   3. the new PC: started once empty (its own vault key), then the restore as Adal Keep Admin sends it (the backup
 *      picked from the list, with the agency's key), then started again (the restored database goes in);
 *   4. checked: the same girls, every file byte for byte, the passwords open, still locked on disk, the backup key kept.
 * ADAL_KEEP_TEST_DIR=1 keeps the folders (their server.log) for a look.
 */
import { spawn, execFile } from 'child_process'
import { promisify } from 'util'
import fs from 'fs'
import os from 'os'
import path from 'path'
import http from 'http'
import net from 'net'
import crypto from 'crypto'
import { fileURLToPath } from 'url'

const run = promisify(execFile)
const BACK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const N = Number(process.argv[2]) || 6
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-bkrs-'))
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)) }) })
const fails = []
const check = (ok, what) => { console.log(`${ok ? '  ✓' : '  ✗'} ${what}`); if (!ok) fails.push(what) }

// Telegram, in a folder.
const tgDir = path.join(T, 'telegram'); fs.mkdirSync(tgDir)
let tgN = 0
const OWN = '-1005550001', SHARED = '-1001'
const pieceChats = [], tests = []   // the chat each piece went to; the test messages
const tg = http.createServer(async (q, r) => {
  const chunks = []; for await (const c of q) chunks.push(c); const body = Buffer.concat(chunks)
  const u = new URL(q.url, 'http://x'); const ok = (result) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ ok: true, result })) }
  const f = u.pathname.match(/^\/file\/bot[^/]+\/(.+)$/)
  if (f) { const p = path.join(tgDir, path.basename(f[1])); if (!fs.existsSync(p)) { r.statusCode = 404; return r.end() } return r.end(fs.readFileSync(p)) }
  const m = u.pathname.match(/^\/bot[^/]+\/(\w+)$/); if (!m) { r.statusCode = 404; return r.end() }
  if (m[1] === 'sendDocument') {
    const fd = await new Request('http://x', { method: 'POST', headers: q.headers, body }).formData()
    pieceChats.push(String(fd.get('chat_id')))
    const id = `f${++tgN}_${crypto.randomBytes(4).toString('hex')}`
    fs.writeFileSync(path.join(tgDir, id), Buffer.from(await fd.get('document').arrayBuffer()))
    return ok({ message_id: tgN, document: { file_id: id } })
  }
  let j = {}; try { j = JSON.parse(body.toString() || '{}') } catch {}
  if (m[1] === 'getFile') return ok({ file_id: j.file_id, file_path: 'documents/' + j.file_id })
  if (m[1] === 'getChat') return ['@test_agency_backups', OWN].includes(String(j.chat_id)) ? ok({ id: Number(OWN), title: 'Test agency backups', type: 'channel' })
    : String(j.chat_id) === SHARED ? ok({ id: Number(SHARED), title: 'Adal storage', type: 'channel' }) : (r.setHeader('content-type', 'application/json'), r.end(JSON.stringify({ ok: false, description: 'Bad Request: chat not found' })))
  if (m[1] === 'getMe') return ok({ id: 77, username: 'adal_test_bot' })
  if (m[1] === 'getChatMember') return ok({ status: 'administrator' })
  if (m[1] === 'sendMessage') { tests.push(String(j.chat_id)); return ok({ message_id: ++tgN }) }
  return ok(true)
})
const tgPort = await freePort(); await new Promise(ok => tg.listen(tgPort, '127.0.0.1', ok))

// One PC: its own copy of the backend (this checkout's code and packages), its own data, keys and home.
async function makePC(name) {
  const R = path.join(T, name), B = path.join(R, 'adal-keep-backend')
  fs.mkdirSync(B, { recursive: true })
  // (everything but the packages, this checkout's own data and the tests; the language files are linked, not copied)
  for (const f of fs.readdirSync(BACK)) {
    if (['node_modules', 'tests', 'data', 'uploads', 'logs'].includes(f) || /\.sqlite/.test(f)) continue
    if (f.endsWith('.traineddata')) fs.symlinkSync(path.join(BACK, f), path.join(B, f))
    else fs.cpSync(path.join(BACK, f), path.join(B, f), { recursive: true })
  }
  fs.symlinkSync(fs.realpathSync(path.join(BACK, 'node_modules')), path.join(B, 'node_modules'))
  const port = await freePort()
  const env = {
    PATH: process.env.PATH, HOME: path.join(R, 'home'), LANG: 'C.UTF-8', TZ: 'Africa/Addis_Ababa', PORT: String(port),
    SQLITE_PATH: path.join(B, 'data.sqlite'), ADAL_KEYS_OUTSIDE: path.join(R, 'home', 'keys'), ADAL_ISOLATED: '1', ADAL_WHATSAPP: '0',
    ADAL_LISTEN_HOST: '127.0.0.1', ADAL_LICENSE_KEY: 'test-licence-key', JWT_SECRET: 'test',
    TELEGRAM_BOT_TOKEN: '1000:test-bot', TELEGRAM_STORAGE_CHAT: SHARED, ADAL_TELEGRAM_API: `http://127.0.0.1:${tgPort}`,
    SUPABASE_URL: '', SUPABASE_ANON_KEY: '',
  }
  fs.mkdirSync(env.HOME, { recursive: true })
  return { name, R, B, env, base: `http://127.0.0.1:${port}` }
}
async function serve(pc, fn) {
  const log = fs.openSync(path.join(pc.R, 'server.log'), 'a')
  const srv = spawn(process.execPath, ['server.js'], { cwd: pc.B, env: pc.env, stdio: ['ignore', log, log] })
  try {
    let up = false
    for (let i = 0; i < 240 && !up; i++) { try { up = (await fetch(pc.base + '/api/health')).ok } catch {} if (!up) await sleep(500) }
    if (!up) throw new Error(`${pc.name}'s server did not start (see its server.log; ADAL_KEEP_TEST_DIR=1 keeps it)`)
    return await fn()
  } finally { srv.kill('SIGTERM'); await sleep(1200); srv.kill('SIGKILL') }
}
const api = (pc) => async (p, o = {}) => {
  const json = o.body && !(o.body instanceof FormData)
  const r = await fetch(pc.base + '/api' + p, { ...o, headers: json ? { 'content-type': 'application/json' } : {}, body: json ? JSON.stringify(o.body) : o.body })
  const t = await r.text(); try { return { s: r.status, d: JSON.parse(t) } } catch { return { s: r.status, d: t } }
}
/** A piece of code run in that PC's own Node (its own module state, env and folder); its last line is JSON. */
// (Not execFileSync: Telegram's stand-in answers from this very process, so it must keep running meanwhile.)
async function inPC(pc, code) {
  const { stdout } = await run(process.execPath, ['--input-type=module', '-e', code], { cwd: pc.B, env: pc.env, encoding: 'utf8', timeout: 5 * 60_000, maxBuffer: 64 << 20 })
  return JSON.parse(stdout.trim().split('\n').pop())
}
const listOf = (d) => Array.isArray(d) ? d : d?.profiles || d?.fields || d?.data || []

const t0 = Date.now()
try {
  const A = await makePC('old-pc'), B = await makePC('new-pc')
  const want = { girls: [], files: [], passwords: { musaned: 'Musaned-Secret-1!', lmis: 'Lmis-Secret-2!' } }
  console.log(`1. the old PC: ${N} girls with photos and a PDF, two site passwords`)
  await serve(A, async () => {
    const j = api(A)
    const jpg = fs.readFileSync(path.join(BACK, 'tests', 'fixtures', 'sample-passport.jpg'))
    for (let n = 1; n <= N; n++) {
      const g = await j('/profiles', { method: 'POST', body: { full_name: `TEST GIRL ${n}`, first_name: 'TEST', last_name: `GIRL${n}`, passport_number: `EP${1000000 + n}`, phone_number: `09110000${String(n).padStart(2, '0')}`, religion: 'Muslim', marital_status: 'single', children_count: 0, date_of_birth: '2000-01-01', nationality: 'Ethiopian', gender: 'Female' } })
      if (!g.d?.id) throw new Error('a girl was not made: ' + JSON.stringify(g.d).slice(0, 200))
      want.girls.push(g.d.id)
      const list = listOf((await j(`/profiles/${g.d.id}/fields`)).d)
      for (const [name, base, type, ext] of [['Photo', jpg, 'image/jpeg', 'jpg'], ['Full Body Photo', jpg, 'image/jpeg', 'jpg'], ['Medical Report', Buffer.from('%PDF-1.4\n%%EOF\n'), 'application/pdf', 'pdf']]) {
        const f = list.find(x => x.name === name); if (!f) continue
        const body = Buffer.concat([base, crypto.randomBytes(2000 + n)])
        const fd = new FormData(); fd.append('file', new Blob([body], { type }), `${name.replace(/ /g, '_')}_${n}.${ext}`)
        const u = await j(`/profiles/${g.d.id}/fields/${f.id}/upload`, { method: 'POST', body: fd })
        if (u.s >= 300) throw new Error(`${name}: ${u.s} ${JSON.stringify(u.d).slice(0, 200)}`)
        want.files.push(crypto.createHash('sha256').update(body).digest('hex'))
      }
    }
    for (const [site, a] of [['musaned', { name: 'Test Musaned', username: 'test.musaned', password: want.passwords.musaned }], ['lmis', { name: 'Test LMIS', username: 'test.lmis', password: want.passwords.lmis, phone: '0911223344' }]]) {
      const r = await j(`/${site}/accounts`, { method: 'POST', body: a }); if (r.s >= 300) throw new Error(`${site} account: ${JSON.stringify(r.d).slice(0, 200)}`)
    }
  })
  check(want.files.length >= N * 2, `${want.files.length} files made (Photo and Full Body Photo for every girl)`)

  console.log("2. its own channel (proven by a test message), then its backup there")
  const bk = await inPC(A, `
    const knex = (await import('knex')).default
    const db = knex({ client: 'sqlite3', connection: { filename: process.env.SQLITE_PATH }, useNullAsDefault: true })
    const T = await import('./src/services/telegramBackup.js'); const { getSecret } = await import('./src/services/secretStore.js')
    T.ensureBackupKey()
    const ch = await T.setChannel('https://t.me/test_agency_backups', { agency: 'Test agency' })
    const r = await T.runBackup(db, { force: true })
    const st = JSON.parse((await import('fs')).readFileSync('data/backup-state.json', 'utf8'))
    const c = T.getConfig()
    await db.destroy()
    console.log(JSON.stringify({ ok: r.ok, index: st.index_file_id, key: getSecret('backup_password'), sent: Object.keys(st.sent || {}).length, channel: ch, history: c.history, line_chat: c.chat_id, own: c.own_channel }))
    process.exit(0)`)
  check(bk.channel?.ok && bk.channel.id === OWN && tests.includes(OWN), `its own channel set after a test message there ("${bk.channel?.title}")`)
  check(bk.ok && !!bk.index, `the backup ran (${bk.sent} documents, ${pieceChats.length} pieces to Telegram)`)
  check(pieceChats.length > 0 && pieceChats.every(c => c === OWN), `every piece went to the agency's own channel, none to Adal's shared chat (${pieceChats.filter(c => c === SHARED).length} there)`)
  check(bk.sent >= want.files.length, `every document and photo is in it (${bk.sent} of ${want.files.length})`)
  const entry = (bk.history || []).at(-1)
  check(!!entry && entry.file_id === bk.index && entry.bytes > 0 && entry.profiles === N && entry.documents >= want.files.length && !!entry.pc,
    `Admin's backups list has it: ${entry ? `${Math.round(entry.bytes / 1024)} KB, ${entry.profiles} girls, ${entry.documents} documents, PC ${entry.pc}, ${entry.channel}` : 'nothing'}`)
  check(!JSON.stringify(bk.history || []).includes(bk.key), 'the list never carries the backup key')

  console.log('3. the brand-new PC: empty, then the restore, then started again')
  await serve(B, async () => check(listOf((await api(B)('/profiles?limit=10000')).d).length === 0, 'the new PC starts empty'))
  // As Adal Keep Admin does it: the backup picked from the agency's list, sent to the new PC with the agency's key
  // (POST /_adal/backup/restore {file_id, key} → newestBackup → restoreFrom), read with Adal's bot from the own channel.
  const rs = await inPC(B, `
    const T = await import('./src/services/telegramBackup.js')
    const b = await T.newestBackup(null, { file_id: ${JSON.stringify(entry?.file_id || bk.index)}, key: ${JSON.stringify(bk.key)} })
    const r = await T.restoreFrom(b.index, { password: b.key })
    console.log(JSON.stringify({ ok: r.ok, files: r.files, database: r.database, key_carried: r.key_carried }))
    process.exit(0)`)
  check(rs.ok && rs.database, `the restore fetched the backup (${rs.files} files, database staged)`)
  check(rs.key_carried, 'the account-vault key and the backup key came with it')

  console.log('4. checked on the new PC')
  await serve(B, async () => {
    const j = api(B)
    const girls = listOf((await j('/profiles?limit=10000')).d)
    check(girls.length === N, `the same girls (${girls.length} of ${N})`)
    let same = 0
    for (const id of want.girls) {
      for (const f of listOf((await j(`/profiles/${id}/fields`)).d)) for (const file of f.files || []) {
        const r = await fetch(`${B.base}/api/files/${file.id}/download`); const b = Buffer.from(await r.arrayBuffer())
        if (r.status === 200 && want.files.includes(crypto.createHash('sha256').update(b).digest('hex'))) same++
      }
    }
    check(same === want.files.length, `every file byte for byte (${same} of ${want.files.length})`)
  })
  const v = await inPC(B, `
    const V = await import('./src/services/accountVault.js'); const { getSecret } = await import('./src/services/secretStore.js')
    const sqlite3 = (await import('sqlite3')).default
    const d = new sqlite3.Database(process.env.SQLITE_PATH)
    const raw = (t) => new Promise(ok => d.all('select password from ' + t, (e, r) => ok(e ? [] : r.map(x => x.password))))
    const m = await raw('musaned_accounts'), l = await raw('lmis_accounts')
    d.close()
    console.log(JSON.stringify({ musaned: m.map(p => V.open(p)), lmis: l.map(p => V.open(p)), sealed: [...m, ...l].every(p => !/Secret/.test(String(p))), key: getSecret('backup_password') }))
    process.exit(0)`)
  check(v.musaned.includes(want.passwords.musaned) && v.lmis.includes(want.passwords.lmis), 'the site passwords open on the new PC')
  check(v.sealed, 'the passwords are still locked on disk')
  check(v.key === bk.key, "the agency's backup key is kept (the next backup goes on with it)")
} catch (e) {
  fails.push(e.message.split('\n')[0]); console.log(`  ✗ ${e.message.split('\n')[0]}`)
} finally {
  tg.close()
  if (process.env.ADAL_KEEP_TEST_DIR) console.log(`(kept: ${T})`); else fs.rmSync(T, { recursive: true, force: true })
}
console.log(`\n${fails.length ? 'FAIL' : 'PASS'} — Telegram backup and restore onto a new PC (${Math.round((Date.now() - t0) / 1000)} s)${fails.length ? ': ' + fails.join('; ') : ''}`)
process.exit(fails.length ? 1 : 0)
