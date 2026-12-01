/**
 * wafidWorkflow.js — Wafid (GCC medical examination).
 *
 * 1. Booking  (workflow "wafid_book", one run = one background tab)
 *    Opens wafid.com/en/book-appointment, chooses the appointment location
 *    (Ethiopia → city → destination), picks the Standard Appointment that
 *    then appears, fills every candidate detail from the profile, ticks
 *    "I confirm that the information …", plays a sound — and STOPS.
 *    "Save And Continue", the SMS code and the payment are always done by a
 *    person in that tab. The run waits as "awaiting-human-save".
 *
 * 2. Status   (checkMedicalStatus) — wafid.com/en/medical-status-search:
 *    passport + nationality → Check → FIT / UNFIT / not yet.
 *
 * Wafid checks the browser with Google's invisible reCAPTCHA. Nothing here
 * touches it: the run works in the agency's own Brave like a person. If
 * Wafid ever shows a challenge, the run stops and calls a person.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { waitSign } from './pasteAll.js'
import { timed } from './stepTimes.js'
// One line per step in robots.log (ADAL_STEP_TIMES=0: off): services/stepTimes.js. The functions below are hoisted, so this can sit up here.
export const runWafidBooking = timed('Wafid', 'runWafidBooking', runWafidBooking$raw)
export const runWafidCheck = timed('Wafid', 'runWafidCheck', runWafidCheck$raw)
export const runWafidSlip = timed('Wafid', 'runWafidSlip', runWafidSlip$raw)

const BOOK_URL = 'https://wafid.com/en/book-appointment/'
const STATUS_URL = 'https://wafid.com/en/medical-status-search/'
const SLIP_URL = 'https://wafid.com/en/search-slip/'

/**
 * Its page: at once when the tab is on it already, loaded in the last 30 minutes and nothing typed in it
 * (Wafid on standby, sessionKeeper.wafidStandby), else loaded. (A result has the search's address too: only a page that
 * still has its form counts.)
 */
export async function toPage(page, url, { now = Date.now() } = {}) {
  const fresh = page.url() === url && now - (page.__adalStandbyAt || 0) < 30 * 60e3
    && await page.evaluate(() => document.readyState !== 'loading' && !!document.querySelector('form input:not([type=hidden])') && ![...document.querySelectorAll('input, textarea')].some(e => !['hidden', 'checkbox', 'radio', 'file', 'submit', 'button'].includes(e.type) && e.value && e.value !== e.defaultValue)).catch(() => false)
  if (fresh) return 'ready'
  await (await import('./steadyLoad.js')).steadyGoto(page, url, { log: (m) => console.log(`[wafid] ${m}`) })
  page.__adalStandbyAt = Date.now()
  return 'loaded'
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

function log(ctx, msg, level = 'info') {
  if (ctx?.isCancelled?.()) { const e = new Error('Cancelled by user'); e.cancelled = true; throw e }
  console.log(`[wafid] ${ctx?.runId ? `run #${ctx.runId} ` : ''}${msg}`)
  ctx?.onLog?.(level, msg)?.catch?.(() => {})
}

// Destination → Wafid's "Country Traveling To" code.
const TRAVEL = { 'saudi arabia': 'SA', saudi: 'SA', ksa: 'SA', kuwait: 'KW', qatar: 'QA', oman: 'OM', bahrain: 'BH', uae: 'UAE', 'united arab emirates': 'UAE', yemen: 'YEM', jordan: null }

/** "AMBERIYA UMER ERPA" → { first: "AMBERIYA UMER", last: "ERPA" } (passport: given names / surname). */
export function splitName(p) {
  const full = String(p.full_name || [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' ')).trim().replace(/\s+/g, ' ')
  const parts = full.split(' ')
  if (parts.length < 2) return { first: full, last: String(p.last_name || '').trim() }
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] }
}

/** +251 and 9 digits (Wafid allows 14 characters). */
export function wafidPhone(raw) {
  const d = String(raw || '').replace(/\D/g, '').replace(/^(251|0)/, '')
  return d ? `+251${d}` : ''
}

const isoDate = (v) => {
  if (!v) return ''
  const s = String(v).trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
  const d = new Date(s)
  return isNaN(d) ? '' : d.toISOString().slice(0, 10)
}

/** What the booking form gets, from the profile (and agency settings). */
export function bookingValues(profile, opts = {}) {
  const { first, last } = splitName(profile)
  const dest = String(profile.destination_country || '').trim().toLowerCase()
  const travel = dest ? TRAVEL[dest] : undefined
  const g = String(profile.gender || '').trim().toUpperCase()
  const m = String(profile.marital_status || '').trim().toUpperCase()
  return {
    country: 'ETH',
    city: opts.city || 'Addis Ababa',
    travel,
    first_name: first.toUpperCase(),
    last_name: last.toUpperCase(),
    dob: isoDate(profile.date_of_birth),
    nationality: 'Ethiopian',
    gender: g.startsWith('M') ? 'male' : g.startsWith('F') ? 'female' : '',
    marital_status: m.startsWith('MARRIED') ? 'married' : m ? 'unmarried' : '',
    passport: String(profile.passport_number || '').trim().toUpperCase().replace(/\s+/g, ''),
    passport_issue_date: isoDate(profile.passport_issue_date),
    passport_issue_place: (opts.issuePlace || 'ADDIS ABABA').toUpperCase(),
    passport_expiry_on: isoDate(profile.passport_expiry_date),
    visa_type: 'wv',
    email: opts.email || '',
    phone: wafidPhone(profile.phone_number),
    national_id: String(profile.national_id || '').trim(),
    position: opts.position || 'House Maid',
  }
}

/** Fields the booking cannot do without — said before Wafid is even opened. */
export function missingForBooking(v) {
  const need = { travel: 'destination country (Saudi Arabia, Kuwait, …)', first_name: 'name', last_name: 'surname', dob: 'date of birth', gender: 'gender', marital_status: 'marital status', passport: 'passport number', passport_issue_date: 'passport issue date', passport_expiry_on: 'passport expiry date', phone: 'phone number', email: 'agency email (Settings)' }
  return Object.entries(need).filter(([k]) => !v[k]).map(([, label]) => label)
}

async function challengeShown(page) {
  return page.evaluate(() => [...document.querySelectorAll('iframe')].some(f => /recaptcha\/api2\/bframe|recaptcha\/enterprise\/bframe/.test(f.src) && f.offsetParent !== null)).catch(() => false)
}

/**
 * Fill the booking form in this tab. Returns the worker's result:
 * { ok:true, pauseReason } when it waits for a person, { ok:false, error } else.
 */
async function runWafidBooking$raw(page, ctx) {
  const t0 = Date.now()
  const secs = () => Math.round((Date.now() - t0) / 1000)
  // Asked in the notification instead of stopping. A Musaned contract or visa
  // number means Saudi Arabia.
  const p = ctx.profile || {}
  if (!String(p.destination_country || '').trim()) {
    if (p.contract_number || p.visa_number || p.tawassut_number) {
      await ctx.db?.('profiles').where('id', ctx.profileId).update({ destination_country: 'Saudi Arabia' })
      ctx.profile = { ...p, destination_country: 'Saudi Arabia' }
    } else await ctx.askField?.('destination_country', `${ctx.profileName}: which country for Wafid?`, ['Saudi Arabia', 'Kuwait', 'Qatar', 'Oman', 'Bahrain', 'UAE'])
  }
  if (!String(ctx.profile?.marital_status || '').trim()) await ctx.askField?.('marital_status', `${ctx.profileName}: marital status?`, ['Single', 'Married', 'Divorced', 'Widowed'])
  const v = bookingValues(ctx.profile || {}, ctx.wafid || {})
  const missing = missingForBooking(v)
  if (missing.length) {
    return { ok: false, step: 'preflight', error: `Profile is missing for Wafid: ${missing.join(', ')}`, seconds: 0 }
  }

  log(ctx, `🩺 Wafid booking for ${ctx.profileName} — opening the booking page`)
  await toPage(page, BOOK_URL)
  await page.waitForSelector('#id_country', { timeout: 30000 })
  await page.waitForFunction(() => !!window.jQuery && !!window.jQuery.fn.calendar, { timeout: 30000 }).catch(() => {})
  await waitSign(page, () => document.readyState === 'complete', null, 800)   // (the page's own sign; the old wait at most)

  // 1. Appointment location → the appointment type appears.
  log(ctx, `📍 Location: Ethiopia · ${v.city} · travelling to ${v.travel}`)
  const loc = await page.evaluate((v) => {
    const $ = window.jQuery
    const pick = (sel, val) => { $(sel).val(val).trigger('change'); return $(sel).val() === val }
    if (!pick('#id_country', v.country)) return 'country'
    const city = [...document.querySelector('#id_city').options].find(o => o.text.trim().toLowerCase() === v.city.toLowerCase())
    if (!city || !pick('#id_city', city.value)) return `city "${v.city}"`
    if (!pick('#id_traveled_country', v.travel)) return 'country traveling to'
    return ''
  }, v)
  if (loc) return { ok: false, step: 'location', error: `Wafid: could not choose the ${loc}`, seconds: secs() }

  // The Standard Appointment card shows up once the location is chosen.
  try {
    await page.waitForFunction(() => {
      const r = document.querySelector('#id_appointment_type_0')
      const box = r?.closest('.ui.radio.checkbox')
      return box && box.offsetParent !== null
    }, { timeout: 30000, polling: 300 })
  } catch {
    return { ok: false, step: 'appointment-type', error: 'Wafid did not show the appointment type after the location was chosen', seconds: secs() }
  }
  const box = await page.$('#id_appointment_type_0')
  const card = box && await box.evaluateHandle(el => el.closest('.ui.radio.checkbox') || el.parentElement)
  if (card) await card.asElement().click().catch(() => {})
  await page.evaluate(() => {
    const $ = window.jQuery
    if (!$('#id_appointment_type_0').prop('checked')) $('#id_appointment_type_0').closest('.ui.radio.checkbox').checkbox?.('check')
  })
  const typeOk = await page.$eval('#id_appointment_type_0', r => r.checked).catch(() => false)
  if (!typeOk) return { ok: false, step: 'appointment-type', error: 'Wafid: could not choose the Standard Appointment', seconds: secs() }
  log(ctx, '✅ Standard Appointment chosen (medical center is assigned by Wafid)')
  await waitSign(page, () => !!document.getElementById('id_first_name')?.offsetParent, null, 600)

  // 2. Candidate information.
  log(ctx, '✍️ Filling the candidate details')
  const problems = await page.evaluate((v) => {
    const $ = window.jQuery
    const bad = []
    const text = (id, val) => {
      const el = document.getElementById(id)
      if (!el) { bad.push(id); return }
      el.focus(); $(el).val(val).trigger('input').trigger('change'); el.blur()
      if (String(el.value).trim() !== String(val).trim()) bad.push(id)
    }
    const select = (id, val) => { $('#' + id).val(val).trigger('change'); if ($('#' + id).val() !== val) bad.push(id) }
    const selectText = (id, label) => {
      const o = [...document.getElementById(id).options].find(o => o.text.trim().toLowerCase() === label.toLowerCase())
      if (!o) { bad.push(id); return }
      select(id, o.value)
    }
    const date = (id, iso) => {
      if (!iso) return
      const [y, m, d] = iso.split('-').map(Number)
      const cal = $('#' + id).closest('.ui.calendar')
      try { cal.calendar('set date', new Date(y, m - 1, d, 12), true, true) } catch {}
      if (!$('#' + id).val()) $('#' + id).val(iso).trigger('change')
      if (!$('#' + id).val()) bad.push(id)
    }
    text('id_first_name', v.first_name)
    text('id_last_name', v.last_name)
    date('id_dob', v.dob)
    selectText('id_nationality', v.nationality)
    select('id_gender', v.gender)
    select('id_marital_status', v.marital_status)
    text('id_passport', v.passport)
    text('id_confirm_passport', v.passport)
    date('id_passport_issue_date', v.passport_issue_date)
    text('id_passport_issue_place', v.passport_issue_place)
    date('id_passport_expiry_on', v.passport_expiry_on)
    select('id_visa_type', v.visa_type)
    text('id_email', v.email)
    text('id_phone', v.phone)
    if (v.national_id) text('id_national_id', v.national_id)
    if (v.position) {
      const o = [...document.getElementById('id_applied_position').options].find(o => o.text.trim().toLowerCase() === v.position.toLowerCase())
      if (o) select('id_applied_position', o.value)
    }
    // "I confirm that the information given in this form is true, complete, and accurate"
    const c = $('#id_confirm')
    if (!c.prop('checked')) { c.closest('.ui.checkbox').checkbox?.('check'); if (!c.prop('checked')) c.prop('checked', true).trigger('change') }
    if (!c.prop('checked')) bad.push('id_confirm')
    // Close any date popup left open.
    $('.ui.calendar .ui.popup').removeClass('visible').addClass('hidden')
    return bad
  }, v)

  const values = await page.evaluate(() => ({
    dob: document.getElementById('id_dob')?.value, issue: document.getElementById('id_passport_issue_date')?.value,
    expiry: document.getElementById('id_passport_expiry_on')?.value,
  })).catch(() => ({}))
  log(ctx, `📅 Dates in the form: birth ${values.dob || '—'} · issued ${values.issue || '—'} · expires ${values.expiry || '—'}`)

  if (problems.length) {
    log(ctx, `⚠ Please check these Wafid fields: ${problems.map(p => p.replace(/^id_/, '').replace(/_/g, ' ')).join(', ')}`, 'warn')
  }
  if (await challengeShown(page)) log(ctx, '⚠ Wafid shows a "I am not a robot" check — a person must answer it', 'warn')

  // Bring the Save button into view for the person — never pressed here.
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => /save and continue/i.test(x.innerText))
    b?.scrollIntoView({ block: 'center' })
  }).catch(() => {})

  await ctx.notify?.(
    `Wafid form ready — ${ctx.profileName}`,
    `Everything is filled and "I confirm…" is ticked${problems.length ? ` (check: ${problems.join(', ')})` : ''}. ` +
    'In the Wafid tab: check it, press "Save And Continue", enter the SMS code and pay. Then press Complete on the run.',
    problems.length ? 'warn' : 'info'
  )
  log(ctx, '🔔 Filled. Waiting for a person to press "Save And Continue" (never pressed by Adal Keep)')
  // Wafid's SMS code (after "Save And Continue") shows on this agency's PCs and phones (codeRouter.js); a person types it.
  if (await (await import('./codeRouter.js')).noteCodeWait(page, ctx, 'wafid', ctx.profileName)) log(ctx, '📱 Wafid\'s SMS code, when it comes to the codes phone, shows on this agency\'s PCs and phones')
  return { ok: true, pauseReason: 'awaiting-human-save', seconds: secs() }
}

/**
 * Check one passport on wafid.com/en/medical-status-search in `page`.
 * Returns { state: 'fit'|'unfit'|'pending'|'none'|'challenge'|'unknown', text }.
 */
/** Runs in the page: Wafid answered a search (its result, a message, the robot check, the slip's buttons). */
const ANSWERED = () => document.readyState === 'complete' && !!document.querySelector('.ui.segment, .card, .result, .ui.message, .errorlist, .ui.error, iframe[src*="recaptcha"][title*="challenge"], iframe[src*="hcaptcha"]')

export async function checkMedicalStatus(page, passport, nationality = 'Ethiopian') {
  await toPage(page, STATUS_URL)
  await page.waitForSelector('#id_passport', { timeout: 30000 })
  // The page asks Google for its invisible token on load; give it a moment.
  await page.waitForFunction(() => !!document.querySelector('#id_captcha')?.value, { timeout: 15000, polling: 300 }).catch(() => {})

  const filled = await page.evaluate((passport, nat) => {
    const $ = window.jQuery
    const pr = document.getElementById('id_search_variant_0')
    if (pr && !pr.checked) pr.click()
    const p = document.getElementById('id_passport')
    p.focus(); p.value = passport; p.dispatchEvent(new Event('input', { bubbles: true })); p.dispatchEvent(new Event('change', { bubbles: true }))
    const o = [...document.getElementById('id_nationality').options].find(o => o.text.trim().toLowerCase() === nat.toLowerCase())
    if (!o) return false
    if ($) $('#id_nationality').val(o.value).trigger('change'); else document.getElementById('id_nationality').value = o.value
    return true
  }, passport, nationality)
  if (!filled) return { state: 'unknown', text: `nationality "${nationality}" not in Wafid's list` }

  await Promise.all([
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => null),
    page.click('#med-status-form-submit'),
  ])
  await waitSign(page, ANSWERED, null, 1500, { min: 150 })
  if (await challengeShown(page)) return { state: 'challenge', text: 'Wafid asks "I am not a robot"' }

  const res = await page.evaluate(() => {
    const body = document.body.innerText || ''
    // The result card starts with the status (✓ FIT); errors are form messages.
    const card = [...document.querySelectorAll('.ui.segment, .card, .result, .ui.message, .errorlist, .ui.error')]
      .map(e => e.innerText.trim()).filter(Boolean)
    return { body: body.slice(0, 4000), card: card.slice(0, 6) }
  })
  const top = res.body.replace(/\s+/g, ' ')
  const scan = (res.card.join(' ') + ' ' + top).toUpperCase()
  if (/\bUNFIT\b|NOT FIT/.test(scan)) return { state: 'unfit', text: 'UNFIT' }
  if (/(^|[^A-Z])FIT\b/.test(scan) && /CANDIDATE INFORMATION|PASSPORT NO/i.test(top)) return { state: 'fit', text: 'FIT' }
  if (/NO ACTIVE APPOINTMENT|NO RECORD|NOT FOUND|NO DATA|NO RESULT|DOES NOT EXIST|INVALID/.test(scan)) return { state: 'none', text: /NO ACTIVE APPOINTMENT/.test(scan) ? 'No active appointment found' : 'no record' }
  if (/CANDIDATE INFORMATION/i.test(top)) {
    const m = top.match(/Your Medical Examinations Results.*?Check\s+(.{0,60})/i)
    return { state: 'pending', text: (m?.[1] || 'result not final yet').trim().slice(0, 120) }
  }
  return { state: 'unknown', text: (res.card[0] || top.slice(0, 160)) }
}

/**
 * The result card's PDF button → the PDF's bytes (or null). Wafid may link the
 * PDF, download it, or open it in a new tab: whichever happens is caught.
 */
export async function downloadResultPdf(page) {
  // Wafid's server sometimes writes its own warnings ("Fontconfig error …")
  // before the PDF: keep the PDF from "%PDF" on.
  const clean = (b) => {
    const i = b ? b.indexOf('%PDF') : -1
    return i >= 0 && i < 8192 && b.length - i > 100 ? b.subarray(i) : null
  }
  const btn = await page.evaluateHandle(() => {
    const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    return [...document.querySelectorAll('a, button, input[type="submit"], [role="button"]')]
      .filter(seen).find(e => /^\s*pdf\s*$/i.test(e.innerText || e.value || '')) || null
  })
  const el = btn.asElement()
  if (!el) return null
  // 1. A link: fetch it with the page's own cookies.
  // (Wafid's PDF is <a href="#" onclick="window.open('/en/appointment/…/slip/download/', '_self')">.)
  const href = await el.evaluate(e => {
    const m = (e.getAttribute('onclick') || '').match(/(?:window\.open|location(?:\.href)?\s*=)\s*\(?\s*['"]([^'"]+)['"]/)
    if (m) return new URL(m[1], location.href).href
    return (e.tagName === 'A' && e.href && !/^javascript:|#$/.test(e.href)) ? e.href : ''
  })
  if (href) {
    const b64 = await page.evaluate(async (u) => {
      try {
        const r = await fetch(u, { credentials: 'include' })
        const a = new Uint8Array(await r.arrayBuffer())
        let s = ''
        for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000))
        return btoa(s)
      } catch { return '' }
    }, href)
    const buf = b64 ? Buffer.from(b64, 'base64') : null
    if (clean(buf)) return clean(buf)
  }
  // 2. Anything else: click, then catch a PDF response, a download or a new tab.
  const browser = page.browser()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adal-wafid-'))
  const cdp = await page.createCDPSession().catch(() => null)
  await cdp?.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: dir, eventsEnabled: true }).catch(() => {})
  let got = null
  const onResponse = async (r) => {
    if (got || !/application\/pdf/i.test(r.headers()['content-type'] || '')) return
    const b = await r.buffer().catch(() => null)
    if (clean(b)) got = clean(b)
  }
  const watched = [page]
  const onTarget = async (t) => {
    if (t.opener() !== page.target()) return
    const p = await t.page().catch(() => null)
    if (!p) return
    watched.push(p)
    p.on('response', onResponse)
  }
  page.on('response', onResponse)
  browser.on('targetcreated', onTarget)
  const startUrl = page.url()
  try {
    await el.evaluate(e => { e.scrollIntoView({ block: 'center' }); e.click() })
    for (let i = 0; i < 60 && !got; i++) {
      await sleep(500)
      for (const f of fs.readdirSync(dir)) {
        const b = fs.readFileSync(path.join(dir, f))
        if (clean(b)) { got = clean(b); break }
      }
      // A new tab (or this tab) showing the PDF: read it from there.
      for (const p of watched) {
        if (got || (p === page && page.url() === startUrl)) continue
        const b64 = await p.evaluate(async () => {
          if (document.contentType !== 'application/pdf' && !/pdf/i.test(location.href)) return ''
          try {
            const a = new Uint8Array(await (await fetch(location.href, { credentials: 'include' })).arrayBuffer())
            let s = ''
            for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000))
            return btoa(s)
          } catch { return '' }
        }).catch(() => '')
        const b = b64 ? Buffer.from(b64, 'base64') : null
        if (clean(b)) got = clean(b)
      }
    }
  } finally {
    page.off('response', onResponse)
    browser.off('targetcreated', onTarget)
    for (const p of watched.slice(1)) await p.close().catch(() => {})
    await cdp?.send('Browser.setDownloadBehavior', { behavior: 'default' }).catch(() => {})
    await cdp?.detach().catch(() => {})
    fs.rmSync(dir, { recursive: true, force: true })
  }
  return got
}

/**
 * "Check Wafid result" run (wafid_check), in the run's own tab:
 * wafid.com/en/medical-status-search → passport + nationality → Check.
 * FIT / UNFIT is written on the profile (Medical · Fit / Rejected). Wafid's
 * "I am not a robot" is a person's: the run waits for them, then reads again.
 */
async function runWafidCheck$raw(page, ctx) {
  const t0 = Date.now()
  const secs = () => Math.round((Date.now() - t0) / 1000)
  const passport = String(ctx.profile?.passport_number || '').trim().toUpperCase()
  if (!passport) return { ok: false, step: 'preflight', error: 'Profile is missing the passport number', seconds: 0 }
  page.__adalAllowImages = true
  log(ctx, `🩺 Wafid result for passport ${passport}`)
  let r = await checkMedicalStatus(page, passport)
  if (r.state === 'challenge') {
    await page.bringToFront().catch(() => {})
    await ctx.notify?.(`🩺 ${ctx.profileName}: Wafid asks "I am not a robot"`, 'Answer it in the Wafid tab and press Check; Adal Keep reads the result by itself.', 'warn')
    const end = Date.now() + 5 * 60 * 1000
    while (Date.now() < end && await challengeShown(page)) await sleep(2000)
    await sleep(2500)
    r = await checkMedicalStatus(page, passport)
  }
  const said = { fit: 'FIT ✅', unfit: 'UNFIT ❌', pending: `not final yet (${r.text})`, none: r.text || 'no record', challenge: 'robot check not answered', unknown: `could not read (${r.text})` }[r.state] || r.state
  log(ctx, `Wafid says: ${said}`)
  const status = { fit: 'medical_fit', unfit: 'medical_rejected' }[r.state]
  if (status) {
    await ctx.noteProfile?.(`Wafid medical: ${r.state === 'fit' ? 'FIT' : 'UNFIT'} (passport ${passport})`, { status })
    // The result's PDF goes into her Medical Report.
    try {
      const pdf = await downloadResultPdf(page)
      if (!pdf) log(ctx, 'the result\'s PDF could not be downloaded', 'warn')
      else if (ctx.db) {
        const { savePdf } = await import('./musanedContracts.js')
        const added = await savePdf(ctx.db, ctx.profileId, 'Medical Report', pdf, `wafid-medical-${passport}.pdf`)
        log(ctx, added ? `📄 Wafid result PDF saved in Medical Report (${Math.round(pdf.length / 1024)} KB)` : '📄 the same Wafid PDF is already in Medical Report')
        // Her deadline: the medical examination date + 2 months (the battery).
        const { applyMedicalRecord } = await import('./medicalValidity.js')
        const d = await applyMedicalRecord(ctx.db, ctx.profileId, pdf).catch(() => null)
        if (d) log(ctx, `🔋 medical examination ${d.exam} → valid till ${d.until}`)
      }
    } catch (e) { log(ctx, `the result's PDF was not saved: ${e.message}`, 'warn') }
    if (r.state === 'fit' && ctx.db) {
      // FIT means she was booked: the Book card shows ✓ (whoever booked it).
      const { markBookingDone, queueWafidSlip } = await import('./wafidStatus.js')
      if (await markBookingDone(ctx.db, ctx.profileId).catch(() => false)) log(ctx, '✓ Book Wafid medical marked done (she is FIT)')
      const slip = await ctx.db('files').join('profile_fields', 'files.profile_field_id', 'profile_fields.id')
        .where({ 'profile_fields.profile_id': ctx.profileId, 'profile_fields.name': 'Appointment Slip' }).first('files.id').catch(() => null)
      if (!slip) { await queueWafidSlip(ctx.db, ctx.profileId, 'missing').catch(() => {}); log(ctx, '🧾 her appointment slip is fetched next') }
    }
    if (r.state === 'fit') await ctx.notify?.(`🩺 ${ctx.profileName}: Wafid FIT ✅`, `wafid.com shows FIT for passport ${passport}. The result PDF is in Medical Report.`)
  }
  if (r.state === 'challenge') return { ok: true, pauseReason: 'awaiting-wafid-robot', seconds: secs() }
  return { ok: true, done: true, note: said, seconds: secs() }
}

/**
 * "Appointment slip" run (wafid_slip), in the run's own tab:
 * wafid.com/en/search-slip → her passport + nationality → Search → the slip
 * pops up → its PDF button → the PDF is saved in her Appointment Slip (to print).
 * Wafid's "I am not a robot" is a person's: the run waits, then searches again.
 */
async function runWafidSlip$raw(page, ctx) {
  const t0 = Date.now()
  const secs = () => Math.round((Date.now() - t0) / 1000)
  const passport = String(ctx.profile?.passport_number || '').trim().toUpperCase()
  if (!passport) return { ok: false, step: 'preflight', error: 'Profile is missing the passport number', seconds: 0 }
  page.__adalAllowImages = true
  log(ctx, `🧾 Wafid appointment slip for passport ${passport}`)

  const search = async () => {
    await toPage(page, SLIP_URL)
    await page.waitForSelector('#id_passport', { timeout: 30000 })
    await page.waitForFunction(() => !!document.querySelector('#id_captcha')?.value, { timeout: 15000, polling: 300 }).catch(() => {})
    const filled = await page.evaluate((passport) => {
      const p = document.getElementById('id_passport')
      p.focus(); p.value = passport; p.dispatchEvent(new Event('input', { bubbles: true })); p.dispatchEvent(new Event('change', { bubbles: true }))
      const sel = document.getElementById('id_nationality')
      const o = [...sel.options].find(o => o.text.trim().toLowerCase() === 'ethiopian')
      if (!o) return false
      if (window.jQuery) window.jQuery(sel).val(o.value).trigger('change'); else { sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })) }
      return true
    }, passport)
    if (!filled) throw new Error('"Ethiopian" is not in Wafid\'s nationality list')
    const btn = await page.evaluateHandle(() => [...document.querySelectorAll('form button[type="submit"]')].find(b => /search/i.test(b.innerText)))
    if (!btn.asElement()) throw new Error('Wafid\'s Search button was not found')
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => null),
      btn.asElement().click(),
    ])
    await waitSign(page, ANSWERED, null, 1500, { min: 150 })
  }
  // The slip pops up with Close / PDF / Print at its bottom.
  const slipShown = () => page.waitForFunction(() => [...document.querySelectorAll('a, button')]
    .some(b => /^\s*pdf\s*$/i.test(b.innerText || '') && b.getBoundingClientRect().width > 0), { timeout: 20000, polling: 500 }).then(() => true).catch(() => false)

  await search()
  // Wafid's robot check (rare here): the run never calls anyone for the slip —
  // it tries once more a little later, then leaves it for the next try.
  if (await challengeShown(page)) {
    log(ctx, 'Wafid asks "I am not a robot" — trying again in a moment', 'warn')
    await sleep(20000)
    await search()
  }
  let shown = await slipShown()
  if (!shown && !(await challengeShown(page))) { await search(); shown = await slipShown() }
  if (!shown) {
    if (await challengeShown(page)) return { ok: true, pauseReason: 'awaiting-wafid-robot', seconds: secs() }
    const said = await page.evaluate(() => (document.querySelector('.errorlist, .ui.error, .ui.message, .error')?.innerText || '').trim().slice(0, 160)).catch(() => '')
    return { ok: false, step: 'search', error: `Wafid showed no appointment slip for passport ${passport}${said ? ` (${said})` : ''}`, seconds: secs() }
  }
  log(ctx, '✓ the appointment slip popped up — pressing PDF')
  const pdf = await downloadResultPdf(page)
  if (!pdf) return { ok: false, step: 'pdf', error: 'The slip\'s PDF could not be downloaded', seconds: secs() }
  const { savePdf } = await import('./musanedContracts.js')
  const added = await savePdf(ctx.db, ctx.profileId, 'Appointment Slip', pdf, `wafid-slip-${passport}.pdf`)
  // No call: the slip simply appears in her profile, ready to print.
  log(ctx, added ? `📄 appointment slip saved (${Math.round(pdf.length / 1024)} KB) — ready to print` : '📄 the same slip is already in Appointment Slip')
  return { ok: true, done: true, note: 'slip saved', seconds: secs() }
}
