/**
 * The one plain line Settings → Backup starts with (2026-12-01): "Last backup 14:20 to <channel> — OK", or the plain
 * reason the last try failed. `c` is GET /api/backup (services/telegramBackup.js getConfig).
 */
const when = (iso, now = new Date()) => {
  const d = new Date(iso)
  const hm = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return d.toDateString() === now.toDateString() ? hm : `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} ${hm}`
}
export function plainReason(e) {
  const t = String(e || '')
  if (/No connection to Telegram|fetch failed|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNRESET|ENETUNREACH|timeout/i.test(t)) return 'no internet connection to Telegram'
  if (/chat not found|not enough rights|kicked|bot is not a member|have no rights|CHAT_WRITE_FORBIDDEN/i.test(t)) return "the bot is no longer an admin of the channel (add it back as an admin)"
  if (/Unauthorized|401/i.test(t)) return "the bot's token does not work any more"
  if (/not set up/i.test(t)) return 'the backup is not set up yet'
  if (/too big|file is too big|413/i.test(t)) return 'a piece was too big for Telegram'
  return t.replace(/^Telegram:\s*/, '').slice(0, 140)
}
export function backupLine(c, now = new Date()) {
  if (!c) return null
  const where = c.own_channel ? (c.channel_title || 'its own channel') : c.chat_id ? "Adal's shared chat" : 'the online storage'
  const okAt = c.last_ok ? new Date(c.last_ok).getTime() : 0
  const failAt = c.last_error && c.last_error_at ? new Date(c.last_error_at).getTime() : 0
  if (failAt && failAt >= okAt) return { ok: false, text: `Last backup ${when(c.last_error_at, now)} failed: ${plainReason(c.last_error)}` }
  if (okAt) return { ok: true, text: `Last backup ${when(c.last_ok, now)} to ${where} — OK` }
  return { ok: null, text: 'No backup yet' }
}
