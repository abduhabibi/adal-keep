/**
 * report.mjs — the owner's daily Telegram report and the alerts (2026-12-03):
 *   - every evening (ADAL_REPORT_HOUR, 20:00 by default) one message: each agency's new girls, CVs, robot runs and
 *     failures today, and anything stuck (a PC not seen for a day, no backup for 3 days, a freeze, new errors);
 *   - every 10 minutes: a short alert for a PC's new error or a freeze, once each — before the agency calls.
 * Sent with Adal's own bot (TELEGRAM_BOT_TOKEN in adal-admin/.env, the one the backups use) to the owner's chat:
 * ADAL_OWNER_CHAT in .env, or the chat chosen in Admin (Control room → Telegram report). The token is never printed.
 * Only counts and PC names go out — no girl's name.
 * Off: ADAL_ADMIN_DAILY_REPORT=0 (no daily message), ADAL_ADMIN_ALERTS=0 (no alerts).
 */
import fs from 'node:fs'
import path from 'node:path'

export const dailyOn = (env = process.env) => env.ADAL_ADMIN_DAILY_REPORT !== '0'
export const alertsOn = (env = process.env) => env.ADAL_ADMIN_ALERTS !== '0'
const DAY = 86400e3
const ago = (t, now) => { const h = Math.round((now - Date.parse(t)) / 3600e3); return h < 48 ? `${h} h` : `${Math.round(h / 24)} days` }
const hm = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

/** What is stuck at one agency, in words. */
export function stuckOf(a, now = Date.now()) {
  const out = []
  for (const p of a.pcs || []) {
    if (p.last_seen && now - Date.parse(p.last_seen) > DAY) out.push(`${p.name} not seen for ${ago(p.last_seen, now)}`)
    if (p.freeze?.at && now - Date.parse(p.freeze.at) < DAY) out.push(`${p.name} froze at ${hm(p.freeze.at)}${p.freeze.seconds ? ` (${p.freeze.seconds} s)` : ''} and restarted`)
    if (p.new_errors?.length) out.push(`${p.name}: ${p.new_errors.length} new error${p.new_errors.length > 1 ? 's' : ''}`)
  }
  if (a.pcs?.length && a.backup_old) out.push(a.last_backup ? `no backup for ${ago(a.last_backup, now)}` : 'no backup yet')
  return out
}

/** The daily message (plain text). rows: control.mjs buildRoom(). */
export function dailyText(rows, now = Date.now()) {
  const day = new Date(now).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  const t = (u, k) => u?.[k]?.today || 0
  const lines = [`Adal Keep — ${day}`]
  let girls = 0, runs = 0, failed = 0, stuck = 0
  for (const a of rows) {
    const u = a.usage || {}
    const g = t(u, 'girls'), r = t(u, 'robot_runs'), f = u.runs_failed ? t(u, 'runs_failed') : (a.pcs || []).reduce((n, p) => n + (p.failed_today || 0), 0)
    const s = stuckOf(a, now)
    girls += g; runs += r; failed += f; stuck += s.length
    if (!g && !r && !f && !s.length && !t(u, 'cvs')) continue
    lines.push('', `• ${a.name}: ${g} new girls, ${t(u, 'cvs')} CVs, ${r} robot runs${f ? `, ${f} failed` : ''}${t(u, 'wa_sends') ? `, ${t(u, 'wa_sends')} WhatsApp sends` : ''}`)
    for (const x of s) lines.push(`   ⚠ ${x}`)
  }
  const quiet = rows.length - (lines.filter(l => l.startsWith('• ')).length)
  lines.splice(1, 0, `${rows.length} agencies · ${girls} new girls · ${runs} robot runs${failed ? ` (${failed} failed)` : ''}${stuck ? ` · ${stuck} things to look at` : ' · nothing stuck'}`)
  if (quiet > 0) lines.push('', `${quiet} agencies had nothing today.`)
  return lines.join('\n')
}

/** New alerts since the last look: [{ key, text }] — each error group and each freeze once. */
export function newAlerts(rows, seen = {}) {
  const out = []
  for (const a of rows) for (const p of a.pcs || []) {
    if (p.freeze?.at) {
      const key = `f|${p.id}|${p.freeze.at}`
      if (!seen[key]) out.push({ key, text: `⚠ ${a.name} — ${p.name} froze at ${hm(p.freeze.at)}${p.freeze.seconds ? ` for ${p.freeze.seconds} s` : ''} and restarted by itself.` })
    }
    for (const e of p.new_errors || []) {
      const key = `e|${p.id}|${e.source}|${e.line}`
      if (!seen[key]) out.push({ key, text: `⚠ ${a.name} — ${p.name} (${e.source}): ${e.line}` })
    }
  }
  return out
}

/** Telegram allows 4096 characters a message. */
export function parts(text, max = 3900) {
  const out = []
  let cur = ''
  for (const line of String(text).split('\n')) {
    if ((cur + '\n' + line).length > max && cur) { out.push(cur); cur = '' }
    cur = cur ? cur + '\n' + line : line.slice(0, max)
  }
  if (cur) out.push(cur)
  return out
}

export function reportApi({ dir, room, env = process.env, fetchImpl = fetch, now = () => Date.now() }) {
  const FILE = path.join(dir, 'report-state.json')
  const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { return {} } }
  const write = (o) => { fs.writeFileSync(FILE + '.new', JSON.stringify(o, null, 1)); fs.renameSync(FILE + '.new', FILE) }
  const token = () => env.TELEGRAM_BOT_TOKEN || ''
  const chat = () => env.ADAL_OWNER_CHAT || read().chat || ''
  const hide = (m) => token() ? String(m).split(token()).join('[bot]') : String(m)
  async function tg(method, body) {
    if (!token()) throw new Error('adal-admin/.env needs TELEGRAM_BOT_TOKEN (the backups\' bot)')
    let j
    try { j = await (await fetchImpl(`https://api.telegram.org/bot${token()}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() }
    catch (e) { throw new Error(`Telegram did not answer: ${hide(e.message)}`) }
    if (!j?.ok) throw new Error(`Telegram: ${hide(j?.description || 'refused')}`)
    return j.result
  }
  async function send(text) {
    if (!chat()) throw new Error('Choose the chat first: send /start to the bot, then "Find my chat"')
    for (const p of parts(text)) await tg('sendMessage', { chat_id: chat(), text: p, disable_web_page_preview: true })
  }
  async function daily() {
    const text = dailyText((await room()).agencies || [], now())
    await send(text)
    const s = read(); s.daily_day = new Date(now()).toLocaleDateString('en-CA'); s.daily_at = new Date(now()).toISOString(); s.daily_error = null; write(s)
    return text
  }
  async function alerts() {
    const s = read(); s.seen ||= {}
    const fresh = newAlerts((await room()).agencies || [], s.seen)
    if (fresh.length) await send(fresh.slice(0, 15).map(a => a.text).join('\n') + (fresh.length > 15 ? `\n… and ${fresh.length - 15} more (Admin → Problems)` : ''))
    const t = new Date(now()).toISOString()
    for (const a of fresh) s.seen[a.key] = t
    // Forget after 3 days (an error back again later is said again).
    for (const [k, at] of Object.entries(s.seen)) if (now() - Date.parse(at) > 3 * DAY) delete s.seen[k]
    write(s)
    return fresh.length
  }
  // The first look only learns what is there now (no flood of old errors on the first start).
  async function learn() { const s = read(); if (s.seen) return; s.seen = {}; for (const a of newAlerts((await room()).agencies || [], {})) s.seen[a.key] = new Date(now()).toISOString(); write(s) }
  async function tick() {
    if (!token() || !chat()) return
    const s = read(), hour = Number(env.ADAL_REPORT_HOUR || 20)
    try {
      if (alertsOn(env)) { await learn(); await alerts() }
      if (dailyOn(env) && new Date(now()).getHours() >= hour && s.daily_day !== new Date(now()).toLocaleDateString('en-CA')) await daily()
    } catch (e) { const t = read(); t.daily_error = hide(e.message).slice(0, 200); t.error_at = new Date(now()).toISOString(); write(t); console.error('[report]', t.daily_error) }
  }
  function start(everyMs = 10 * 60e3) { const t = setInterval(() => tick().catch(() => {}), everyMs); t.unref?.(); setTimeout(() => tick().catch(() => {}), 60e3).unref?.() }
  return {
    tick, daily, alerts, start,
    routes: {
      'GET /api/report': async () => {
        const s = read()
        return { daily: dailyOn(env), alerts: alertsOn(env), bot: !!token(), chat: !!chat(), chat_from_env: !!env.ADAL_OWNER_CHAT, hour: Number(env.ADAL_REPORT_HOUR || 20),
          last_daily: s.daily_at || null, error: s.daily_error || null, error_at: s.error_at || null, preview: dailyText((await room()).agencies || [], now()) }
      },
      'POST /api/report/send-now': async () => ({ ok: true, text: await daily() }),
      // The private chats that wrote to the bot lately (the owner sends /start first): pick one.
      'POST /api/report/find-chat': async () => {
        const ups = await tg('getUpdates', { limit: 50 })
        const chats = new Map()
        for (const u of ups || []) { const c = (u.message || u.edited_message)?.chat; if (c?.type === 'private') chats.set(String(c.id), [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || 'chat') }
        return { chats: [...chats].map(([id, name]) => ({ id, name })) }
      },
      'POST /api/report/chat': async (q, b) => {
        const id = String(b.chat || '').trim()
        if (!/^-?\d{3,20}$/.test(id)) throw new Error('A Telegram chat number')
        const s = read(); s.chat = id; write(s)
        await send('Adal Keep Admin: the daily report and alerts come to this chat.')
        return { ok: true }
      },
    },
  }
}
