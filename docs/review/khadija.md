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

---

# 2026-12-03 — "add everything, test every one" (#14 #15 #16 #37 #38 #39)

Branch `claude/khadija-features` from `origin/release-1202c` (c19b787a). Every part has its own off switch; nothing in Maryam's profile steps or expiry was touched. Tests run: 49 of 49 pass (the new ones below, plus `staffRoles`, `languages`, `languages1202`). Seen in a browser on a throwaway server (scratchpad copy of this PC's database, my routes real, stand-in answers for the rest; nothing reached the live app or any outside service).

| # | What | Commit | Off | Tested |
|---|---|---|---|---|
| 14 | **Money per girl**: costs (broker commission, medical fee, Musaned fee, other — kinds renamed/added/put away), received from the agent, profit per currency, on her page. New role toggle "see money" (Admin always; Office and Data entry not until switched on). The PC checks every call; lines put away, never wiped; text ids so PCs never clash; migration 075. | 2e740fca | `ADAL_MONEY=0` (no routes, no toggle) · `?adal_off=money` | `money.test.js` (6); `staffRoles.test.js` updated for the toggle; in the browser: 2,500 cost + 9,000 received → profit 6,500 ETB |
| 15 | **Reports page**: girls reaching each stage month by month (registered, on Musaned, chosen, medical, Tasheer), by broker, by agent (the office that chose her), average days per step, money totals only for a role that may. Plain bars, Print (only the report), Excel (one sheet each). | ae198e8d, c6cdd942, 615501c5 | `ADAL_REPORTS=0` · `?adal_off=reports` | `reportsExcel.test.js`; in the browser on 362 real girls |
| 16 | **Excel**: "Excel" saves the Profiles list as it is shown; "Import from Excel" (.xlsx or .csv, headings in English/Amharic/Arabic) shows every line checked — missing name/passport, bad date, the same passport here already or twice in the file — and saves nothing until "Add N girls"; the confirm checks again. The .xlsx is written and read with Node's zlib only (no new package). | ae198e8d, c6cdd942 | `ADAL_EXCEL=0` · `?adal_off=excel` | `xlsx.test.js`, `reportsExcel.test.js`; LibreOffice opens what it writes and it reads what LibreOffice saves; in the browser: 3 lines → 1 added, duplicate and no-passport left out, phone 0 restored, broker matched |
| 37 | **Search everything** (Ctrl+K on any page): girls by name/passport/labour ID/phone, WhatsApp agents, offices that chose girls, brokers, employees; arrows, Enter, Esc. Off: Ctrl+K goes to the profiles pad as before. | 90540367 | `ADAL_SEARCH_ALL=0` · `?adal_off=searchall` | `searchAll.test.js`; in the browser |
| 38 | **"?" help** in the top bar: 3–5 plain lines for each of 17 pages in English, Amharic, Arabic (right to left). | 90540367 | `?adal_off=pagehelp` | `helpWhatsNew.test.js` (every page, 3–5 lines, right script); in the browser in Arabic |
| 39 | **What's new**: the release carries `adal-keep-backend/src/whats-new.json`; the window shows it once per new note, in the person's language. | 90540367 | `ADAL_WHATS_NEW=0` · `?adal_off=whatsnew` | `helpWhatsNew.test.js` (id changes with the file, broken file shows nothing, src/ is shipped); in the browser |
| — | The new pages' 60 labels in Amharic and Arabic. | 615501c5 | `?adal_off=labels1203` | `languages1203.test.js` |

Left, and why:
- **Reports: "On Musaned" dates** come only from finished "add candidate" runs (24 girls on this PC), so "On Musaned → Chosen" days rest on 2 girls. The profiles keep no date for an earlier, hand-made Musaned entry. Medical and Tasheer are empty here because no girl has those dates yet.
- **"Export any list"** is on Profiles and Reports. Other lists (brokers, trash, run history, WhatsApp sent) take the same `<ExcelButton>` in one line each; I didn't add them, because other helpers are in those files today.
- **Arabic and Amharic** for the reports' built sentences ("363 girls in all", "Registered → On Musaned") still show in English.
- **What's new** text must be written for each release in `src/whats-new.json`; it now describes this release.
- Not seen on a phone or on Windows.
