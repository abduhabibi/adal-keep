/**
 * Settings → Backup to Telegram (main PC only).
 */
import { backupLine } from '../lib/backupLine'
import { BackupStatusLine, statusLineOn, showSetup } from '../lib/backupStatus'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import Card from './shared/Card'
import Button from './shared/Button'
import { Bar } from '../lib/progress'
import { phoneCloud } from '../lib/phoneMode'
import { w, Say, Info } from '../lib/shortWords'

const field = 'w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2 text-sm'
const err = (e) => e?.response?.data?.error || e.message

function BackupCardHere() {
  const [c, setC] = useState(null)
  const [token, setToken] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [chats, setChats] = useState(null)
  const [busy, setBusy] = useState('')
  const [restoreOpen, setRestoreOpen] = useState(false)

  const load = () => api.get('/backup').then(r => setC(r.data)).catch(() => setC(false))
  useEffect(() => { load() }, [])
  useEffect(() => {
    if (!c?.progress?.running) return
    const t = setInterval(load, 3000)
    return () => clearInterval(t)
  }, [c?.progress?.running])

  if (c === false || c === null) return null // not the main PC itself

  const save = async (body, ok = 'Saved') => {
    try { setC({ ...c, ...(await api.post('/backup/settings', body)).data }); toast.success(ok); return true } catch (e) { toast.error(err(e)); return false }
  }
  const step = async (name, fn) => { setBusy(name); try { await fn() } catch (e) { toast.error(err(e), { duration: 8000 }) } setBusy('') }
  // Another office PC makes the backups: its status line and "Back up now" (sent there) — nothing to set up here.
  if (statusLineOn(c) && !c.status.here) return (
    <Card>
      <h2 className="font-display text-lg font-bold mb-2" translate="no">Backup to Telegram</h2>
      <BackupStatusLine c={c} />
      {c.progress?.running && <p className="mt-2 text-sm">⏳ Backing up{c.progress.percent != null ? ` ${c.progress.percent}%` : ''} — {c.progress.step}</p>}
      <div className="mt-3"><Button size="sm" disabled={busy === 'run' || c.progress?.running} onClick={() => step('run', async () => {
        const { data } = await api.post('/backup/run')
        toast(data?.message || 'Backing up now', { icon: data?.queued ? '☁️' : '⏳', duration: 7000 }); load()
      })}>Back up now</Button></div>
    </Card>
  )
  const p = c.progress || {}
  const ready = c.has_token && c.has_password && c.chat_id

  const pwStep = (
        <div>
          <p className="font-semibold">{c.shared ? '' : '3. '}{w('Backup password', 'Choose the backup password')} {c.has_password && <span className="text-teal-600">✓</span>}</p>
          {c.shared
            ? <Say className="text-slate-500 mb-1" info>Adal keeps a copy of the key, so Adal can always restore your data for you.</Say>
            : <p className="text-slate-500 mb-1"><b className="text-red-600">{w('Write it on paper, keep it outside the office.', 'Write it on paper and keep it outside the office.')}</b>{w(null, ' Without it nobody — not even Adal — can open the backup.')}</p>}
          <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-2">
            <input className={field} type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder={c.has_password ? w('Saved', 'Saved — type a new one to change it') : w('8+ characters', 'At least 8 characters')} autoComplete="new-password" />
            <input className={field} type="password" value={pw2} onChange={e => setPw2(e.target.value)} placeholder="Type it again" autoComplete="new-password" />
            <Button size="sm" disabled={pw.length < 8 || pw !== pw2} onClick={async () => { if (await save({ password: pw }, 'Backup password saved')) { setPw(''); setPw2('') } }}>Save</Button>
          </div>
          {c.has_password && <Say className="text-xs text-amber-700 mt-1" info>Changing it starts a fresh full backup (older pieces stay locked with the old password).</Say>}
        </div>
  )

  return (
    <Card>
      <h2 className="font-display text-lg font-bold mb-3 flex items-center gap-2" translate="no">Backup to Telegram</h2>
      {!statusLineOn(c) && (() => { const l = backupLine(c); return l && <p data-backup-line="" className={`mb-3 text-sm font-semibold ${l.ok === false ? 'text-red-600' : l.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`} translate="no">{l.text}</p> })()}

      {c.shared && (
        <p className="mb-4 rounded-lg bg-teal-50 dark:bg-teal-900/20 text-teal-800 dark:text-teal-300 px-3 py-2 text-sm" translate="no">
          {c.shared_ready ? '✓' : '⏳'} {w(<>Backed up daily to Adal<Info>The backup is locked; only this agency and Adal can open it, so if anything is ever lost, Adal can bring it back for you.</Info></>, <>Backed up every day to Adal's private storage — nothing to set up. The backup is locked; only this agency and Adal can open it, so if anything is ever lost, <b>Adal can bring it back for you</b>.</>)}
        </p>
      )}
      <BackupStatusLine c={c} className="mb-3" />
      <ol className="space-y-4 text-sm" translate="no">
        {!c.shared && showSetup(c) && <>
        <li>
          <p className="font-semibold">1. Make a bot {c.has_token && <span className="text-teal-600">✓</span>}</p>
          <Say className="text-slate-500 mb-1" info>In Telegram open <b>@BotFather</b> → send <code>/newbot</code> → give it a name → copy the token it gives you and paste it here.</Say>
          <div className="flex gap-2">
            <input className={field} type="password" value={token} onChange={e => setToken(e.target.value)} placeholder={c.has_token ? w('Saved', 'Saved — paste a new one to change it') : w('Bot token', '123456789:AA…')} autoComplete="off" />
            <Button size="sm" disabled={!token.trim()} onClick={async () => { if (await save({ bot_token: token })) setToken('') }}>Save</Button>
          </div>
        </li>
        <li>
          <p className="font-semibold">2. Make a private channel {c.chat_id && <span className="text-teal-600">✓</span>}</p>
          <Say className="text-slate-500 mb-1" info>New Channel → Private → name it e.g. “Adal Keep Backup”. Channel info → Administrators → add your bot. Then post any message in the channel and press:</Say>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" disabled={!c.has_token || busy === 'find'} onClick={() => step('find', async () => {
              const r = (await api.post('/backup/find-chats')).data
              setChats(r)
              if (!r.length) toast(w('No channel yet: add the bot, post a message, press again.', 'No channel seen yet: add the bot as admin, post a message, then press again.'), { icon: 'ℹ️', duration: 8000 })
            })}>{busy === 'find' ? 'Looking…' : 'Find my channel'}</Button>
            {c.chat_id && <span className="text-xs text-slate-500">Channel id {c.chat_id}</span>}
          </div>
          {chats?.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {chats.map(ch => (
                <button key={ch.id} type="button" onClick={async () => { await save({ chat_id: String(ch.id) }, `Backups go to “${ch.title}”`); setChats(null) }}
                  className="rounded-lg border border-teal-400 px-3 py-1.5 text-sm hover:bg-teal-50 dark:hover:bg-teal-900/20">Use “{ch.title}”</button>
              ))}
            </div>
          )}
        </li>
        </>}
        <li>
          {c.shared
            ? <details><summary className="cursor-pointer font-semibold">{w('Own backup password', 'Use your own backup password (not needed)')}</summary><div className="mt-2">{pwStep}</div></details>
            : pwStep}
        </li>
        <li>
          <p className="font-semibold">{c.shared ? 1 : 4}. When</p>
          <Say className="text-slate-600 dark:text-slate-300" info>Any time no robot is working or waiting: a run that starts pauses the backup, and it carries on when the run is done. It never takes the internet from a run.</Say>
          <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={c.enabled} onChange={e => save({ enabled: e.target.checked }, e.target.checked ? 'Backup on' : 'Backup off')} /> Backup on</label>
        </li>
      </ol>

      <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-800 p-3 text-sm" translate="no">
        {p.running
          ? <div className="space-y-1">
              <p>⏳ Backing up{p.percent != null ? <b> {p.percent}%</b> : null} — {p.step}{p.files_todo ? ` · ${p.files_done}/${p.files_todo} new documents` : ''} · {Math.round((p.bytes_sent || 0) / 1048576)}{p.bytes_total ? ` of ${Math.max(1, Math.round(p.bytes_total / 1048576))}` : ''} MB sent</p>
              {p.percent != null && <Bar percent={p.percent} />}
            </div>
          : <p>
              Documents in the backup: <b>{c.files_sent}</b> of {c.files_total}.
              {c.last_ok ? ` Last backup: ${new Date(c.last_ok).toLocaleString()}.` : ' No backup yet.'}
              {c.last_full_ok && c.last_full_ok !== c.last_ok ? ` Last whole backup (with the database): ${new Date(c.last_full_ok).toLocaleString()}.` : ''}
              {c.companion_backup?.at && <span className="block">💻 {w(<>{c.companion_backup.by || 'The other PC'} backed up: </>, <>While this PC was off, {c.companion_backup.by || 'another office PC'} backed up from its copy: </>)}{new Date(c.companion_backup.at).toLocaleString()}.</span>}
              {c.last_error && <span className="text-red-600"> Last try failed: {c.last_error}</span>}
              {c.verify && (c.verify.ok
                ? <span className="block text-emerald-700 dark:text-emerald-400">{w('✓ Checked', '✓ Checked: read back from Telegram and opened')} — {c.verify.profiles} profiles ({new Date(c.verify.at).toLocaleString()}).</span>
                : <span className="block text-red-600">⚠ The last backup did not read back: {c.verify.why}. Press “Back up now”.</span>)}
            </p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={!ready || busy === 'test'} onClick={() => step('test', async () => {
            const r = (await api.post('/backup/test')).data; toast.success(w(`Connected to “${r.title}”`, `Connected to “${r.title}” — a test message was sent.`))
          })}>Send a test message</Button>
          <Button size="sm" disabled={!ready || p.running} onClick={() => step('run', async () => {
            const { data } = await api.post('/backup/run')
            if (data?.waiting || (data?.queued && data?.message)) toast(data.message, { icon: '☁️', duration: 8000 })
            else toast(w('Backing up now', 'Backing up now — the first time sends every document and can take a while.'), { icon: '⏳', duration: 7000 })
            load()
          })}>Back up now</Button>
        </div>
      </div>

      <div className="mt-3 border-t border-slate-200 dark:border-slate-700 pt-3" translate="no">
        <button type="button" onClick={() => setRestoreOpen(o => !o)} className="text-sm font-semibold text-teal-700 dark:text-teal-300 hover:underline">
          {restoreOpen ? '▾' : '▸'} {w('Restore', 'Restore from the backup (new or repaired PC)')}
        </button>
        {restoreOpen && <Restore shared={c.shared} />}
        {restoreOpen && <RestoreFromCompanion />}
      </div>
      <Replicas />
    </Card>
  )
}

function Restore({ shared }) {
  const [file, setFile] = useState(null)
  const [token, setToken] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  return (
    <div className="mt-3 space-y-2 text-sm">
      <Say className="text-slate-500" info>
        {shared
          ? <>Type the backup password: the newest backup of this agency is found by itself.</>
          : <>In the Telegram channel, download the <b>newest</b> “adal-backup-index.enc”. Choose it here with the bot token and the backup password.</>}
        {' '}The database on this PC is kept as a copy; documents already here are not touched. Adal Keep restarts at the end.
      </Say>
      {shared
        ? <details className="text-xs text-slate-500"><summary className="cursor-pointer">{w('Older backup file', 'An older backup file instead')}</summary><input type="file" accept=".enc" className="mt-1" onChange={e => setFile(e.target.files?.[0] || null)} /></details>
        : <>
            <input type="file" accept=".enc" onChange={e => setFile(e.target.files?.[0] || null)} />
            <input className={field} type="password" value={token} onChange={e => setToken(e.target.value)} placeholder={w('Bot token (optional)', 'Bot token (empty = the one saved on this PC)')} autoComplete="off" />
          </>}
      <input className={field} type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="Backup password" autoComplete="off" />
      <Button size="sm" disabled={(!file && !shared) || !pw || busy} onClick={async () => {
        setBusy(true)
        try {
          const fd = new FormData(); if (file) fd.append('index', file); fd.append('bot_token', token); fd.append('password', pw)
          const r = (await api.post('/backup/restore', fd, { timeout: 0 })).data
          setDone(r)
        } catch (e) { toast.error(err(e), { duration: 9000 }) }
        setBusy(false)
      }}>{busy ? w('Restoring…', 'Restoring… (this takes a while)') : 'Restore'}</Button>
      {done && <p className="text-teal-700 dark:text-teal-300">✅ Restored {done.files} documents{done.database ? ' and the database (made ' + new Date(done.made).toLocaleString() + ')' : ''}. {w('Restarting — open again in a minute.', 'Adal Keep restarts now — open it again in a minute.')}</p>}
    </div>
  )
}

/** The Companion PCs that hold a locked copy of everything (they take it by themselves). */
function Replicas() {
  const [list, setList] = useState(null)
  useEffect(() => { api.get('/replica/list').then(r => setList(r.data)).catch(() => setList([])) }, [])
  if (!list?.length) return null
  return (
    <div className="mt-3 border-t border-slate-200 dark:border-slate-700 pt-3 text-sm" translate="no">
      <p className="font-semibold">💻 {w('PCs with a copy', 'Office PCs holding a copy')}</p>
      <Say className="text-xs text-slate-500" info>Each keeps a locked copy of the database and the documents. When this PC is off, one of them backs up from its copy; a new PC can be restored from it.</Say>
      <ul className="mt-1 space-y-0.5">
        {list.map(r => (
          <li key={r.id}><b>{r.name}</b> · {r.ip}{r.port ? `:${r.port}` : ''} · copy of {r.made ? new Date(r.made).toLocaleString() : '—'}{r.docs != null ? ` · ${r.docs} documents` : ''}{r.backup_at ? ` · backed up ${new Date(r.backup_at).toLocaleString()}` : ''}</li>
        ))}
      </ul>
    </div>
  )
}

/** A new (or repaired) main PC takes everything back from a Companion's copy, over the office network. */
function RestoreFromCompanion() {
  const [list, setList] = useState([])
  const [address, setAddress] = useState('')
  const [number, setNumber] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  useEffect(() => { api.get('/replica/list').then(r => setList(r.data || [])).catch(() => {}) }, [])
  return (
    <div className="mt-4 space-y-2 text-sm">
      <p className="font-semibold">{w('From another PC', "From another office PC's copy (office network)")}</p>
      <Say className="text-slate-500" info>Every office PC keeps a locked copy. Type its address (shown in its log, port 47810) and the old office PC's number (5 digits).</Say>
      {list.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {list.filter(r => r.ip).map(r => (
            <button key={r.id} type="button" onClick={() => setAddress(`http://${r.ip}:${r.port || 47810}`)} className="rounded-md border border-slate-300 dark:border-slate-600 px-2 py-0.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-700">{r.name}</button>
          ))}
        </div>
      )}
      <input className={field} value={address} onChange={e => setAddress(e.target.value)} placeholder={w('Address', 'http://192.168.1.20:47810')} autoComplete="off" />
      <input className={field} value={number} onChange={e => setNumber(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder={w('PC number (5 digits)', "The old office PC's number (empty = this PC's)")} inputMode="numeric" autoComplete="off" />
      <input className={field} type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder={w('Backup password (optional)', 'Backup password (empty = the one on this PC)')} autoComplete="off" />
      <Button size="sm" disabled={!address || busy} onClick={async () => {
        setBusy(true)
        try { setDone((await api.post('/backup/restore-companion', { address, number, password: pw }, { timeout: 0 })).data) }
        catch (e) { toast.error(err(e), { duration: 9000 }) }
        setBusy(false)
      }}>{busy ? w('Restoring…', 'Restoring… (this takes a while)') : 'Restore from this PC'}</Button>
      {done && <p className="text-teal-700 dark:text-teal-300">✅ Restored {done.files} documents{done.database ? ' and the database (copy of ' + new Date(done.made).toLocaleString() + ')' : ''}. {w('Restarting — open again in a minute.', 'Adal Keep restarts now — open it again in a minute.')}</p>}
    </div>
  )
}

/** Set up on the main PC itself: a phone says so instead of asking for what only the PC has. */
export default function BackupCard() {
  if (phoneCloud()) return (
    <div className="panel p-4 text-sm text-slate-600 dark:text-slate-300">
      <p className="font-semibold">💾 Backups</p>
    </div>
  )
  return <BackupCardHere />
}
