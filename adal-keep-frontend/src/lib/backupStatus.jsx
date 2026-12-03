// The backup said plainly (the owner, 2026-12-03): "Connected: backups go to <channel> · last backup <time> · <N>
// documents", or on a PC whose backups another office PC makes: "Backups are made by <PC> to <channel> · last <time>".
// The connect steps show only when nothing is connected (backend services/backupStatus.js).
// Off: adal-off "backupstatus" (the cards as before), or ADAL_BACKUP_STATUS_LINE=0 on the PC (no status sent).
import { off } from './offSwitch'

export const statusLineOn = (c) => !off('backupstatus') && !!c?.status
/** Show the connect steps? Only on the PC that makes the backups, and only when nothing is connected. */
export const showSetup = (c) => !statusLineOn(c) || (c.status.here && !c.status.connected)

const when = (t) => { try { return new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) } catch { return t } }

export function BackupStatusLine({ c, className = '' }) {
  if (!statusLineOn(c)) return null
  const s = c.status
  const last = s.last_ok ? `last backup ${when(s.last_ok)}` : 'no backup yet'
  const docs = s.files_sent != null ? ` · ${s.files_sent} documents` : ''
  let text, ok
  if (s.here) {
    ok = s.connected
    text = s.connected ? <>✓ Connected: backups go to <b>{s.channel}</b> · {last}{docs}</> : <>Not connected to Telegram yet</>
  } else {
    ok = s.connected
    text = s.connected
      ? <>✓ Backups are made by <b>{s.by}</b> to <b>{s.channel}</b> · {last}{docs}</>
      : <>Backups are made by <b>{s.by}</b>: not connected to Telegram yet — it is set up on that PC.</>
  }
  return (
    <p data-backup-status="" translate="no" className={`text-sm ${ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'} ${className}`}>
      {text}
      {s.stale && <span className="block text-xs text-slate-500">{s.by} is not answering now: this is what it said {when(s.asked_at)}.</span>}
      {s.last_error && <span className="block text-xs text-red-600">Last try failed: {s.last_error}</span>}
    </p>
  )
}
