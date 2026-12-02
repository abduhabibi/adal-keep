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
