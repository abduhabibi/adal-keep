/**
 * Settings → Integrations → Telegram: this agency's own backup channel.
 * Adal's storage channel is shared by every agency; as more agencies join it
 * fills up (and Telegram may close a channel that gets too much). Each agency
 * can have a private channel of its own: make it, add Adal's bot as its admin,
 * post the agency's name in it, pick it here — the next backup sends everything there.
 */
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api from '../services/api'
import { useAuth } from '../context/AuthContext'
import Card from './shared/Card'
import Button from './shared/Button'
import { phoneCloud } from '../lib/phoneMode'
import { w } from '../lib/shortWords'
import { BackupStatusLine, statusLineOn, showSetup } from '../lib/backupStatus'

const err = (e) => e?.response?.data?.error || e.message

function TelegramChannelCardHere() {
  const [c, setC] = useState(null)
  const [bot, setBot] = useState(null)
  const [chats, setChats] = useState(null)
  const [busy, setBusy] = useState('')
  const { company } = useAuth()
  const [agency, setAgency] = useState('')
  useEffect(() => { if (company) setAgency(a => a || company) }, [company])
  const load = () => api.get('/backup').then(r => setC(r.data)).catch(() => setC(false))
  useEffect(() => { load(); api.get('/backup/bot').then(r => setBot(r.data.username)).catch(() => {}) }, [])
  if (!c) return null // not the main PC
  if (statusLineOn(c) && !showSetup(c)) return (
    <Card>
      <h2 className="font-display text-lg font-bold mb-2" translate="no">{w('Telegram backup', "Telegram — this agency's backup")}</h2>
      <BackupStatusLine c={c} />
    </Card>
  )

  const find = async () => {
    setBusy('find')
    try {
      const r = (await api.post('/backup/find-chats', { agency })).data
      setChats(r)
      if (!r.length) toast(w(`No channel with “${agency.trim()}” posted yet`, `No channel has “${agency.trim()}” posted yet: add the bot as admin, post exactly that name in the channel, then press again.`), { icon: 'ℹ️', duration: 8000 })
    } catch (e) { toast.error(err(e)) }
    setBusy('')
  }
  const use = async (ch) => {
    if (!confirm(w(`Send backups to “${ch.title}”?`, `Send this agency's backups to “${ch.title}” from now on? Everything is sent there again (the first time takes a while).`))) return
    try {
      await api.post('/backup/settings', { chat_id: String(ch.id) })
      await api.post('/backup/test').catch(() => {})
      toast.success(`Backups go to “${ch.title}”`)
      setChats(null); load()
    } catch (e) { toast.error(err(e)) }
  }

  // Backups reach a channel already: nothing to set up.
  const connected = c.own_channel || !!(c.chat_id && c.last_ok)
  const setup = (
    <>
      <ol className="space-y-2 text-sm list-decimal pl-5" translate="no">
        <li>{w(<>Telegram: <b>New Channel → Private</b></>, <>In Telegram: <b>New Channel → Private</b>, name it e.g. “{'<agency>'} Adal Backup”.</>)}</li>
        <li>{w(<><b>Add admin</b> → {bot ? <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">@{bot}</code> : 'backup bot'}</>, <>Channel info → Administrators → <b>Add admin</b> → {bot ? <><code className="rounded bg-slate-100 px-1 dark:bg-slate-800">@{bot}</code> (Adal's backup bot)</> : 'your backup bot'}.</>)}</li>
        <li>{w(<>Post the agency name below in the channel, press <b>Find</b></>, <>Write your agency name below, post <b>exactly the same name</b> in the channel, then press <b>Find the channel</b>. This is how the bot knows the channel is yours.</>)}</li>
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input value={agency} onChange={e => setAgency(e.target.value)} placeholder={w('Agency name', 'Your agency name')} aria-label="Your agency name"
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent px-3 py-1.5 text-sm" />
        <Button size="sm" variant="secondary" disabled={busy === 'find' || !c.has_token || !agency.trim()} onClick={find}>{busy === 'find' ? 'Looking…' : w('🔎 Find', '🔎 Find the channel')}</Button>
        {chats?.map(ch => (
          <button key={ch.id} type="button" onClick={() => use(ch)}
            className={`rounded-lg border px-3 py-1.5 text-sm ${String(ch.id) === String(c.chat_id) ? 'border-teal-500 bg-teal-50 dark:bg-teal-900/20' : 'border-teal-400 hover:bg-teal-50 dark:hover:bg-teal-900/20'}`}>
            {String(ch.id) === String(c.chat_id) ? '✓ ' : 'Use '}“{ch.title}”
          </button>
        ))}
      </div>
    </>
  )

  return (
    <Card>
      <h2 className="font-display text-lg font-bold mb-3 flex items-center gap-2" translate="no">{w('Telegram backup channel', "Telegram — this agency's backup channel")}</h2>
      <p className="text-sm text-slate-500 mb-3" translate="no">
        {connected
          ? w(<>✓ Connected (id {c.chat_id}){c.files_total ? ` · ${c.files_sent} / ${c.files_total} sent` : ''}</>, <>✓ Connected: backups go to <b>{c.own_channel ? "this agency's own channel" : 'the Telegram channel'}</b> (id {c.chat_id}){c.files_total ? ` — ${c.files_sent} of ${c.files_total} documents sent there so far` : ''}.</>)
          : w(<>Using Adal's <b>shared</b> channel</>, <>Backups now go to Adal's <b>shared</b> storage channel. Give this agency a channel of its own, so one agency's backups never crowd out another's.</>)}
      </p>
      {!connected && setup}
      {connected && (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-slate-500">Use another channel</summary>
          <div className="mt-2">{setup}</div>
        </details>
      )}
    </Card>
  )
}

/** Set up on the main PC itself: a phone says so instead of asking for what only the PC has. */
export default function TelegramChannelCard() {
  if (phoneCloud()) return (
    <div className="panel p-4 text-sm text-slate-600 dark:text-slate-300">
      <p className="font-semibold">📨 Telegram storage</p>
    </div>
  )
  return <TelegramChannelCardHere />
}
