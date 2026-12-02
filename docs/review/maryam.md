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
