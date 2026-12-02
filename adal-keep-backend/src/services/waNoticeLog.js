/**
 * waNoticeLog.js — a record of the messages the "notify" sends make (SELECTED notices to agents, messages to brokers and girls; review 2026-12-02).
 * CVs have their table (whatsapp_sends); these messages left NO trace after the progress bar went: who was told what, and which ones failed.
 * One JSON line per attempt in data/whatsapp/notices.jsonl (the words are not stored, only their length and the first 60 characters).
 * GET /api/whatsapp/notices-log?limit=100 reads the newest. Off: ADAL_WA_NOTICE_LOG=0.
 */
import fs from 'fs'
import path from 'path'

export const noticeLogOn = () => process.env.ADAL_WA_NOTICE_LOG !== '0'
export const MAX_LINES = 5000
let dirOverride = null
export const _setDirForTests = (d) => { dirOverride = d }
const file = () => path.join(dirOverride || path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'data', 'whatsapp'), 'notices.jsonl')

export function logNotice(e) {
  if (!noticeLogOn()) return false
  try {
    const f = file(); fs.mkdirSync(path.dirname(f), { recursive: true })
    fs.appendFileSync(f, JSON.stringify({ at: new Date().toISOString(), ...e, text: undefined, chars: String(e.text || '').length, head: String(e.text || '').slice(0, 60) }) + '\n')
    // never grows without end: the oldest lines go when it passes 2 x MAX_LINES
    if (fs.statSync(f).size > MAX_LINES * 400) { const lines = fs.readFileSync(f, 'utf8').trim().split('\n'); fs.writeFileSync(f, lines.slice(-MAX_LINES).join('\n') + '\n') }
    return true
  } catch { return false }
}
export function readNoticeLog(limit = 100) {
  try { return fs.readFileSync(file(), 'utf8').trim().split('\n').filter(Boolean).slice(-Math.max(1, Math.min(1000, limit))).map(l => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean).reverse() } catch { return [] }
}
