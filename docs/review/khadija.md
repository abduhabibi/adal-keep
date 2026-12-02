# Review 2026-12-02 — speed, look and languages (Khadija)

Branch `claude/review-khadija` from `origin/release-1202b` (2bc57e88). One line per finding: what · why it matters · fixed or left, and why.

## Fixed (each behind its own off switch, pushed with ADAL_NO_PUBLISH=1)
- **75 labels missing in Amharic and Arabic** on the daily pages (WhatsApp send/sent/chats/link and the new By agent list, Profiles, her page and form, the status board, Settings, the window's banners) · an Amharic or Arabic office saw English there · **fixed** in `lib/i18n/labels-1202.js`; an earlier label of the same English still wins (275ab1b4; test `languages1202.test.js`; off `?adal_off=labels1202`).
- **Arabic right-to-left had fallen 12 rules behind** (`left-4`, `pl-4`, `pr-4`, `pr-6`, `mr-auto`, `float-right`, `border-r-4`, `md:ml-2` …) · those parts stayed on the English side in Arabic · **fixed**: rtl.css made again, the build now makes it first (`npm prebuild`), and `gen-rtl --check` fails a test when it falls behind again (cd5e445b; test `rtlFresh.test.js`; off `ADAL_RTL_GEN=0`).
- **Seven ✕ close buttons had no name** (WhatsApp send box, selection bar, Add from Musaned, WhatsApp notice, chat ×2) · a screen reader said nothing and there was no hover tip · **fixed** in one place for every page: aria-label/title "Close", translated by the language layer (a2264aad; test `iconLabels.test.js`; off `?adal_off=iconlabels`).
- **The same success toast stacked** ("Saved" twice = two boxes) · noise, and it looks broken · **fixed**: one box per text, as errors already were; loading boxes untouched (3c393513; test `toastOnceOk.test.js`; off `?adal_off=toastonce-ok`).

## Checked, nothing to fix
- **Database indexes** · a read-only copy of this PC's database (362 profiles, 8,025 fields, 1,408 files, 10,088 sync docs, 102k sync log rows): every hot column is indexed already (profile_fields (profile_id, name), files (profile_field_id), automation_queue (profile_id, workflow_id), profile_days, audit_log, sync_log, sync_docs) · no new index needed.
- **Big lists** · Profiles is paged at 100; Trash is capped at 1,000; run history and the WhatsApp CV log are asked a page at a time · fine at 360+ profiles.
- **Main loads hide errors?** · Trash, WhatsApp sent, Tasks, run history and the LMIS accounts show an error or an empty state; the silent `.catch(() => {})` calls are background refreshes · fine.
- **Duplicate error toasts** · handled since 2026-11-23 (`toastOnce.js`); every toast already closes by itself with an X (`toastCap.jsx`).
- **Keyboard focus** · one visible focus ring for buttons, links, tabs and fields (`index.css`) · fine.
- **Narrow widths** · the wide pop-ups use `w-[96vw] max-w-…`; the tray goes full width on touch · fine.

## Left, and why
- **Console errors per page** · Adal Keep isn't running on this PC (only Adal Robots on :4010), and I didn't start it against real accounts · left for the integration run: open each page once and read the console.
- **Mobile screenshots** · same reason: the code was checked, but nothing was seen on a phone.
- **Remaining Arabic gaps** on less-used pages (EPRO designs, CV template editor, intro wizard, chat ~19 labels) · lower traffic, and today is the last day · a next pass: the same file and test.
- **One button style** · buttons are inline Tailwind on every page (emerald/teal/slate variants); one shared style means touching almost every file that 6 other helpers are editing today · left, so nothing that works breaks.
