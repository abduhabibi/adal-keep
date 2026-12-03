/**
 * The Profiles list's one search box (the owner 2026-12-03: "simplify the whole thing, the search is covering
 * everything"): plain words match her name, passport, phone, national ID, labour ID, broker, country, skills, religion,
 * marital status and status; what it understands becomes a chip under the box — a broker, a country, a skill, a stage,
 * a status, an age ("25", "21-30"), married / single…, Muslim / Christian, a day added ("2026-12-03", "2026-12",
 * "today", "yesterday"). Every word must match (AND). Pure: tested in the backend's tests/smartSearch.test.js.
 */
import { ageOn } from './profileChecks.js'

const low = (s) => String(s ?? '').toLowerCase()
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const MARITAL = { married: 'married', single: 'single', divorced: 'divorced', widowed: 'widow', widow: 'widow', 'ያገባች': 'married', 'ያላገባች': 'single', 'متزوجة': 'married', 'عزباء': 'single' }
const RELIGION = { muslim: 'muslim', christian: 'christian', orthodox: 'orthodox', protestant: 'protestant', 'ሙስሊም': 'muslim', 'ክርስቲያን': 'christian', 'مسلمة': 'muslim', 'مسيحية': 'christian' }
const day = (d) => d.toISOString().slice(0, 10)

/** ctx: { brokers: [{id, name}], stages: [[key, label]], statuses: [{value, label}], countries: [], skills: [], now } */
export function parseSearch(text = '', ctx = {}) {
  // Only digits (a phone, a passport's numbers): one term, never an age.
  if (/^[+\d\s-]+$/.test(String(text).trim()) && String(text).replace(/\D/g, '').length >= 6 && !/^\d{4}-\d{2}(-\d{2})?$/.test(String(text).trim())) return { chips: [], terms: [String(text).replace(/\D/g, '')], empty: false }
  let rest = ` ${low(text).replace(/\s+/g, ' ').trim()} `
  const chips = []
  const take = (phrase, chip) => {
    const re = new RegExp(`(^|\\s)${esc(low(phrase))}(?=\\s|$)`)
    if (!phrase || !re.test(rest)) return false
    rest = rest.replace(re, ' '); chips.push({ ...chip, raw: phrase }); return true
  }
  // Phrases first, longest first: "Saudi Arabia" before "Saudi".
  const phrases = [
    ...(ctx.brokers || []).filter(b => b?.name).map(b => [b.name, { kind: 'broker', value: b.id, label: b.name }]),
    ...(ctx.countries || []).filter(Boolean).map(c => [c, { kind: 'country', value: c, label: c }]),
    ...(ctx.skills || []).filter(Boolean).map(s => [s, { kind: 'skill', value: s, label: s }]),
    ...(ctx.stages || []).flatMap(([k, l]) => [[l, { kind: 'stage', value: k, label: l }], [k, { kind: 'stage', value: k, label: l }]]),
    ...(ctx.statuses || []).flatMap(s => [[s.label, { kind: 'status', value: s.value, label: s.label }], [s.value.replace(/_/g, ' '), { kind: 'status', value: s.value, label: s.label }], [s.value, { kind: 'status', value: s.value, label: s.label }]]),
  ].sort((a, b) => String(b[0]).length - String(a[0]).length)
  const seen = new Set()
  for (const [ph, chip] of phrases) { const k = `${chip.kind}:${chip.value}`; if (!seen.has(k) && take(String(ph), chip)) seen.add(k) }
  const now = ctx.now || new Date()
  const terms = []
  for (const w of rest.trim().split(' ').filter(Boolean)) {
    let m
    if ((m = w.match(/^(\d{2})$/)) && +m[1] >= 15 && +m[1] <= 70) chips.push({ kind: 'age', value: [+m[1], +m[1]], label: `Age ${m[1]}`, raw: w })
    else if ((m = w.match(/^(\d{2})-(\d{2})$/)) && +m[1] <= +m[2]) chips.push({ kind: 'age', value: [+m[1], +m[2]], label: `Age ${m[1]}–${m[2]}`, raw: w })
    else if (/^\d{4}-\d{2}(-\d{2})?$/.test(w)) chips.push({ kind: 'added', value: w, label: `Added ${w}`, raw: w })
    else if (w === 'today') chips.push({ kind: 'added', value: day(now), label: 'Added today', raw: w })
    else if (w === 'yesterday') chips.push({ kind: 'added', value: day(new Date(now - 864e5)), label: 'Added yesterday', raw: w })
    else if (MARITAL[w]) chips.push({ kind: 'marital', value: MARITAL[w], label: MARITAL[w][0].toUpperCase() + MARITAL[w].slice(1), raw: w })
    else if (RELIGION[w]) chips.push({ kind: 'religion', value: RELIGION[w], label: RELIGION[w][0].toUpperCase() + RELIGION[w].slice(1), raw: w })
    else terms.push(w)
  }
  return { chips, terms, empty: !chips.length && !terms.length }
}

/** The search without one chip (its ✕). */
export function dropChip(text, chip) {
  const re = new RegExp(`(^|\\s)${esc(low(chip.raw))}(?=\\s|$)`, 'i')
  return String(text || '').replace(re, ' ').replace(/\s+/g, ' ').trim()
}

/** her: { brokerName, phase } worked out by the list. */
export function matchProfile(p, s, her = {}, now = new Date()) {
  for (const c of s.chips) {
    if (c.kind === 'broker' && String(p.broker_id ?? '') !== String(c.value)) return false
    if (c.kind === 'country' && !low(p.destination_country).includes(low(c.value))) return false
    if (c.kind === 'skill' && !low(p.skills).includes(low(c.value))) return false
    if (c.kind === 'stage' && her.phase !== c.value) return false
    if (c.kind === 'status' && (p.status || 'pending') !== c.value) return false
    if (c.kind === 'age') { const a = ageOn(p.date_of_birth, now); if (a === null || a < c.value[0] || a > c.value[1]) return false }
    if (c.kind === 'added' && !String(p.created_at || '').startsWith(c.value)) return false
    if (c.kind === 'marital' && !low(p.marital_status).startsWith(c.value)) return false
    if (c.kind === 'religion' && !low(p.religion).includes(c.value)) return false
  }
  if (!s.terms.length) return true
  const hay = low([p.full_name, p.passport_number, p.phone_number, p.national_id, p.labor_id, her.brokerName, p.destination_country, p.skills, p.religion, p.marital_status, p.status, p.order_id].join(' '))
  const nums = [p.phone_number, p.passport_number, p.national_id, p.labor_id].map(v => String(v ?? '').replace(/\D/g, '')).filter(Boolean)
  return s.terms.every(t => hay.includes(t) || (/^\d{4,}$/.test(t) && nums.some(n => n.includes(t))))
}
