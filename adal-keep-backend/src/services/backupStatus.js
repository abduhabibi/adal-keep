/**
 * backupStatus.js — the backup said plainly in Settings (the owner, 2026-12-03: "show me how the telegram backup is
 * connected in yusra's PC, instead of telling me to connect, if it is connected then show me"):
 *   { by, here, connected, channel, shared, last_ok, files_sent, files_total, last_error }
 *   by      the PC that makes the agency's backups (its computer name)
 *   here    the window is on that PC (else: "Backups are made by <by> …", and no connect steps)
 * A PC that follows another office PC asks that PC (routes/backup.js onMain, the PCs' own key) and keeps its last
 * answer in data/backup-status-main.json, so the line still shows while that PC is off.
 * Off: ADAL_BACKUP_STATUS_LINE=0 (GET /api/backup as before, the cards as before).
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

export const statusLineOn = () => process.env.ADAL_BACKUP_STATUS_LINE !== '0'
const FILE = () => process.env.ADAL_BACKUP_STATUS_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'backup-status-main.json')

/** The summary from this PC's own backup config (telegramBackup.getConfig()). */
export function statusOf(c, { here = true, by = os.hostname() } = {}) {
  // Connected: its own channel, or a chat that took a backup, or Adal's shared storage that took one.
  const connected = !!(c.own_channel || (c.chat_id && c.last_ok) || (c.shared && c.shared_ready && c.last_ok))
  return {
    by, here, connected,
    channel: c.own_channel ? (c.channel_title || 'the agency\'s own channel') : connected ? (c.shared ? 'Adal\'s backup storage' : 'the Telegram channel') : null,
    shared: !!c.shared && !c.own_channel,
    last_ok: c.last_ok || null, files_sent: c.files_sent ?? null, files_total: c.files_total ?? null,
    last_error: c.last_error && (!c.last_ok || (c.last_error_at || '') > c.last_ok) ? String(c.last_error).slice(0, 160) : null,
  }
}

/** A follower: the other PC's summary (here: false), kept for when it is off. */
export function keepMainStatus(s) {
  if (!s || typeof s !== 'object') return null
  const v = { ...s, here: false, asked_at: new Date().toISOString() }
  try { fs.mkdirSync(path.dirname(FILE()), { recursive: true }); fs.writeFileSync(FILE(), JSON.stringify(v)) } catch {}
  return v
}
export function lastMainStatus() {
  try { const v = JSON.parse(fs.readFileSync(FILE(), 'utf8')); return v && typeof v === 'object' ? { ...v, here: false, stale: true } : null } catch { return null }
}
