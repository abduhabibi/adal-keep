/**
 * One search box that understands everything (the owner, 2026-12-03: "simplify the whole thing, the search is
 * covering everything, simplify and diminish"). What it understands becomes a small chip; the rest are words that
 * must all be found in her name, passport, phone, labour ID, national ID, broker, agent, employer, country, skills,
 * religion or marital status.
 *   age            "25", "age 25", "21-30"
 *   married        married, single, divorced, widow(ed)
 *   religion       muslim, christian, non-muslim
 *   status         pending, in progress, completed, applied, fit, unfit
 *   stage          the stage tabs' names: cv, musaned, whatsapp, selected / chosen, wafid, lmis, epro, tasheer …
 *   added (dates)  today, yesterday, this week, this month, last month, last 7 days, 2026-12, 2026-12-03, december 2026
 *   broker, agent, country, skill   a known one's name (a word that is also in a girl's name stays a plain word)
 * Pure: parseSearch(text, ctx) → { words, chips }; matchProfile(p, parsed, ctx) → true / false; dropChip(text, chip).
 */
const DAY = 86400e3
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const STATUS = [[/^in[ -]?progress$/, 'in_progress', 'In progress'], [/^pending$/, 'pending', 'Pending'], [/^completed?$/, 'completed', 'Completed'],
  [/^applied$/, 'medical_applied', 'Medical applied'], [/^(medical[ -]?)?fit$/, 'medical_fit', 'Medical fit'], [/^(unfit|rejected)$/, 'medical_rejected', 'Unfit']]
const MARRIED = [[/^married$/, 'married', 'Married'], [/^(single|unmarried|not married)$/, 'single', 'Single'], [/^divorced$/, 'divorced', 'Divorced'], [/^widow(ed|er)?$/, 'widow', 'Widowed']]
const STAGE_SYNONYMS = { chosen: 'selected', whatsapp: 'waiting', visa: 'embassy', police: 'police', ready: 'choices', medical: 'wafid' }
const norm = (s) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }

export function ageOf(dob, now = Date.now()) {
  const d = new Date(dob)
  if (!dob || isNaN(d)) return null
  const n = new Date(now)
  let a = n.getFullYear() - d.getFullYear()
  if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--
  return a >= 0 && a < 120 ? a : null
}
export function skillsOf(raw) {
  if (!raw) return []
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (Array.isArray(v)) return v.map(String)
    if (v && typeof v === 'object') return Object.keys(v).filter(k => v[k])
  } catch {}
  return String(raw).split(/[,;]/).map(s => s.trim()).filter(Boolean)
}
const isMuslim = (r) => /^\s*(muslim|islam|moslem|ሙስሊም|እስልምና|مسلم)/i.test(r || '')

/**
 * ctx: { brokers: [{ id, name }], phases: [[key, label]], profiles (for the known agents, countries, skills and the
 * words of the girls' names), now }. Build it once per list with searchContext().
 */
export function searchContext({ brokers = [], phases = [], profiles = [], now = Date.now() } = {}) {
  const known = (pick) => { const m = new Map(); for (const p of profiles) for (const v of [].concat(pick(p))) { const k = norm(v); if (k && !m.has(k)) m.set(k, String(v).trim()) } return m }
  const nameWords = new Set()
  for (const p of profiles) for (const w of norm(p.full_name).split(' ')) if (w) nameWords.add(w)
  const stages = new Map()
  for (const [k, label] of phases) { stages.set(norm(k), k); stages.set(norm(label), k); for (const w of norm(label).split(/[^a-z]+/)) if (w.length >= 3 && !stages.has(w)) stages.set(w, k) }
  for (const [w, k] of Object.entries(STAGE_SYNONYMS)) if ([...stages.values()].includes(k) && !stages.has(w)) stages.set(w, k)
  return {
    now, nameWords, stages, phaseLabel: Object.fromEntries(phases.map(([k, l]) => [k, l])),
    brokers: new Map(brokers.filter(b => b?.name).map(b => [norm(b.name), b])),
    agents: known(p => p.musaned_pro || []), countries: known(p => p.destination_country || []), skills: known(p => skillsOf(p.skills)),
  }
}

function dateRange(s, now) {
  const today = startOfDay(now)
  let m
  if (s === 'today') return [today, today + DAY, 'Added today']
  if (s === 'yesterday') return [today - DAY, today, 'Added yesterday']
  if (s === 'this week') { const d = new Date(today); const from = today - ((d.getDay() + 6) % 7) * DAY; return [from, today + DAY, 'Added this week'] }
  if (s === 'this month') { const d = new Date(today); return [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), today + DAY, 'Added this month'] }
  if (s === 'last month') { const d = new Date(today); return [new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), new Date(d.getFullYear(), d.getMonth(), 1).getTime(), 'Added last month'] }
  if ((m = s.match(/^last (\d{1,3}) days?$/))) return [today - (Number(m[1]) - 1) * DAY, today + DAY, `Added in the last ${m[1]} days`]
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) { const f = new Date(+m[1], +m[2] - 1, +m[3]).getTime(); return [f, f + DAY, `Added ${s}`] }
  if ((m = s.match(/^(\d{4})-(\d{2})$/))) return [new Date(+m[1], +m[2] - 1, 1).getTime(), new Date(+m[1], +m[2], 1).getTime(), `Added ${s}`]
  if ((m = s.match(new RegExp(`^(${MONTHS.map(x => `${x}|${x.slice(0, 3)}`).join('|')})(?: (\\d{4}))?$`)))) {
    const mi = MONTHS.findIndex(x => x.startsWith(m[1].slice(0, 3)))
    const y = m[2] ? +m[2] : (mi > new Date(now).getMonth() ? new Date(now).getFullYear() - 1 : new Date(now).getFullYear())
    return [new Date(y, mi, 1).getTime(), new Date(y, mi + 1, 1).getTime(), `Added ${MONTHS[mi][0].toUpperCase()}${MONTHS[mi].slice(1)} ${y}`]
  }
  return null
}

/** The text → { words: [plain words], chips: [{ kind, value, label, raw }] }. */
export function parseSearch(text, ctx = searchContext()) {
  const chips = [], words = []
  let s = ` ${String(text ?? '').replace(/[–—]/g, '-')} `
  const take = (re, make) => {
    s = s.replace(re, (all, ...g) => { const chip = make(all.trim(), ...g); if (!chip) return all; chips.push({ raw: all.trim(), ...chip }); return ' ' })
  }
  // Phrases first (several words), then single words.
  take(/(?<=\s)(?:age\s+)?(\d{2})\s*-\s*(\d{2})(?=\s)/gi, (raw, a, b) => (+a >= 14 && +b <= 80 && +a <= +b ? { kind: 'age', value: [+a, +b], label: `Age ${a}–${b}` } : null))
  take(/(?<=\s)age\s+(\d{2})(?=\s)/gi, (raw, a) => ({ kind: 'age', value: [+a, +a], label: `Age ${a}` }))
  take(/(?<=\s)(?:added\s+)?(today|yesterday|this week|this month|last month|last \d{1,3} days?|\d{4}-\d{2}-\d{2}|\d{4}-\d{2}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\s+\d{4})?)(?=\s)/gi,
    (raw, d) => { const r = dateRange(norm(d), ctx.now); return r ? { kind: 'added', value: [r[0], r[1]], label: r[2] } : null })
  take(/(?<=\s)(in[ -]progress|not married|non[ -]?muslim|medical[ -]fit)(?=\s)/gi, (raw) => single(norm(raw), ctx))
  // Known names of several words (a broker, an agent, a country, a skill), the longest first.
  for (const [kind, map] of [['broker', ctx.brokers], ['agent', ctx.agents], ['country', ctx.countries], ['skill', ctx.skills]]) {
    for (const k of [...map.keys()].filter(k => k.includes(' ')).sort((a, b) => b.length - a.length)) {
      take(new RegExp(`(?<=\\s)${esc(k)}(?=\\s)`, 'gi'), () => ({ kind, value: k, label: `${cap(kind)}: ${kind === 'broker' ? map.get(k).name : map.get(k)}` }))
    }
  }
  for (const w of s.split(/\s+/).filter(Boolean)) {
    const chip = single(norm(w), ctx)
    if (chip) chips.push({ raw: w, ...chip }); else words.push(norm(w))
  }
  return { words, chips }
}
const cap = (k) => k[0].toUpperCase() + k.slice(1)

function single(w, ctx) {
  if (/^\d{2}$/.test(w) && +w >= 16 && +w <= 70) return { kind: 'age', value: [+w, +w], label: `Age ${w}` }
  for (const [re, v, l] of MARRIED) if (re.test(w)) return { kind: 'married', value: v, label: l }
  if (/^non[ -]?muslim$/.test(w)) return { kind: 'religion', value: 'non_muslim', label: 'Non-Muslim' }
  if (/^(muslim|islam)$/.test(w)) return { kind: 'religion', value: 'muslim', label: 'Muslim' }
  if (/^christian$/.test(w)) return { kind: 'religion', value: 'christian', label: 'Christian' }
  for (const [re, v, l] of STATUS) if (re.test(w)) return { kind: 'status', value: v, label: l }
  if (ctx.stages.has(w) && !ctx.nameWords.has(w)) { const k = ctx.stages.get(w); return { kind: 'stage', value: k, label: `Stage: ${ctx.phaseLabel[k] || k}` } }
  if (w.length >= 3 && !ctx.nameWords.has(w)) {
    for (const [kind, map] of [['broker', ctx.brokers], ['agent', ctx.agents], ['country', ctx.countries], ['skill', ctx.skills]]) {
      const hits = [...map.keys()].filter(k => k === w || (w.length >= 4 && k.split(' ')[0] === w))
      if (hits.length === 1) return { kind, value: hits[0], label: `${cap(kind)}: ${kind === 'broker' ? map.get(hits[0]).name : map.get(hits[0])}` }
    }
  }
  return null
}

/** Does she match everything the search says? phaseOf(p) gives her stage key (the tabs'). */
export function matchProfile(p, parsed, ctx, phaseOf = () => '') {
  const byKind = {}
  for (const c of parsed.chips) (byKind[c.kind] ||= []).push(c)
  const any = (kind, test) => !byKind[kind] || byKind[kind].some(test)   // two of a kind: either
  if (!any('age', c => { const a = ageOf(p.date_of_birth, ctx.now); return a != null && a >= c.value[0] && a <= c.value[1] })) return false
  if (!any('married', c => { const m = norm(p.marital_status); return c.value === 'single' ? /single|unmarried|never/.test(m) : m.includes(c.value) })) return false
  if (!any('religion', c => (c.value === 'muslim' ? isMuslim(p.religion) : c.value === 'christian' ? /christian|orthodox|protestant|catholic|ክርስቲያን|ኦርቶዶክስ/i.test(p.religion || '') : !isMuslim(p.religion) && !!norm(p.religion)))) return false
  if (!any('status', c => (p.status || 'pending') === c.value)) return false
  if (!any('stage', c => phaseOf(p) === c.value)) return false
  if (!any('added', c => { const t = new Date(p.created_at || p.updated_at).getTime(); return t >= c.value[0] && t < c.value[1] })) return false
  if (!any('broker', c => String(ctx.brokers.get(c.value)?.id) === String(p.broker_id))) return false
  if (!any('agent', c => norm(p.musaned_pro) === c.value)) return false
  if (!any('country', c => norm(p.destination_country) === c.value)) return false
  if (!any('skill', c => skillsOf(p.skills).some(s => norm(s) === c.value))) return false
  if (parsed.words.length) {
    const broker = p.broker_id != null ? [...ctx.brokers.values()].find(b => String(b.id) === String(p.broker_id))?.name : ''
    const hay = norm([p.full_name, p.passport_number, p.phone_number, p.phone_number_2, p.labor_id, p.national_id, broker, p.musaned_pro, p.employer_name,
      p.destination_country, skillsOf(p.skills).join(' '), p.religion, p.marital_status].filter(Boolean).join(' | '))
    const digits = hay.replace(/[^\d]/g, ' ')
    for (const w of parsed.words) {
      if (hay.includes(w)) continue
      const d = w.replace(/\D/g, '')
      if (d.length >= 4 && (digits.includes(d) || digits.includes(d.replace(/^0/, '')))) continue
      return false
    }
  }
  return true
}

/** The text without this chip (its words taken out). */
export function dropChip(text, chip) {
  const re = new RegExp(`(^|\\s)${esc(chip.raw).replace(/\\?-/g, '\\s*-\\s*').replace(/\s+/g, '\\s+')}(?=\\s|$)`, 'i')
  return String(text || '').replace(re, ' ').replace(/\s+/g, ' ').trim()
}
