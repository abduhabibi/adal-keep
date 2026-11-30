# Why the phone still shows the old country list (2026-11-30)

**Where the phone app's pages come from:** from the APK itself. `adal-phone` is a Capacitor app; its pages (`www`, built by
`vite build --mode phone`) are inside the APK and served at `http://localhost`. There is no service worker. What comes over the line is DATA:
Supabase's online copy, and the PC live while it is on (`connect.js`: "working through Supabase only"). It is not the PC's pages over the
Wi-Fi, not an online page relay, and not a cache on the phone: the code is simply the code of the APK. A Companion window is different:
its pages come from its own installed copy (127.0.0.1:47801), or from Main's when Main answers — RPFQ8LN was on 45c7910 until updated.

**Why it is old:** phone app 2.00 (versionCode 101) was built 23 Nov; the country list is a constant in the page code
(`ProfileFormPage.jsx`, `regions.js`), changed 30 Nov (563d872a). Nothing on the PC side can change code inside an installed APK. New
pages reach a phone only as a new APK (`build-apk.sh`, shipped through Supabase `adal-updates/phone`: the red "Update available" button) = a release step.

**What is built here (`ADAL_LIVE_LISTS=0` off, no publish):**
- `GET /api/experience-countries` — the PC hands the list out; the profile form merges it into its own list. Next time a country is added
  it is added in `services/pagesInfo.js` and every page that asks has it at once (PC window, Companion, a phone whose app reads it).
- `GET /api/pages-version` — which build of the pages this PC serves (the main script's hash), for a window/Settings to compare.
**With the 2.00 APK this changes nothing on the phone:** its bundled form does not ask for the list. It takes ONE new APK (a release step,
the CEO decides) after which lists like this one never need an APK again. Until then the phone shows what its APK was built with.
Companions: update them (the new pages come with the PC update) — the form there asks the PC, and Main must be on the new build.
