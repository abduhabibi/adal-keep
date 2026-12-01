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

## Phone app 2.02 (103) — 2026-12-01
- **Scan screen** (`CameraShot`): on an upright phone a tall 3:4 frame fills the screen, with corner marks and "Fit the whole page inside the frame · tap the white button" (only where the frame guide is on, e.g. the passport); one tap on the shutter, the shot shows at once with Retake / ✓ Use photo and a ✕ at the top. localStorage `adal-off` = `scanscreen` brings the old frame back.
- **✕ on the photo preview** (`FieldCard` full-screen preview): it sat under the phone's status bar; it now has the safe-area gap and a 44 px round button.
- **Crop for her Photo on the phone**: a picture chosen or taken for the Photo slot is framed 3:4 first (`FullBodyCropper`, the picture's own pixels, "Keep the photo as it is" is there); off: `adal-off` = `phonecrop`. The AI still never places Photo or Full Body Photo.
- **Live edits PC ↔ phone**: the path was already: every API write → `pushSoon` → online copy within a second + live `changed`; phone writes run as API calls on the PC, so they take the same road. The gaps: changes made INSIDE the PC (robots, the chosen check, the AI reading a file, downloads) waited for the minute's sweep; deletes did not refresh the trash list. Fixed: `services/liveChanges.js` watches the database's own writes to profiles / profile_fields / files (a write on one profile refreshes her answers, others the lists), deletes push `/trash`. Off: `ADAL_LIVE_CHANGES=0`. Tested with a real database (`tests/liveChanges.test.js`); the phone's reaction to the live `changed` message was not re-tested on the emulator.
