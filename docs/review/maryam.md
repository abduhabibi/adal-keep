# Profile workflow review — Maryam (2026-12-02)

Area: new profile → passport read → photos → CV → Musaned → Selected → Wafid → Robots tab, and the dashboard.
Branch review-maryam (from release-1202b 2bc57e88). Every change behind its own switch.

| # | Finding | Why it matters | State |
|---|---------|----------------|-------|
| 1 | No warning when her passport is expired or has under 6 months left | A visa needs 6 months; found out only at Musaned/Enjaz, after days of work | **Fixed** — red/amber line on her page and on the form read from the passport (ADAL_PROFILE_CHECKS=0, ?adal_off=passportwarn) |
| 2 | No age check | A girl under 21 or over 45 goes through every step before anyone notices | **Fixed** — "She is 20 — check her age" (a check, nothing blocked; same switches) |
| 3 | The form typed by hand (no passport scan) never says the passport is already in another profile | Two profiles of one girl: double Musaned, double fees | **Fixed** — under the passport box, with a link (?adal_off=dupwarn) |
| 4 | No way to list the girls whose passports run out first | Renewals must start months before | **Fixed** — sort "Passport expires soonest" (?adal_off=expirysort) |
| 5 | Profiles list empty because of a search/filter/status/agent: the empty box says "clear the filters" but offers only "Create profile" | A person thinks the girls are gone; the search box and the status in the address are not cleared by "Clear filters" | **Fixed** — "Show all profiles" clears search, filters, stage, status and agent (?adal_off=emptyclear) |
| 6 | A loading toast ("Musaned: checking her profile…", "…: starting…", "Sending to …") stays for ever when its call never answers | A box that never goes is the "notice that doesn't clear" the owner sees | **Fixed** — any loading toast with no duration of its own goes after 3 min; the X's waitToast and the crop keep theirs (?adal_off=toastlimit) |
| 7 | The Profiles cards do not show a passport or age problem | The list is where a person picks the next girl to work on | **Fixed** — "⛔ Passport expired" / "⚠️ Passport running out" / "⚠️ Check her age" on her card (the light list now carries passport_expiry_date while ADAL_PROFILE_CHECKS is on; ?adal_off=passportwarn). A PC's kept list gets the date as rows change, or on the next whole load |
| 8 | The Musaned step pop-up waited up to 8 s for the PC, its button stayed "…", no AI actions on the Musaned stage | The owner: "I can't see the AI action … sometimes it really forgets" | **Fixed earlier today** (owner-fixes-1202, in release-1202b; ADAL_FAST_STEP=0) |
| 9 | "✓ passport read — finish the profile" and "already has a profile" never went away | Notices that do not clear | **Fixed earlier today** (owner-fixes-1202; ADAL_DISMISS_NOTICE=0) |
| 10 | Quick search by passport, name, labour ID | — | **Already there** (the search box and the side search); nothing changed |
| 11 | Counts per tab, the next step on every card | — | **Already there** (five tabs with counts, "CV next" / NOW_TEXT on each card); nothing changed |
| 12 | Bulk actions, print, export | — | **Already there** (selection bar: Excel/other formats, Print embassy, Tasheer, insurance); nothing changed |
| 13 | Trash and restore | — | **Already there** (Trash page); nothing changed |
| 14 | Required fields before a step | — | **Already there** for Musaned (NeedsFill asks what is missing, then starts); left for other steps — each robot's own precheck says what is lacking |
| 15 | Sort by time waiting in her stage | Who waits longest should be done first | **Left** — the stage's start time is not kept per girl (only the journey's states); "Recent ↑" (oldest updated first) is the nearest; needs a stage-entered time on the server, too big for today |
| 16 | The dashboard has no numbers | — | **Left on purpose** — written "calm: no counts" by an earlier owner request (DashboardPage.jsx); the tabs carry the counts |
| 17 | Slow pages | — | **Not measured today** — the profile page took ~2 s and the list ~2 s cold in the headless check, no network; nothing changed |

Checked headless, no network (scratch copy, fresh database): passport/age on cards, her page and the form; the same passport on the hand-typed form; the passport sort; "Show all profiles" on an empty search — all PASS; with ADAL_PROFILE_CHECKS=0 none of them shows (PASS). Test: adal-keep-backend/tests/profileChecks.test.js (3/3).

## Girl tracker (the owner, 2026-12-03: "add everything, test every one") — branch girl-tracker

Server: services/girlTracker.js + migration 075 (tables of their own: girl_stage_times, girl_info, girl_calls; copied between PCs like any new table with an id). Window: components/GirlPanel.jsx (her page, each part folded), lib/stageTimes.js (list), components/GirlSettingsCard.jsx (Settings → Steps & documents), lib/girlWords.js (English, Amharic, Arabic).

| # | What | Why | State · switch |
|---|------|-----|----------------|
| 10 | When each step starts, for every girl; "Waiting longest" sort; "⛔ Stuck in Musaned 12 days" on her card and page past the days set per step in Settings (CV 3, Musaned 5, waiting 14 … to start) | Who waits longest is done first; nobody is forgotten in a step | **Done, tested** · ADAL_STAGE_TIMES=0. Her step is worked out by the window (lib/phase.js) and told to the PC, which keeps when it first saw each new one: a girl's time starts the first time a list showing her is opened after this version (no history before it) |
| 11 | After Wafid: visa, contract, ticket, flight, arrival (dates); then "Follow-up · Day 20 of 90" with calls logged (what was said, who, when) | Her journey does not end at Wafid; the 90 days after arrival are the agency's duty | **Done, tested** · ADAL_AFTER_WAFID=0. Kept by hand (the robots' own LMIS/EPRO/visa steps are unchanged) |
| 12 | Dates that run out: Wafid result, visa, COC, training — red when ended, amber within 30 days, on her page and her card | Same as the passport: found before a portal refuses her | **Done, tested** · ADAL_EXPIRIES=0. Each is the day it ends, typed by a person |
| 13 | Documents per country (Saudi Arabia, UAE, Jordan, Kuwait, Qatar, Oman, Bahrain, Lebanon), editable and addable in Settings; her page: "Documents for Saudi Arabia · Still needs 11", ticks; a document box of hers with a file is ticked by itself | What each girl still needs, at a glance | **Done, tested** · ADAL_COUNTRY_DOCS=0. The starting lists are a sensible default for the agency to correct, not a legal list |
| 18 | The same girl by name (any order, any case) + date of birth (any way written), on her page and on the form read from a passport | Two profiles of one girl with two passports (a renewed passport) were not caught by the passport check | **Done, tested** · ADAL_DUP_NAME_DOB=0. The hand-typed form has no birth-date box, so there it shows once her page has the date |
| 19 | Her family contact (name, relation, phone) and consent (tick, date, note); "No family consent yet" until ticked | Who to call, and proof the family agreed | **Done, tested** · ADAL_FAMILY=0 |
| — | Found while testing: a typed box in the tracker was wiped when another box saved (the panel redrew) | Lost typing | **Fixed** before commit (each box its own component) |

Tests: adal-keep-backend/tests/girlTracker.test.js (7/7: every part on, and each switched off) and tests/girlDates.test.js (3/3). Headless, no network, fresh database (notes folder review-maryam/gt-e2e.mjs): 23/23 with every part on — cards, sort, her page (stuck, documents ticked and kept, family and consent kept, COC amber, follow-up day 20 of 90, a call logged), Amharic and Arabic words, the same girl, Settings (days and a country's list saved, a girl no longer stuck after the days were raised) — and 6/6 with every part off (nothing shows). Left: the stage times are not filled in backwards for girls before this version; the dashboard still shows no counts (an earlier owner request).

**2026-12-03, the owner:** "remove family consent stuff. remove all things you added in the screenshot, including steps, and just show the steps through the curved lines as you did before" → her page's five panels (Steps, After Wafid, Dates, Documents, Family) are hidden; no family or consent anywhere (they were only in that panel; the form's older data-consent tick was already gone since 2026-11-23, nothing in print). Her steps show only through the curved-line journey. Kept: the data tables and routes (nothing deleted), the passport/age lines, the same-girl line and the card lines. Back with ADAL_GIRL_PANEL=1. Checked headless: 7/7 hidden (no panel, no family/consent, journey curves there, warnings and cards kept, data kept); 23/23 with ADAL_GIRL_PANEL=1.
