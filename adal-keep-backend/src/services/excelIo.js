/**
 * Excel in and out (the owner, 2026-12-03, #16).
 *   Export: any list the page has → an .xlsx (services/xlsx.js).
 *   Import: girls in bulk from an .xlsx or .csv — first a preview (her columns found by their heading in English,
 *   Amharic or Arabic, problems and duplicates shown: the same passport already here or twice in the file), and
 *   nothing is saved until the person confirms; the confirm checks everything again, adds only the rows that are
 *   fine and new, and says which were left out and why.
 * Off: ADAL_EXCEL=0 (no export, no import: 404).
 */
import { readTable, writeXlsx } from './xlsx.js'

export const excelOn = (env = process.env) => env.ADAL_EXCEL !== '0'
const err = (msg, status) => Object.assign(new Error(msg), { status })
const guard = () => { if (!excelOn()) throw err('Excel is switched off on this PC', 404) }

export function exportFile(body = {}) {
  guard()
  const sheets = (Array.isArray(body.sheets) ? body.sheets : [{ name: body.name, rows: body.rows }])
    .map(s => ({ name: s?.name, rows: (Array.isArray(s?.rows) ? s.rows : []).map(r => (Array.isArray(r) ? r : [])) }))
  if (!sheets.some(s => s.rows.length)) throw err('Nothing to export', 400)
  const name = String(body.name || sheets[0].name || 'Adal Keep').replace(/[^\p{L}\p{N} _.-]+/gu, ' ').trim().slice(0, 80) || 'Adal Keep'
  return { name: `${name}.xlsx`, buf: writeXlsx(sheets) }
}

/** The columns an import knows: her field, and the headings it is found by (lower case, any of the three languages). */
export const COLUMNS = [
  ['full_name', ['full name', 'name', 'ሙሉ ስም', 'ስም', 'الاسم', 'الاسم الكامل']],
  ['passport_number', ['passport', 'passport number', 'passport no', 'passport no.', 'ፓስፖርት', 'የፓስፖርት ቁጥር', 'جواز السفر', 'رقم الجواز']],
  ['phone_number', ['phone', 'phone number', 'mobile', 'ስልክ', 'ስልክ ቁጥር', 'الهاتف', 'رقم الهاتف']],
  ['date_of_birth', ['date of birth', 'birth date', 'dob', 'የትውልድ ቀን', 'تاريخ الميلاد']],
  ['gender', ['gender', 'sex', 'ጾታ', 'الجنس']],
  ['religion', ['religion', 'ሃይማኖት', 'الديانة']],
  ['marital_status', ['marital status', 'የጋብቻ ሁኔታ', 'الحالة الاجتماعية']],
  ['national_id', ['national id', 'id number', 'መታወቂያ', 'الهوية']],
  ['labor_id', ['labor id', 'labour id', 'የሌበር መታወቂያ', 'رقم العمل']],
  ['place_of_birth', ['place of birth', 'የትውልድ ቦታ', 'مكان الميلاد']],
  ['broker', ['broker', 'ደላላ', 'አመቻች', 'الوسيط']],
]
const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/[:：*]+$/, '').replace(/\s+/g, ' ')
const day = (v) => {
  const s = String(v ?? '').trim()
  if (!s) return null
  if (/^\d{4,6}(\.\d+)?$/.test(s) && +s > 1000 && +s < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(+s) * 864e5).toISOString().slice(0, 10)   // Excel's day number
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return undefined   // there, but not a date
}
const phone = (v) => { const d = String(v ?? '').replace(/[^\d+]/g, ''); return /^[79]\d{8}$/.test(d) ? `0${d}` : d || null }

/** One row → her fields and what is wrong with it. */
function clean(raw) {
  const d = {}, problems = []
  for (const [k] of COLUMNS) if (raw[k] != null && String(raw[k]).trim() !== '') d[k] = String(raw[k]).trim().slice(0, 200)
  if (!d.full_name) problems.push('No name')
  if (d.passport_number) d.passport_number = d.passport_number.toUpperCase().replace(/\s+/g, '')
  else problems.push('No passport number')
  if (d.passport_number && !/^[A-Z0-9]{5,15}$/.test(d.passport_number)) problems.push('Passport number looks wrong')
  if (d.phone_number) d.phone_number = phone(d.phone_number)
  if (d.date_of_birth) { const x = day(d.date_of_birth); if (x === undefined) problems.push('Date of birth is not a date'); else d.date_of_birth = x }
  if (d.gender) d.gender = /^(f|female|ሴት|أنثى)/i.test(d.gender) ? 'Female' : /^(m|male|ወንድ|ذكر)/i.test(d.gender) ? 'Male' : d.gender
  return { data: d, problems }
}

async function duplicates(db, passports) {
  const out = new Map()
  const list = [...new Set(passports.filter(Boolean))]
  for (let i = 0; i < list.length; i += 400) {
    const part = list.slice(i, i + 400)
    const rows = await db('profiles').whereRaw(`UPPER(TRIM(passport_number)) IN (${part.map(() => '?').join(',')})`, part).select('id', 'full_name', 'passport_number')
    for (const r of rows) out.set(String(r.passport_number).trim().toUpperCase(), { id: r.id, full_name: r.full_name })
  }
  return out
}

/** The rows checked: each with its problems, the profile it duplicates, or a second line of the same passport. */
async function check(db, rows) {
  const checked = rows.map((raw, i) => ({ n: raw.__n ?? i + 2, ...clean(raw) }))
  const here = await duplicates(db, checked.map(r => r.data.passport_number))
  const seen = new Map()
  for (const r of checked) {
    const p = r.data.passport_number
    r.duplicate = (p && here.get(p)) || null
    if (r.duplicate) r.problems.push(`Already here: ${r.duplicate.full_name}`)
    if (p && seen.has(p)) r.problems.push(`Same passport as line ${seen.get(p)}`)
    else if (p) seen.set(p, r.n)
    r.ok = !r.problems.length
  }
  return checked
}

/** The preview: nothing is saved. */
export async function preview(db, buf) {
  guard()
  if (!buf?.length) throw err('Choose the Excel file', 400)
  const table = readTable(buf)
  if (table.length < 2) throw err('The file has no lines under its headings', 400)
  const head = table[0].map(norm)
  const map = {}
  head.forEach((h, i) => { const c = COLUMNS.find(([, names]) => names.includes(h)); if (c && map[c[0]] == null) map[c[0]] = i })
  if (map.full_name == null || map.passport_number == null) throw err('The first line must have the headings: Name and Passport (also Phone, Date of birth, Gender, Broker …)', 400)
  const rows = table.slice(1, 5001).map((r, i) => ({ __n: i + 2, ...Object.fromEntries(Object.entries(map).map(([k, at]) => [k, r[at]])) }))
  const checked = await check(db, rows)
  return { columns: Object.keys(map), unknown: table[0].filter((_, i) => !Object.values(map).includes(i) && String(table[0][i]).trim()), rows: checked, ok: checked.filter(r => r.ok).length, left_out: checked.filter(r => !r.ok).length }
}

/** Confirmed: checked again, the fine and new ones added. */
export async function confirm(db, rows, by = '') {
  guard()
  if (!Array.isArray(rows) || !rows.length) throw err('Nothing to add', 400)
  const checked = await check(db, rows.slice(0, 5000).map((r, i) => ({ ...(r?.data || r), __n: r?.n ?? i + 2 })))
  const cols = new Set((await db.raw('PRAGMA table_info(profiles)')).map(c => c.name))
  const brokers = new Map((await db('brokers').select('id', 'name').catch(() => [])).map(b => [norm(b.name), b.id]))
  const now = new Date().toISOString()
  const added = [], left = []
  for (const r of checked) {
    if (!r.ok) { left.push({ n: r.n, name: r.data.full_name || '', why: r.problems.join('; ') }); continue }
    const row = { status: 'active', nationality: 'Ethiopian', created_by: String(by || 'Excel import').slice(0, 120), created_at: now, updated_at: now }
    for (const [k, v] of Object.entries(r.data)) if (k !== 'broker' && cols.has(k)) row[k] = v
    if (r.data.broker && brokers.has(norm(r.data.broker))) row.broker_id = brokers.get(norm(r.data.broker))
    for (const k of Object.keys(row)) if (!cols.has(k)) delete row[k]
    try { const [id] = await db('profiles').insert(row); added.push({ n: r.n, id, name: row.full_name }) }
    catch (e) { left.push({ n: r.n, name: r.data.full_name, why: /UNIQUE/i.test(e.message) ? 'Already here' : e.message }) }
  }
  return { added, left }
}
