/**
 * "What's new" after an update (the owner, 2026-12-03, #39): the release carries src/whats-new.json —
 * { date, items: [{ en, am, ar }] } — and the window shows it once per change of that file (its id is a hash of
 * it), in the person's language. A missing or broken file shows nothing. Off: ADAL_WHATS_NEW=0.
 */
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

export const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'whats-new.json')
export function whatsNew(file = FILE, env = process.env) {
  if (env.ADAL_WHATS_NEW === '0') return { on: false }
  try {
    const raw = fs.readFileSync(file, 'utf8'), j = JSON.parse(raw)
    const items = (Array.isArray(j.items) ? j.items : []).slice(0, 12)
      .map(i => ({ en: String(i?.en || '').slice(0, 300), am: String(i?.am || i?.en || '').slice(0, 300), ar: String(i?.ar || i?.en || '').slice(0, 300) })).filter(i => i.en)
    if (!items.length) return { on: true, items: [] }
    return { on: true, id: crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16), date: String(j.date || '').slice(0, 10), items }
  } catch { return { on: true, items: [] } }
}
