/**
 * pagesInfo.js — which pages a PC serves, and the lists the pages should not carry inside their code (2026-11-30).
 *
 * Why: the phone app has its pages BUILT INTO the APK (adal-phone www, version 2.00 = 101); only a new APK changes them, so a list that lived
 * in the page code (the experience countries, Beirut and Lebanon of 563d872a) never reached phones. A list the PC hands out
 * (GET /api/experience-countries) reaches every page that asks for it — a Companion window, the PC, a phone whose app reads it — without
 * a new build. GET /api/pages-version says which build a PC serves (the main script's hash in its index.html), so a window or the
 * Settings page can tell "these pages are older than the PC's". ADAL_LIVE_LISTS=0: both say "off" and pages use their own lists.
 */
import fs from 'fs'
import path from 'path'

export const liveListsOn = () => process.env.ADAL_LIVE_LISTS !== '0'

/** The experience countries, A→Z (profile form: Musaned's Experience field). Add a country here: every page that asks has it at once. */
export const EXPERIENCE_COUNTRIES = ['Bahrain', 'Beirut', 'Jordan', 'Kuwait', 'Lebanon', 'Oman', 'Qatar', 'Saudi Arabia', 'United Arab Emirates']

export function pagesVersion(dir) {
  try {
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
    const main = /assets\/(index-[\w-]+\.js)/.exec(html)?.[1] || ''
    return { build: main.replace(/^index-|\.js$/g, ''), built_at: fs.statSync(path.join(dir, 'index.html')).mtime.toISOString() }
  } catch { return { build: '', built_at: null } }
}
