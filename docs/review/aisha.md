# Production review: PCs, sync, updates, data safety (Aisha, 2026-12-02)

Branch `aisha-review`, built on `release-1202b` (2bc57e88). Every change has its own off switch. I ran only my own
tests and the related ones, as asked; the full gate runs at integration.

| # | Finding | Why it matters | Status |
|---|---|---|---|
| 1 | **"database is locked"** (Yusra's server.log). One server holds two connections to one database file: the app's and the copying's. Adal Robots holds more. A catch-up applied up to 10,000 changes in one write, which held the database longer than the app's 8 s of waiting | An edit or an upload failed with "database is locked" and was lost | **Fixed** `6ce4057c`. Each connection waits up to 30 s. A single statement outside a transaction is tried 4 more times. The copying writes in pieces of 400, sorted so a power cut between pieces loses nothing. Off: `ADAL_DB_STEADY=0`. Tests: `dbSteady.test.js` and the existing sync tests |
| 2 | **A dropped update copy over the office network started again from zero** (`peerUpdate.js`). Each piece was read whole into memory, a fresh temporary folder was used each time, and a failure blocked the release for 30 min. The 114 MB copy to DESKTOP-1ACAO6S over its Wi-Fi stick never got across | Updates never reach the PC with the weak line | **Fixed** `943371ec`. A dropped piece continues from where it stopped (Range into `.part`), with 6 tries and growing pauses. A minute with no bytes counts as dropped. Pieces are kept until installed, the next try comes after 5 min, and kept pieces are cleaned after 2 days. Off: `ADAL_LAN_RESUME=0`. Test: `lanResume.test.js` (two drops, a hanging line, going on at the next look) |
| 3 | Updates from Supabase over the internet | — | **Already safe**: `updateChannel.rangedDownload` resumes. The other direction (that PC to the Companions, `lanupdate.go`) already resumes too |
| 4 | **A power cut or full disk while a state file is written** could leave `main-pc.json` or `backup-state.json` empty | `main-pc.json` empty: a Companion starts as a new first PC of its own. `backup-state.json` empty: every document goes to Telegram again over the slow line | **Fixed** `e6500275`. Written whole or not at all (tmp + fsync + rename); the previous version is kept as `.bak` and read when the file is empty or broken. Off: `ADAL_SAFE_FILES=0`. Test: `safeFile.test.js`. `sync-id.json` and the tower flags were already written this way; the vault key is never overwritten (`wx`) |
| 5 | **Lost edits**: when the same field (a phone number, say) changed on two PCs before they copied, the newer change won and the other vanished without a trace | Someone's work disappears, and nobody can find it | **Fixed** `c46c14c2`. The newer change still wins; the other is kept in `sync_conflicts` (kind `field`, both values with their times) for profiles, their fields and brokers. Off: `ADAL_KEEP_LOSERS=0`. Test: `syncLosers.test.js` and 35 sync tests |
| 6 | **The health self-check** covered disk, database and freezes, but not copying that had stopped, backups that had stopped, or a database that stays busy | A PC that has not copied for days, or has no backup, looks fine until something is lost | **Fixed** `4ba51a32`. One plain line each in the notification bar (and Admin's PC health): "Yusra's PC has not copied with this PC since 30 hours ago…", "No backup to Telegram since 3 days ago…", "The database was too busy 2 times in the last hour…". Off: `ADAL_HEALTH_MORE=0`. Test: `healthMore.test.js` |
| 7 | Every PC working on its own copy, with no "work on this PC" question and no reload loop | The owner's request | **Done earlier** in `aisha-own-copy` (already in `release-1202b`) |
| 8 | Backup to Telegram and restore onto a new PC | — | **Already tested** end to end by `scripts/test-backup-restore.mjs` in the quick gate (passed today) |
| 9 | Power cut during database writes | — | **Already safe**: WAL with `synchronous = NORMAL` can lose at most the last moment's writes and never damages the file. A daily `PRAGMA quick_check` shows a plain line if it finds a problem |
| 10 | **Kept field conflicts have no screen** (only `GET /sync/conflicts` and a count) | A person cannot yet see the other value and pick it | **Left**: a UI is a separate piece of work. Nothing is lost: both values are in the database |
| 11 | **The real office PCs were not read** (SSH to 192.168.1.15 and .6 was refused by my permission check) | I could not confirm on the real PCs that these were the causes | **Left**: confirm after installing. Look for `[db] locked by another writer: tried again` and `[peer-update] copy dropped … going on` in the server logs |
| 12 | Companions copy only while Adal Keep is open (they don't start with Windows, by the owner's rule) | A PC left closed for days catches up only when it is opened | **Left** (the owner's rule). The new health line (#6) now says it in plain words |
| 13 | Install, uninstall and crash recovery | — | **Reviewed, not changed**: uninstall keeps the data and the chat sign-in (`ec7a0e89`); the watchdog restarts a frozen server; the restored database is swapped in at start. I found nothing more in my area without trying it on a real Windows PC |
| 14 | A PC whose clock is hours wrong decides which of two edits counts as newer | A wrong pick between two edits | **Left**, but no longer a loss: since #5 the other edit is kept |

# Supabase under 1 GB, updates straight from Supabase, PCs reachable from anywhere (Aisha, 2026-12-03)

Branch `aisha-supabase-trim` (from `release-1202c` c19b787a). Every change has its own off switch. Nothing was published.

## Supabase size, measured 2026-12-03 (Storage API with the service key; the dashboard was not signed in)
| Bucket | Files | Size | What |
|---|---|---|---|
| `adal-updates` | 170 | 1,139.1 MB | updates. **969.0 MB of it is no longer needed** (below) |
| `keep` | 4,701 | 795.2 MB | agencies' documents, photos and backups (see B) |
| `adal-install` | 11 | 359.3 MB | the website's no-USB installer (browser, modules, node, app); step 6 of publish-update uploads it again with each release |
| `chat` | 14 | 29.9 MB | chat pictures (all from one test agency, 8c74b089) |
| **Total storage** | | **2,323.5 MB** | |

Database: I could not get sizes in bytes without the SQL editor, so these are row counts. `keep_meta` 34,448 rows: 25,551 are the agencies' profiles and 4,080 are CV "readiness" rows (one per profile). `keep_changes` 330, `members` 55, `keep_devices` 41. Every other table is under 30 rows. The PC beats are one row per PC, overwritten each time, so they don't grow.

**After:** unchanged so far. My permission check refused the deletion (see A); nothing was deleted.
- If A is removed: 1,354.5 MB.
- If A and B1–B3 are removed: about 971 MB, under 1 GB, with no agency in use touched.

### A. Allowed by you, refused by my permission check: old update files (135 files, 969.0 MB)
The full list is in `docs/review/aisha-supabase-delete.txt`. It contains only older programs, online pages, patches and release files under `adal-updates/{release,programs,online}/` that neither the newest release in Supabase (ce98582) nor its way back (af78da3) names:
- 38 older `adal-companion.exe`: 372.9 MB
- 46 older online pages: 322.3 MB
- 21 older `AdalKeep.exe`: 196.2 MB
- 3 older `adal-agent.exe`: 43.6 MB
- patches: 34.0 MB
- one older release file: 0.1 MB

To remove them, run the publish script once with this branch (step 5 now removes them, see C2), or let me run the deletion after you allow it.

### B. Agency data: send me a yes for each before anything goes
| # | What | Size | Why it looks unneeded |
|---|---|---|---|
| B1 | `keep/d09a3758…`: 629 documents, profiles 1–163 | 289.3 MB | Its agency row no longer exists, and nothing was added after 27 Oct. Looks like the first Nuzla account's copy, from before the current one (22d73fd8) |
| B2 | `keep/e73bcc56…` (old "Nuzla", last seen 29 Oct, 79 files) and `keep/c5f0b31e…` (old "Nuzla", last seen 18 Nov, 19 files), plus their 229 + 992 `keep_meta` rows | 42.3 + 14.1 MB | Earlier accounts of the same agency. The current one is 22d73fd8 "Nuzla · branch PC 806026" |
| B3 | Test agency 8c74b089 (last seen 23 Nov): `keep` 11 files 7.8 MB, `chat` 14 files 29.9 MB, 11,797 `keep_meta` rows | 37.7 MB | A test agency no longer in use |
| B4 | Test agency e6bec8d3 (last seen 7 Nov): 10,408 `keep_meta` rows (no files) | rows only | A test agency no longer in use |
| B5 | Small leftovers: agencies 704dc494 "test", 283236d2 / ac245fa3 "Adal Keep agency", ecc673ce "Nuzla", d69b3c17 "Nuzla"; one `keep_meta` row of 525c5057 (no agency) | rows only | Tests and old accounts |
| — | **Stays**: 22d73fd8 Nuzla (348 MB, in use), 2518a6e4 Test agency (94 MB, seen today), db6021de UIV Test Agency | | in use |

## What was built
| Commit | What | Off switch | Test |
|---|---|---|---|
| `96269f5d` | `keep_trim_old()`: removes changes the PCs already took in, answered or late Admin calls (their answers can be pictures), decided join requests and typing marks older than 14 days. It never touches profiles, documents, backups, agencies, devices or users. Runs every night by pg_cron when it's there (`keep-trim.sql`) | `cron.unschedule('keep-trim-old')` | `keepTrimSql.test.js` (local Postgres) |
| `f7e07222` | Adal Keep Admin calls it once a day too (for when there is no pg_cron) | `ADAL_ADMIN_TRIM=0` | — |
| `177cab38` | **C2. publish-update removes what each release replaces**: everything under release/, programs/ and online/ that neither the new release nor the one before names. One way back is kept; phone/, licenses/ and billing/ are never touched. (Before, only release archives beyond the newest 3 were removed, so programs, pages and patches piled up to 969 MB) | `ADAL_TRIM_OLD=0` | `releaseTrim.test.js` |
| `69a01061` | **Updates install when nobody works**: at night (01–05) by themselves, or by day once nobody has typed or saved for 10 minutes. The 10-minute rule for robot runs stays | `ADAL_UPDATE_QUIET=0` | `quietInstall.test.js`, update tests |
| `de8df1a9` | **Yusra's own copy updates without DESKTOP-1ACAO6S**: its server takes its files from the signed release archive the Companion already fetched from Supabase (resumable), each checked against the signed manifest. It follows at once after an update from Supabase; the other PC is used only for what the archive lacks | `ADAL_SERVER_FROM_CLOUD=0` | `cloudserver_test.go` (the other PC gives nothing; a file not as signed is refused) and the existing update tests |
| `da74af0e` | **Tower for every PC**: each PC's beat (version, disk, health in plain words, update state) goes to Admin, and Adal's signed commands (update now, self check, collect logs…) run, for every agency, not only the test one | `ADAL_TOWER_EVERYONE=0`, `ADAL_TOWER_HEALTH=0` (`ADAL_TOWER=0` still turns it all off) | `tower.test.js` |
| `1108e606` | **Monthly restore test**: once in 30 days the backup check downloads, unlocks and unpacks 3 document sets from the whole history and checks every document comes back whole. The result goes to Admin | `ADAL_DEEP_RESTORE=0` | `restoreDeep.test.js` |
| `aa70a6b3` | Admin: Fleet shows each PC's health lines and update state (version, newest, waiting for a quiet moment, error); each agency's Backups shows the read-back check and the monthly restore test | — | `adal-admin/tests/towerHealth.test.mjs` |

## What the PCs on 7d9c15e (DESKTOP-1ACAO6S, Yusra's PC) will do with the next release published to Supabase
Supabase's `latest.json` still says **ce98582 (24 Nov)**, which is older than 7d9c15e, so today they find nothing new. Once a newer release is published:
- **DESKTOP-1ACAO6S** (its own install):
  - Its server looks at Supabase every 15 minutes using its own online account, and accepts only a release signed with update-signing.pem's key and newer than its own.
  - It downloads the release over its own internet in resumable Range pieces, so a drop continues where it stopped.
  - It installs as soon as no robot run is working or waiting (it waits at most 10 minutes for runs), then restarts. A new version that misbehaves goes back by itself.
  - Its old code does not wait for the night or for "nobody typing". That starts with the release that carries `69a01061`.
- **Yusra's PC** (DESKTOP-10RD4GN):
  - `adal-companion.exe` reads Supabase itself, signed and resumable, and installs its programs and online pages.
  - On 7d9c15e, **the server of its own copy comes only from DESKTOP-1ACAO6S over the office network**, after that PC has installed the release. With that PC off or not updated, Yusra's own copy keeps the old server.
  - From the release that carries `de8df1a9`, it takes the server straight from the archive Supabase gave it.

## Left
- Run `keep-trim.sql` once in the SQL editor (and `keep-phone-staff.sql`, `keep-branch-share.sql`, `keep-login-tries.sql` if not done yet).
- A (old update files): waiting for the permission to delete, or for the next publish with this branch.
- B (agency data): waiting for your yes, item by item.
- `adal-install` (359 MB) stays: the website download needs it, and publishing uploads it again.
- The Companion test `TestHeadlessRobotBrowserRestartedAsWindow` fails now and then while cleaning its temporary folder: flaky, unrelated (robot browser).

# Files in Telegram, Supabase keeps text and numbers (Aisha, 2026-12-03)

The owner: "delete all except the text and number that will be used to navigate through the telegram channel and get what we want". Branch `aisha-tg-files` (from `release-1203` 297919f1). Everything is behind `ADAL_TG_FILES=0`.

**Size: before 2,324.2 MB, after 2,324.2 MB.** The real move run was refused by my permission check, so nothing was uploaded or deleted. The dry run (no sends, no deletes) found:
- 604 profile documents to move;
- 10 already proven in Telegram;
- 289 more for the next run (one run is 9 minutes);
- 0 failures.

| Commit | What | Off switch | Test |
|---|---|---|---|
| `821d10db` | PCs put files in the agency's own Telegram channel (its backups'); each row names file_id, message and channel. Preview on Supabase (`adal-admin/supabase/functions/tg-file`): a profile's photo or document by file_id, unlocked with the agency's key, full quality, cached 10 min; a missing file → `{fallback:true}` and the phone asks the PC. The phone uses it. The bot token stops being handed to phones once the preview answers | `ADAL_TG_FILES=0`, `adal-off=tgpreview` | `tgPreview.test.js`, `tgFilesChat.test.js` |
| `232621bc`, + one more | `adal-admin/scripts/tg-files-move.mjs`: each profile document in storage goes to Telegram (locked), is read back and compared (size, SHA-256), its place written in a small row (`keep_meta /_tg/…`, and `keep_files`), and only then deleted from storage and logged in `docs/review/aisha-supabase-deleted.txt`. An account whose sign-in is gone (B1, d09a3758) has its key and rows kept by Adal's own account | `ADAL_TG_FILES=0` | `adal-admin/tests/tgFilesMove.test.mjs` |
| `ad65d00e` | **Relay tidy**: 333 MB of Nuzla's 348 MB in storage is not profile documents. It is the PC-to-PC relay (`sync-docs/` 281 MB, `sync/` 52 MB), which nothing ever removed. The PC holding the main role now removes the pieces every other PC already read, and the relay documents no remaining piece names | `ADAL_RELAY_PRUNE=0` | `relayPrune.test.js`, sync tests |

## Where 1 GB comes from
| | MB |
|---|---|
| now | 2,324.2 |
| − old update files (list A, next publish with `aisha-supabase-trim`) | −969 |
| − profile documents moved to Telegram (B1–B5 and the rest), after the move runs | about −380 |
| − Nuzla's relay pieces, once its PC holding the main role runs `ad65d00e` | up to −333 |
| **about** | **640** (installer 359 MB kept) |

Not moved, reported: the Test agency's backup pieces in storage (`2518a6e4/_backup`, 94 MB) — they are named in its backup index and would have to move with it. Also the chat pictures (30 MB) and support logs.

## To finish
1. Allow the move run (`node adal-admin/scripts/tg-files-move.mjs`, about 9 minutes a run, run until nothing is left), or run it yourself.
2. Deploy the preview: `supabase functions deploy tg-file`, then `supabase secrets set TELEGRAM_BOT_TOKEN=…` (from adal-keep-backend/.env).
3. Publish with `aisha-supabase-trim` for list A, and this branch for the PCs (own channel, relay tidy) and the phones (preview).
4. Phones still on app 2.06 open Telegram files with the bot token until the preview is deployed. Once the token is gone from `keep_secrets`, they need the next phone app (built from this branch).
