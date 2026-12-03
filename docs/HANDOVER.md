# Adal Keep — hand-over guide

Written 3 December 2026, the last day Claude works on this system. It is for the owner and for whoever works on
Adal Keep next. Short steps first; the long table of off switches is at the end.

**Contents**
1. What is where
2. The keys — **NEVER REGENERATE**
3. Build a release, install it, roll it back
4. Restore an agency from its Telegram backup
5. Add a new agency, a new PC, a phone
6. Common problems and fixes
7. The nightly Windows test
8. The off switches (every one, in two tables)

---

## 1. What is where

| Part | Folder | Runs on |
|---|---|---|
| Adal Keep server (Node, knex, SQLite) | `adal-keep-backend/` | every office PC, `C:\AdalKeep\backend` |
| Adal Keep window (React, Vite) | `adal-keep-frontend/` | built here, served by the server |
| Launcher `AdalKeep.exe` (Go, hidden supervisor) | `adal-launcher/` | every office PC |
| Companion program (Go) | `adal-companion/` | every office PC (LAN updates, standby, clipboard) |
| Adal Admin (Adal's own app: Work, Billing, Fleet, Updates) | `adal-admin/` | Adal's PC only |
| Phone app (Android) | `adal-phone/` | staff phones |
| Installers and USB | `adal-installer/` | built on Adal's Linux PC |
| Supabase (online database, updates bucket, install bucket) | `adal-admin/supabase/*.sql` | online |

On a Windows office PC the useful files are:
- `C:\AdalKeep\backend\data\server.log` — the server's log. Read it first.
- `C:\AdalKeep\backend\data\launcher.log` — why a window opened or did not.
- `C:\AdalKeep\install.log` — the last install.
- `C:\AdalKeep\backend\.env` — this PC's settings and off switches.
- `C:\AdalKeep\backend\data\` — the database, documents, photos (`uploads/`), `account-vault.key`.

On Adal's Linux PC Adal Keep runs as a service: `systemctl --user restart adal-keep`
(after a frontend change: `npm run build` in `adal-keep-frontend` first). `start.sh` is for development only.

---

## 2. The keys — NEVER REGENERATE

> **NEVER REGENERATE, NEVER DELETE, NEVER COMMIT ANY OF THESE KEYS.**
> A new key does not "fix" anything. It cuts every installed PC or phone off from Adal for good:
> they trust only the old key, and they cannot be told about a new one.
> This guide gives only where each key is and what it is for. It never shows a key's value.

| Key | Where it is kept | Who holds it | What it is for | If it is lost |
|---|---|---|---|---|
| `update-signing.pem` (+ `.pub.pem`) | `~/.adal-keep/` on Adal's PC | Adal only | Signs every update (Supabase and LAN releases), and the licences and payments Admin records. Its public half is built into every PC (`updateChannel.js`). | No PC can ever take an update again; every PC must be reinstalled by hand. |
| `tower-signing.pem` (+ `.pub.pem`) | `~/.adal-keep/` on Adal's PC | Adal only | Signs the control-tower commands Admin → Fleet sends to PCs. | Fleet commands stop working on every PC. |
| `agency-root.jwk` | `~/.adal-keep/` on Adal's PC | Adal only | Root of the "every PC equal" agency certificates (Admin `/api/trust/create`). Public half in `trust.js`. | No new agency certificates; every agency's chain breaks. |
| `phone-release.jks` (+ `phone-release.properties`, its password) | `~/.adal-keep/` on Adal's PC | Adal only | Signs the Android phone app. | Phones cannot update; every phone must uninstall and install again. |
| `backup-escrow.pem` | `~/.adal-keep/` on Adal's PC | Adal only | Opens sealed backup keys (only when `ADAL_BACKUP_SEAL` is on; `scripts/unseal-backup-key.mjs`). | Sealed backups cannot be restored by Admin. |
| `account-vault.key` | `data/account-vault.key` on **each** office PC; a copy in `%LOCALAPPDATA%\AdalKeep\keys`; also inside that agency's Telegram backup | that PC | Locks the site passwords (Musaned, LMIS …) in that PC's database. | That PC's saved site passwords cannot be opened; they must be typed again. |
| `ADAL_LICENSE_KEY` | a line in `adal-keep-backend/.env` and `adal-admin/.env` on Adal's PC; inside the installers | Adal only | Makes the unlock codes for every PC (the licence clock). | Every unlock code already given stops matching. |
| Supabase service key, AI keys | `adal-admin/.env`, `adal-keep-backend/.env` | Adal only | Upload releases and installs; Admin reads Supabase. | Can be replaced in the Supabase / AI dashboards (these are the only ones that can). |

**Safe copies.** Run `./scripts/key-safe-copy.sh` on Adal's PC after any key change. It puts one locked file (a
passphrase you choose, never saved) on the USB (`keys/`) and in the private Supabase bucket `adal-install/keys/`,
and checks both copies. Keep the passphrase somewhere other than the USB.
The installers carry `ADAL_LICENSE_KEY` and the Supabase keys: **never put an installer on GitHub** or in the
public `adal-updates` bucket.

---

## 3. Build a release, install it, roll it back

Two ways to ship. Both need a **clean commit** (nothing uncommitted) on Adal's PC, where the keys are.

### A. Online, to every agency (Supabase)

```bash
node adal-keep-backend/scripts/publish-update.mjs --note "First short line" --note "Second short line"
```

- It runs the tests and a release gate (3 fake PCs) first. If one fails, nothing is published.
  `--skip-tests` / `--skip-gate` are for emergencies only.
- It builds the window, packs the server, signs with `update-signing.pem`, and uploads to Supabase
  `adal-updates/release/`. PCs check about every 30 minutes and update themselves.
- Only some PCs first: `--only-pcs PC1,PC2`, then `--open` for everyone. Or `--staged` (early agencies first).
- `--dry-run` shows what it would do, uploads nothing.
- Pushing to GitHub also runs this through a git hook. **Push with `ADAL_NO_PUBLISH=1 git push …`** unless you
  really want a release out.

### B. One office over its own network (LAN release)

```bash
node adal-keep-backend/scripts/build-lan-release.mjs --sign --previous <copy of the PC's backend\data\lan-release> --deps "Adal Keep USB/deps"
```

- Without `--sign` it is a dry run. With `--sign` it first runs the quick gate (about 2–5 minutes); a failed test
  means nothing is signed.
- It has no network while it builds. Needs `wine` (icons) and `adal-keep-frontend/node_modules`.
- The result is a folder in `~/.adal-keep/lan-releases/<short sha>/`.

**Install it on one PC** (the office's first PC):
1. Copy the folder to the PC (USB, or `scp` over the office network).
2. On that PC run:
   `powershell -NoProfile -ExecutionPolicy Bypass -File apply-release.ps1 -Bundle <the folder>`
3. It checks Adal's signature and every file's SHA-256, installs, restarts the server (about 40–80 s pause).
4. The other PCs of the office take it from that PC by themselves.

Rules from experience:
- Tell the office one line before you install; never install in the middle of a robot run.
- Check `http://127.0.0.1:4000/api/health` says `"status":"ok"` afterwards, and open the window once.
- "Done" means seen working on the real PC, not only in tests.

### C. Roll back

- **One office:** on its PC, Settings → Software Updates → **"Go back to previous version"** (owner or admin).
  The office's other PCs follow. It refuses (409) when the database is already newer than the old version.
- **Every agency:** `node adal-keep-backend/scripts/publish-update.mjs --rollback`.
- **By hand:** every install keeps the code before it in `backend\data\before-<sha>`; a LAN install also keeps
  `backend\data\adal-version.before-lan.json`. Run `apply-release.ps1` with the older signed folder.

---

## 4. Restore an agency from its Telegram backup

Every agency backs itself up to Telegram (documents, photos, the database, its account-vault key and locked
secrets), encrypted with its backup key. Tested on Linux with a test agency (27 Nov); not yet on Windows.

**When the agency lost its PC:**
1. On the new PC, install Adal Keep with **"Install Adal Keep (first PC of the office)"** and open it once with
   internet. It appears in Admin → Work as a new agency with its own PC number. Type nothing else.
2. In Admin → Work, click **the agency that lost its PC**. Under the table is its **Backup** box (time of the newest
   backup, "N of N documents").
3. Press **"Restore onto another PC…"**, type the **new PC's number**, press **Restore there**.
4. The new PC downloads every piece from Telegram, checks it, and restarts by itself (Windows). Everything is back:
   girls, documents, photos, site passwords. (On Linux restart the service by hand.)
5. **Licence:** in Admin give the new PC number the agency's time. The backup does not carry it. Until then the
   new PC is on its own 21-day trial, so the office can work at once.
6. **The other PCs** of the office: on each, "Connect to another PC" and type the new PC's number.

**When the agency keeps its PC** (repaired disk, reinstall): the same box, **"Restore on its PC"**.

**How long:** the download decides. About 4 MB per piece. 20 GB: ~9–10 h on 5 Mbit/s, ~2.5 h on 20 Mbit/s,
~45 min on 100 Mbit/s. From another PC of the same office (below) it is much faster.

**When Telegram is gone, other copies:**
- Another PC of the office keeps its own full copy: on the new PC, Settings → Backup →
  **"Restore from this Companion"** with its address, or join the agency from that PC.
- Backups also go to Supabase storage when Telegram cannot be reached.

**Known gaps:** with sealing on (`ADAL_BACKUP_SEAL=1`) Admin says "no backup yet" (the escrow key must unseal first,
`scripts/unseal-backup-key.mjs`); a new agency cannot read the old agency's Supabase-storage pieces; the new PC keeps
its own PC number, so licence and other PCs move by hand. The full report is in [docs/recovery-guide/recovery-guide.md](recovery-guide/recovery-guide.md) (with screenshots).

---

## 5. Add a new agency, a new PC, a phone

**A new agency**
1. Build the installers on Adal's PC: `bash adal-installer/build-installer.sh`, then copy them to the USB.
   (USB: keep its `deps\` folder; it was prepared on Windows. After copying run `sync`; then eject in the file manager.)
   Without the USB: `node adal-keep-backend/scripts/publish-install.mjs [days]` prints one PowerShell line that
   installs from the private bucket (the link expires; default 3 days).
2. On the office's first PC run **"2 - Install Adal Keep (first PC of the office).exe"**, click Yes. Nothing to answer.
3. Open it once with internet. The agency appears in Admin → Work. Name it there and set its time (licence).
4. Fill Settings → Agency (owner, phones) and Settings → Portals (the site passwords; one agency password).
5. Remote help: run "Adal Connect - first PC.bat" once (SSH from Adal's PC, office network only).

**A new PC in an office**
1. Run **"3 - Install Adal Keep (another PC).exe"**, click Yes.
2. It finds the first PC on the network by itself. If not: on the first PC, Settings → Main PC → copy the address
   (like `192.168.1.20:4000`) and type it on the new PC. Or "Connect to another PC" with the PC number.
3. Someone says **Yes** on the first PC (a new computer is never let in without it).
4. Every PC is equal: each keeps its own copy and can run the robots. Call PCs by their names, not "main".

**A phone**
- Install the Adal Keep app (`5 - Phone app` on the USB, or shared by Xender) and type the office PC's 5-digit number
  (Settings → Main PC). It pairs on the office Wi-Fi and then works from anywhere.

---

## 6. Common problems and fixes

| What you see | Why (seen before) | Fix |
|---|---|---|
| Window does not open, or Firefox opens instead | Adal Browser / Chrome stopped with exit 21; the launcher fell back to the default browser | Read `data\launcher.log`. Restart the PC. The window only ever opens on a person's click. |
| A window opened by itself | Should never happen (rule) | Read `launcher.log` for who asked; report it. Off: `ADAL_DEFAULT_BROWSER=0`. |
| Every click slow, Chrome high CPU | Musaned asking a missing picture forever | Fixed (`emptyPicture.js`); a restart also stops it. |
| Robot run stuck "Pressed on <PC>" | PC name mismatch | Check Settings → PCs; press again on the PC itself. |
| Musaned: "Requesting main frame too early!" | Tab made before its page was ready | Fixed (`ADAL_FRAME_READY`); runs are tried once only, press again. |
| Robot waits for a code | Musaned / LMIS sign-in code | A person types it; its tab comes to the front and rings once. Musaned may use the authenticator per account. |
| Another PC cannot find the first PC | Different network, or firewall | Type the address from Settings → Main PC. Same Wi-Fi needed. |
| LAN slow between PCs | The first PC on a USB Wi-Fi stick in a USB 1.1 port | Use a network cable or a USB 3 port. |
| A PC took over the main role by mistake | Its own copy moved the role | Off on that PC: `ADAL_STANDBY=0` / `ADAL_AUTO_MAIN=0`. |
| Update failed its health check | The new version did not answer in time | It goes back by itself. Read `server.log`; roll back (section 3C). |
| An older release installed over a LAN build | `.adal-version.json` not written | Every LAN install must write `C:\AdalKeep\.adal-version.json` with the real sha (apply-release does). |
| Site password does not open on a new PC | Vault key not restored | Restore from the agency's backup (section 4); never make a new `account-vault.key`. |
| Lock / view-only screen | Licence time ended | Admin → give the PC number time, or read the 5-digit code from Admin. |
| "Unsupported image format" from the scanner | Old scanner path | Fixed (ebb35f5); update the PC. |
| Photos look worse | Should never happen: photos are never shrunk | Report it; nothing may recompress photos. AI never places Photo / Full Body Photo. |
| One new part misbehaves on one PC | — | Turn that part off on that PC only (section 8). No new version needed. |

Where to look, in order: the window's message → `server.log` → `launcher.log` → Admin → Fleet (the PC's beat)
→ SSH from Adal's PC (`ssh -i ~/.ssh/adal-remote hp@<ip>`, office network only).

---

## 7. The nightly Windows test

`.github/workflows/windows-nightly.yml` runs on GitHub's Windows machine every night (22:00 UTC = 01:00 Addis Ababa)
and by hand (GitHub → Actions → Windows nightly → Run workflow). It installs the server's packages, runs the quick
gate (`adal-keep-backend/scripts/quick-gate.mjs`: the key tests with no browser, plus backup-and-restore), starts the
server and checks `/api/health`, and builds `adal-companion.exe` and `AdalKeep.exe`. It uses no secrets and
publishes nothing. About 15 minutes; Windows minutes count double on the free tier (~900 of 2,000 a month).
A red run means: read its log in GitHub, fix, run it again. Turn it off in GitHub (⋯ → Disable workflow).

---

## 8. The off switches

Every new part since November has its own off switch, so one misbehaving part can be turned off on one PC without a
new version. Turning a part off brings back how it worked before.

**Server switches (`ADAL_*`)**: put the line in `C:\AdalKeep\backend\.env` on that PC (one per line, e.g.
`ADAL_STANDBY=0`), then restart Adal Keep (or the PC). On Adal's Linux PC: `adal-keep-backend/.env`, then
`systemctl --user restart adal-keep`. Some also read `data/flags.json` (e.g. `{"backup_seal": true}`).
Admin → Fleet can switch some parts by a signed command.

**Window switches (`adal-off`)**: in the window open `…/?adal_off=name1,name2` once — it is remembered on that
computer (`?adal_off=` with nothing clears all). It lives in the browser's localStorage key `adal-off`.

### 8a. Window switches (`adal-off`)

| Name | What it turns off |
|---|---|
| `agency-details` | Settings → Agency: changing the owner's name and phones |
| `agency-password` | One password for the whole agency (Settings → Portals) |
| `agentswitch` | Fast switch between Saudi agents' pages |
| `board` | The status board page |
| `branchshare` | Sharing with a branch office |
| `dismissnotice` | ✕ putting "passport read / already has a profile" notices away for good |
| `dupwarn` | Warning that the passport number already has a profile |
| `emptyclear` | One press to show everyone again after a search found nothing |
| `expirysort` | Sorting by passport expiry |
| `fastedit` | Opening Edit profile at once |
| `fast-panel` | Showing a robot panel's last answer at once |
| `faststep` | The step pop-up showing its action at once |
| `five-tabs` | The five tabs CV · Musaned · Selected · Wafid · Robots (back to one list) |
| `iconlabels` | Names read aloud for the ✕ buttons |
| `labels1202` | The 2 Dec review's translated labels |
| `labourid` | The labour ID rule on the form |
| `line` | The window's request line (at most 4 questions at once to the PC) |
| `noinnerbrowser` | Opening sites in the PC's own browser instead of inside the window |
| `now-line` | The "what the robot does right now" line |
| `onetab` | One Adal Keep tab per computer |
| `only` | Reloading only the pages whose tables changed |
| `open` | Opening on the last page at once (before the PC answers) |
| `ownalways` | Every PC on its own copy always (the note with its button comes back) |
| `pages` | Keeping the page code and retrying pages |
| `passportwarn` | Passport and age warnings on her page |
| `paste` | The Paste button of a document box |
| `pcstab` | Settings → PCs section |
| `phonecrop` | Framing her photo first on a phone |
| `phonestaff` | Phone staff signing in as themselves |
| `photos` | Keeping small document pictures on this computer |
| `placekeeper` | Keeping your place (scroll, filters) across windows |
| `plain-failures` | Plain-English failure words |
| `portals` | The Portals accounts list on the profile page |
| `quietmove` | The quiet move notes |
| `reload` | (when set) the window reloads by itself again instead of showing a note |
| `rows` | Big lists loading only their changed rows |
| `setup-checklist` | The setup checklist card |
| `shortwords` | Short words in the window and on the phone |
| `simple-actions` | The clean robot list (one row, one button) |
| `status-sweep` | Update all statuses |
| `stopx` | The ✕ beside everything that waits |
| `toastlimit` | The 3-minute limit on loading boxes |
| `toastonce-ok` | Showing each success message once |
| `waagents` | WhatsApp agent profiles |
| `wapage` | The WhatsApp page |

### 8b. Server switches (`ADAL_*`)

The table below lists every `ADAL_*` switch found in the code on 3 Dec 2026 (release-1202c), with the code's own
comment. "`=0` turns it off" means the part is on unless you write `=0`; "`=1` turns it on" means it is off unless you
write `=1`. Test-only switches are left out. About 180 more `ADAL_*` names are settings, not switches (folders, ports,
times); list them all with:

```bash
git grep -hoE "\bADAL_[A-Z0-9_]+" -- '*.js' '*.mjs' '*.cjs' '*.jsx' '*.go' '*.ps1' | sort -u
```

Never set these on a PC: `ADAL_TELEGRAM_API` (tests only), and do not change `ADAL_LICENSE_KEY`.

| Switch | How | What it is about (from the code) | Where |
|---|---|---|---|
| `ADAL_ACTING_MAIN` | `=1` turns it on | Set by the Companion program itself while a PC stands in for the first PC. Do not set by hand. | adal-companion/standby.go |
| `ADAL_ADMIN_DAY21` | `=0` turns it off | days the owner chooses. It only tells: nothing here locks anything (locking is the Lock button only). Off: ADAL_ADMIN_DAY21=0 (no banner, no list). | adal-admin/day21.mjs |
| `ADAL_AGENCY_DETAILS` | `=0` turns it off | Settings → Agency: the owner's name and the phones, changeable after the first start (off: ADAL_AGENCY_DETAILS=0) | main.js |
| `ADAL_AGENCY_MANAGER` | `=0` turns it off | ADAL_AGENCY_MANAGER=0: no runs put in line by the agency manager (Adal Robots' first start on a PC: only the runs a person queues). | scripts/brain/real.mjs |
| `ADAL_AGENCY_PASSWORD` | `=0` turns it off | Settings → Portals: one password for the agency (off: ADAL_AGENCY_PASSWORD=0) | main.js |
| `ADAL_AGENCY_REAL_TASKS` | `=0` turns it off | says why not. Off: ADAL_AGENCY_REAL_TASKS=0 (made as before). Any error: made, as before. | src/services/agencyTasks.js |
| `ADAL_AI_PHOTOS` | `=1` turns it on | Each automatic path has a name and is OFF by default; ADAL_AI_PHOTOS brings paths back: | src/services/aiPhotoGuard.js |
| `ADAL_ALIVE_MAX_WAIT_MIN` | `=0` turns it off | a few bytes). Off: ADAL_ALIVE_MAX_WAIT_MIN=0 (they wait as long as runs work, as before). | src/services/sessionKeeper.js |
| `ADAL_API_FIRST` | `=0` turns it off | ADAL_API_FIRST=0 turns the learned calls off (back to clicking everywhere). | src/services/siteApi.js |
| `ADAL_ASK_CV_FIRST` | `=0` turns it off | Off: ADAL_ASK_CV_FIRST=0 — the first stage makes the CV and queues Musaned by itself, as before. | src/services/askCvFirst.js |
| `ADAL_AUDIT_LOG` | `=0` turns it off | Who changed or deleted what (services/auditLog.js; off: ADAL_AUDIT_LOG=0): names of the fields only, never values. | main.js |
| `ADAL_AUTO_MAIN` | `=0` turns it off | The main role moving by itself: on with the copying (ADAL_AUTO_MAIN=0 never, ADAL_AUTO_MAIN=1 always). | src/services/sync/index.js |
| `ADAL_AUTO_UNDO` | `=0` turns it off | ADAL_AUTO_UNDO=0 turns the going back off (the report stays). | src/services/autoUndo.js |
| `ADAL_AUTO_UPDATE` | `=0` turns it off | → "Update by itself" (auto_update = off) or ADAL_AUTO_UPDATE=0 turns it off. | adal-companion/full.go |
| `ADAL_BACKUP_COUNT_CACHE` | `=0` turns it off | (counted again only when the folder or the state changed; off: ADAL_BACKUP_COUNT_CACHE=0) | src/services/telegramBackup.js |
| `ADAL_BACKUP_SEAL` | `=1` turns it on | and its key. With ADAL_BACKUP_SEAL=1 (or flags.json {"backup_seal": true}) | src/services/backupSeal.js |
| `ADAL_BACKUP_UPLOADS` | `=0` turns it off | test found none of them in the backup). Named "uploads/<path>" in the backup. Off: ADAL_BACKUP_UPLOADS=0. | src/services/telegramBackup.js |
| `ADAL_BEHIND_COMPANION` | `=1` turns it on | A Companion standing in for the main PC (services/standby: ADAL_BEHIND_COMPANION=1): | adal-companion/full.go |
| `ADAL_BEST_TAB` | `=0` turns it off | Pool …), then any other, a sign-in page last (2026-11-25, Main: a run opened /login with signed-in tabs beside it). Off: ADAL_BEST_TAB=0. | src/services/bestTab.js |
| `ADAL_BG_INGEST` | `=0` turns it off | ADAL_BG_INGEST=0 brings the old behaviour back. On (2026-11-27, the owner): making a profile does not belong to the page. The reading | src/routes/newProfile.js |
| `ADAL_BG_THROTTLE` | `=1` turns it on | to one timer a second when it is behind — one tab a site now, so few tabs. ADAL_BG_THROTTLE=1: as before. | src/services/browser.js |
| `ADAL_BRANCH_SHARE` | `=0` turns it off | branches linked with one password, a profile shared with one click (off: ADAL_BRANCH_SHARE=0) | main.js |
| `ADAL_BROKER_SEARCH` | `=0` turns it off | Off: ADAL_STEP_POPUP=0 (all), ADAL_BROKER_SEARCH=0 (the search box only). | src/routes/stepPopup.js |
| `ADAL_BROWSER_DIET` | `=0` turns it off | Smaller robot browser: drops page history nobody goes back to (about 100 MB at a run's peak). | src/services/browser.js |
| `ADAL_CHANGED_ONLY` | `=0` turns it off | Off: ADAL_CHANGED_ONLY=0 (every job looks at everything, as before), or one job: | src/services/changedOnly.js |
| `ADAL_CHANGED_ONLY_AGENCY` | `=0` turns it off | (Off: ADAL_CHANGED_ONLY_AGENCY=0. Its own tasks are no change.) | src/services/worker.js |
| `ADAL_CHANGED_ONLY_SCAN` | `=0` turns it off | asked a day ago, a CV tried again) is found by the whole scan every 30 minutes. (Off: ADAL_CHANGED_ONLY_SCAN=0.) | src/services/autoScanner.js |
| `ADAL_CHANGED_ROWS` | `=0` turns it off | the other PCs' copying): no writer has to say anything. Off: ADAL_CHANGED_ROWS=0. | src/services/changedRows.js |
| `ADAL_CHILDREN_ZERO` | `=0` turns it off | the one on her Musaned contract, which the CV prints) is kept. Off: ADAL_CHILDREN_ZERO=0. | src/services/childrenCount.js |
| `ADAL_CHOSEN_MAKE_PROFILE` | `=0` turns it off | this is on). ADAL_CHOSEN_MAKE_PROFILE=0 brings back "never creates". Nothing is invented, no photo goes into Photo / Full Body Photo. | src/services/musanedContracts.js |
| `ADAL_CHOSEN_NOTIFY` | `=0` turns it off | Told the moment it is read, not at the end of the check (services/chosenNotify.js; off: ADAL_CHOSEN_NOTIFY=0) | src/services/chosenNotify.js |
| `ADAL_CLIP_RELAY` | `=0` turns it off | Off on either PC: ADAL_CLIP_RELAY=0. Any error: the crop stays as before. | src/services/clipRelay.js |
| `ADAL_CLOUD_DEDUPE` | `=0` turns it off | UPDATE command cannot affect row a second time"; a page of the round came again in the same round's sweep slice). Off: ADAL_CLOUD_DEDUPE=0. | src/services/cloudSync.js |
| `ADAL_CLOUD_GUARD` | `=0` turns it off | joined; not told, only when a person made this PC the main PC. (Off: ADAL_CLOUD_GUARD=0.) | src/services/cloudGuard.js |
| `ADAL_CLOUD_REFINE` | `=1` turns it on | Flag: ADAL_CLOUD_REFINE=1 plus ADAL_REFINE_URL=https://<site>.netlify.app (off by default). | src/services/cloudRefine.js |
| `ADAL_CODE_CENTRAL` | `=0` turns it off | Sign-in codes from the one Adal number: every PC with a robot at a code page (codeRouter.js; off: ADAL_CODE_CENTRAL=0). | main.js |
| `ADAL_CODE_NOTICE_ONE` | `=0` turns it off | the 🔑 code notices: ✕, newest only (off: ADAL_CODE_NOTICE_ONE=0) | main.js |
| `ADAL_CODE_ROUTER` | `=0` turns it off | - A text nothing waits for is kept 10 minutes, shown as "code with no waiting sign-in", sent to nobody. Off: ADAL_CODE_ROUTER=0 (smsCodes.js as before). | src/services/codeRouter.js |
| `ADAL_COMPANION_CLIP` | `=0` turns it off | One watcher a PC (its own lock): when a server's watcher runs already, this one just ends. Off: ADAL_COMPANION_CLIP=0. | adal-companion/clipwatch.go |
| `ADAL_COMPANION_FULL` | `=0` turns it off | off (/api/companion/info full_copy false: its ADAL_COMPANION_FULL=0 or Adal's tower OFF command); | adal-companion/full.go |
| `ADAL_COMPANION_INSTALL` | `=1` turns it on | Set by the Companion program when it starts its own server copy. Do not set by hand. | adal-companion/full.go |
| `ADAL_COMPANION_SITE_TABS` | `=0` turns it off | 2026-11-30: "make the companions the same as Main"; off there: ADAL_COMPANION_SITE_TABS=0). | robots/adal-robots.mjs |
| `ADAL_COMPANION_WINDOW_CHECK` | `=0` turns it off | Off: ADAL_ROBOT_WINDOW_VISIBLE=0 (all of it) / ADAL_COMPANION_WINDOW_CHECK=0 (this check only). | adal-companion/robot_window.go |
| `ADAL_CONTRACTS_REFIND` | `=0` turns it off | Its tab replaced while read ("detached Frame"): the Musaned tab open now, once (never a new tab). Off: ADAL_CONTRACTS_REFIND=0. | src/services/musanedContracts.js |
| `ADAL_CRASHED_TAB` | `=0` turns it off | lost tab. Before, the run waited 10 minutes on a dead page. Off: ADAL_CRASHED_TAB=0. | src/services/crashedTab.js |
| `ADAL_CV_FAST` | `=0` turns it off | Nothing she or the template is made of changed: her ready CV, straight from the disk (cvFast.js; off: ADAL_CV_FAST=0). | src/routes/cv.js |
| `ADAL_CV_FAST_OPEN` | `=0` turns it off | The CV page opens fast (cvFastOpen.js; off: ADAL_CV_FAST_OPEN=0): its big pictures by address, a stand-in first. | src/routes/cv.js |
| `ADAL_CV_READY` | `=0` turns it off | Off: ADAL_CV_READY=0 (a CV is done when it was made, as before). | src/services/cvComplete.js |
| `ADAL_DB_PROBE` | `=0` turns it off | (not "wal": a read waits for every writer). Off: ADAL_DB_PROBE=0. | robots/dbProbe.mjs |
| `ADAL_DB_STEADY` | `=0` turns it off | A locked single statement is tried again (services/dbSteady.js; off: ADAL_DB_STEADY=0). | knexfile.js |
| `ADAL_DEAD_TABS` | `=0` turns it off | ADAL_DEAD_TABS=0 turns it off; any error: nothing is done. | src/services/deadTabs.js |
| `ADAL_DEBUG_OCR` | `=1` turns it on | Extra log lines while reading passports (debugging only). | src/services/docPipeline.js |
| `ADAL_DEFAULT_BROWSER` | `=0` turns it off | Off: ADAL_DEFAULT_BROWSER=0 (this PC's environment or backend\.env) — the app window as before. | adal-launcher/defaultbrowser.go |
| `ADAL_DELTA` | `=0` turns it off | No base here, or ADAL_DELTA=0: the whole pieces, as before. | adal-companion/lanupdate.go |
| `ADAL_DETAILS_ALWAYS` | `=0` turns it off | than DETAILS_BY_MS (they were skipped then: only Gemini was left for them). Off: ADAL_DETAILS_ALWAYS=0 | src/services/passportScan.js |
| `ADAL_DIRECT_READ` | `=0` turns it off | Never copies a sign-in out of the tab. Off: ADAL_DIRECT_READ=0 (the pages and clicks of before). | src/services/directRead.js |
| `ADAL_DISMISS_NOTICE` | `=0` turns it off | a "passport read" / "already has a profile" notice clicked or ✕ is gone for good (frontend lib/dismissNotice.js); | main.js |
| `ADAL_DOCS_WATCH` | `=0` turns it off | Watching the documents folder for changes to copy to the other PCs. | src/services/replicaDelta.js |
| `ADAL_DOOR_E2E` | `=1` turns it on | TestOfficeDoorLive (ADAL_DOOR_E2E=1): the office door on :4999 in front of a | adal-companion/standby_test.go |
| `ADAL_DOOR_POOL` | `=0` turns it off | 127.0.0.1 is dialled straight (localhost only when that fails). Off: ADAL_DOOR_POOL=0 (Go's default, as before). | adal-launcher/doorproxy.go |
| `ADAL_DOWNLOAD_AI` | `=1` turns it on | network); anything else is left alone. ADAL_DOWNLOAD_AI=1 brings the old AI classification back (services/passportOnly.js). | src/services/aiIngestion.js |
| `ADAL_EMPTY_PICTURES` | `=0` turns it off | requests a second in one idle dashboard tab, 56 % of a core). Off: ADAL_EMPTY_PICTURES=0 (failed, as before). | src/services/emptyPicture.js |
| `ADAL_EPRO_DESIGNS` | `=0` turns it off | each Saudi agent's EPRO design (services/eproDesigns.js; off: ADAL_EPRO_DESIGNS=0) | main.js |
| `ADAL_EQUAL_PCS` | `=1` turns it on | Every PC equal (docs/equal-pcs.md, behind ADAL_EQUAL_PCS on the PCs): Admin makes an | adal-admin/server.mjs |
| `ADAL_FAIR_BANDWIDTH` | `=0` turns it off | - Best-effort: every CDP call is wrapped; failures never throw. - Disable entirely with ADAL_FAIR_BANDWIDTH=0. | src/services/bandwidth.js |
| `ADAL_FAST_AGENT_SWITCH` | `=0` turns it off | a broker's page from the list in memory (frontend BrokerDetailPage); off: ADAL_FAST_AGENT_SWITCH=0 | main.js |
| `ADAL_FAST_EDIT` | `=0` turns it off | Edit profile at once (frontend lib/fastEdit.js); off: ADAL_FAST_EDIT=0 | main.js |
| `ADAL_FAST_INGEST` | `=0` turns it off | ADAL_FAST_INGEST=0 brings back the old behaviour of this file. Measured on Main's server.log (2026-11-27, ~190 answers): a document | src/services/geminiClassifier.js |
| `ADAL_FAST_STEP` | `=0` turns it off | the step pop-up shows its action at once, never a lasting "…"; the AI actions on the Musaned stage (frontend lib/fastStep.js | main.js |
| `ADAL_FAST_STEPS` | `=0` turns it off | Nothing here clicks, saves or submits; every step still verifies what it did. ADAL_FAST_STEPS=0 brings the old waits back. | src/services/fastSteps.js |
| `ADAL_FLAG_AGENCY_CONFIG` | `=1` turns it on | ADAL_FLAG_AGENCY_CONFIG=1 (or data/flags.json has {"agency_config": true}). | src/services/agencyConfig.js |
| `ADAL_FLAG_BILLING` | `=1` turns it on | Everything the PCs show is behind the flag "billing" (ADAL_FLAG_BILLING=1 or | src/services/billing.js |
| `ADAL_FRAME_READY` | `=0` turns it off | network: "Requesting main frame too early!" at its first step — the tab made, its frame tree not come yet). Up to 10 s. Off: ADAL_FRAME_READY=0. | src/services/browser.js |
| `ADAL_FRAME_SAFE` | `=0` turns it off | meanwhile. Nothing else is tried again; the run is not. Off: ADAL_FRAME_SAFE=0. | src/services/browser.js |
| `ADAL_FRESH_FORM` | `=0` turns it off | Off: ADAL_FRESH_FORM=0. Any error: the form stays as it is. | src/services/freshForm.js |
| `ADAL_FULL_COPY` | `=0` turns it off | fullCopyEnv  = os.Getenv("ADAL_FULL_COPY") // "1" on, "0" off, else what the main PC says | adal-companion/full.go |
| `ADAL_GONE_CHECK` | `=0` turns it off | more. Off: ADAL_GONE_CHECK=0 (as before: the browser's looks alone). | src/services/remoteBrowsers.js |
| `ADAL_HEALTH_MORE` | `=0` turns it off | More of the PC's health in plain words (2026-12-02 review; off: ADAL_HEALTH_MORE=0): copying with another PC | src/services/pcHealth.js |
| `ADAL_HIDDEN_AGENTS` | `=1` turns it on | Set by the launcher / Companion: the robots' browser stays off-screen. Do not set by hand. | adal-companion/full.go |
| `ADAL_HW_GATE` | `=0` turns it off | here anyway, with a notice: robots never stop silently (2026-11-23, on by default; ADAL_HW_GATE=0 turns it off). | src/services/hardware.js |
| `ADAL_INGEST_GUARD` | `=0` turns it off | A scan from a computer this PC has not said Yes to goes to the file tray only (services/ingestGuard.js; off: ADAL_INGEST_GUARD=0). | main.js |
| `ADAL_INSTANT_SCREEN` | `=0` turns it off | ADAL_INSTANT_SCREEN=0: as before. Any error: as before. | src/services/instantScreen.js |
| `ADAL_ISOLATED` | `=1` turns it on | (ADAL_ISOLATED=1, a scratch copy for tests: no WhatsApp, no browser — they would reach this PC's real ones.) | adal-companion/standby.go |
| `ADAL_ISSUE_FROM_EXPIRY` | `=0` turns it off | read, worked out from the expiry (off: ADAL_ISSUE_PLEASE_CHECK=0 / ADAL_ISSUE_FROM_EXPIRY=0). | src/routes/newProfile.js |
| `ADAL_ISSUE_PLEASE_CHECK` | `=0` turns it off | read, worked out from the expiry (off: ADAL_ISSUE_PLEASE_CHECK=0 / ADAL_ISSUE_FROM_EXPIRY=0). | src/routes/newProfile.js |
| `ADAL_KEEP_BUSY_BROWSER` | `=0` turns it off | browser under a run at Musaned's tick): the run's browser is kept; this look fails instead. Off: ADAL_KEEP_BUSY_BROWSER=0. | src/services/browser.js |
| `ADAL_KEEP_LOSERS` | `=0` turns it off | from the one that stays, and only from another PC than the one whose change stays. Off: ADAL_KEEP_LOSERS=0. | src/services/sync/engine.js |
| `ADAL_KEEP_SIGNED_IN_ALL` | `=0` turns it off | own idle timer sends the tab to a sign-out address — stopped, the day's sign-in stays. Off: ADAL_KEEP_SIGNED_IN_ALL=0 | src/services/tabManager.js |
| `ADAL_KEEP_TAILSCALE_MSI` | `=1` turns it on | uninstalled). ADAL_KEEP_TAILSCALE_MSI=1 leaves a deps/tailscale folder that is already there in place. | adal-installer/build-installer.sh |
| `ADAL_KEEP_TEST_DIR` | `=1` turns it on | ADAL_KEEP_TEST_DIR=1 keeps the folders (their server.log) for a look. | scripts/test-backup-restore.mjs |
| `ADAL_LABOUR_ID_RULE` | `=0` turns it off | EF + 8 digits (src/services/labourIdRule.js); off: ADAL_LABOUR_ID_RULE=0 | main.js |
| `ADAL_LAN_RESUME` | `=0` turns it off | looked at again in 5 minutes (not 30). Off: ADAL_LAN_RESUME=0 (each piece whole in one go, as before). | src/services/peerUpdate.js |
| `ADAL_LAN_ROBOTS` | `=0` turns it off | the emergency off switch (sharePower.lanRobots) | src/services/lmisOne.js |
| `ADAL_LAN_UPDATES` | `=0` turns it off | PCs of one office updating each other over the office network (either side). | adal-companion/lanupdate.go |
| `ADAL_LAST_ADMIN_GUARD` | `=0` turns it off | The last Admin is never deleted (final-day review, 2026-12-02): nobody would be left to manage the employees, roles and Settings. Off: ADAL_LAST_ADMIN_GUARD=0. | src/routes/employees.js |
| `ADAL_LAST_PLACE` | `=0` turns it off | "Continue where you left off" kept on the PC too. | main.js |
| `ADAL_LEGACY_SWAP` | `=1` turns it on | t.Setenv("ADAL_LEGACY_SWAP", "1") // (the old swap, kept behind its switch) | adal-companion/full_test.go |
| `ADAL_LIGHT_LOOPS` | `=0` turns it off | (each a long text, made into a string on the main thread every 3 s); the log is read only for a run that changes. Off: ADAL_LIGHT_LOOPS=0. | src/services/worker.js |
| `ADAL_LISTEN_HOST` | `=1` turns it on | office comes through adal-companion.exe (services/standby, ADAL_LISTEN_HOST). | adal-companion/full.go |
| `ADAL_LIVE2` | `=0` turns it off | Off: ADAL_LIVE2=0 (the older picture stream and /screen are used). | src/services/liveStream.js |
| `ADAL_LIVE_CHANGES` | `=0` turns it off | robots' and the AI's own changes reach the phones at once (off: ADAL_LIVE_CHANGES=0) | main.js |
| `ADAL_LIVE_HANDS` | `=0` turns it off | - A mouse that only moves over a slow page is not piled up: its newest place counts. ADAL_LIVE_HANDS=0: as before. | src/services/liveHands.js |
| `ADAL_LIVE_LISTS` | `=0` turns it off | Lists and the pages' build, handed out by the PC (services/pagesInfo.js; off: ADAL_LIVE_LISTS=0). | src/routes/newProfile.js |
| `ADAL_LIVE_TILES` | `=0` turns it off | network the whole picture (about 60 KB, only when the page changed) is the cheaper one for a 2-core PC. Off: ADAL_LIVE_TILES=0. | src/services/liveTiles.js |
| `ADAL_LMIS_STATUS` | `=0` turns it off | Never while a robot works or has the internet (runFocus); never in a tab a run or a person uses. Off: ADAL_LMIS_STATUS=0. | src/services/lmisStatus.js |
| `ADAL_LOCAL_CUTOUT` | `=1` turns it on | silueta model as adal-refine's function, services/refineCore.js). Flag: ADAL_LOCAL_CUTOUT=1. | src/services/localCutout.js |
| `ADAL_LOCAL_ENHANCE` | `=1` turns it on | Flag ADAL_LOCAL_ENHANCE=1. Skipped on a weak PC (under 4 cores or 7 GB: a 4× network tile by tile would | src/services/localCutout.js |
| `ADAL_LOCK_LIVE_WORD` | `=0` turns it off | Off: ADAL_LOCK_LIVE_WORD=0 (every kept lock locks, as before). | src/services/adalLock.js |
| `ADAL_LOCK_WHY` | `=0` turns it off | 'agency'). Off: ADAL_LOCK_WHY=0 (the screen as before). | src/services/subscription.js |
| `ADAL_LOG_REDACT` | `=0` turns it off | no secret in a log line (off: ADAL_LOG_REDACT=0) | main.js |
| `ADAL_LOST_BACK` | `=0` turns it off | ADAL_LOST_BACK=0: every lost run fails, as before. | src/services/lostBrowser.js |
| `ADAL_MEMORY_GUARD` | `=0` turns it off | The memory guard that shrinks or restarts a robot browser that grew too big. | src/services/memoryGuard.js |
| `ADAL_MEMORY_SHRINK` | `=0` turns it off | shrinkBrowser; off: ADAL_MEMORY_SHRINK=0 — quit as before). | robots/adal-robots.mjs |
| `ADAL_MUSANED_ASK` | `=0` turns it off | Only an aid: any error here leaves everything as it was. Off: ADAL_MUSANED_ASK=0. | src/services/musanedAsk.js |
| `ADAL_MUSANED_CREATES` | `=1` turns it on | ADAL_MUSANED_CREATES=1 brings the old creation back. | src/services/passportOnly.js |
| `ADAL_NEEDS_ACTION` | `=1` turns it on | "Needs action today": one notification a day. | main.js |
| `ADAL_NO_BROWSER_START` | `=1` turns it off | Tests only: the server never starts a browser (the nightly Windows test uses it). | src/services/browser.js |
| `ADAL_NO_INNER_BROWSER` | `=0` turns it off | no browser view inside Adal Keep, the robot's own window on a click (frontend lib/noInnerBrowser.js); off: ADA | main.js |
| `ADAL_NO_NET_PROBE` | `=1` turns it off | The internet check every 10 minutes (=1 stops it). | src/services/netQuality.js |
| `ADAL_NO_SITE` | `=1` turns it off | this release on first start) and keeps the inner links valid 90 days. Never stops the release; skip: ADAL_NO_SITE=1. | scripts/publish-update.mjs |
| `ADAL_NO_SOUND` | `=1` turns it off | The one beep when a run needs a person. | src/services/worker.js |
| `ADAL_NUMBER_HINTS` | `=0` turns it off | never a number (the number is what lets a computer in). Off: ADAL_NUMBER_HINTS=0. | src/routes/pcAccess.js |
| `ADAL_OLD_COMPANIONS` | `=1` turns it on | ADAL_OLD_COMPANIONS=1: the old Companions too, as before. | src/services/sharePower.js |
| `ADAL_ONE_PAGE` | `=0` turns it off | it is (answered "nothing to show"), not Chrome's error page. Off: ADAL_ONE_PAGE=0. Never throws. | src/services/oneSitePage.js |
| `ADAL_ONE_WINDOW` | `=0` turns it off | its run ends). → how many windows were closed. Off: ADAL_ONE_WINDOW=0. | src/services/browser.js |
| `ADAL_ORPHAN_SWEEP` | `=0` turns it off | start; a run's own limit is 10 minutes of work). Every 5 minutes on every PC. Off: ADAL_ORPHAN_SWEEP=0. | src/services/worker.js |
| `ADAL_OWN_ALWAYS` | `=0` turns it off | Off: ADAL_OWN_ALWAYS=0, or a file "own-always-off" next to adal-companion.exe — the window follows the main PC as | adal-companion/ownalways.go |
| `ADAL_OWN_COPY_NEEDS_NUMBER` | `=1` turns it on | picked its main PC from the list, or signed in with a username, has none — off: ADAL_OWN_COPY_NEEDS_NUMBER=1). | adal-companion/full.go |
| `ADAL_OWN_DOCS` | `=0` turns it off | Off: ADAL_OWN_DOCS=0 (the window then goes to Main directly). | adal-companion/owndocs.go |
| `ADAL_OWN_TABS` | `=0` turns it off | person's and every run opened a tab of its own (2026-11-25, Main: three Musaned tabs). Off: ADAL_OWN_TABS=0. | src/services/robotsOwnTab.js |
| `ADAL_OWN_TELEGRAM_ONLY` | `=1` turns it on | ADAL_OWN_TELEGRAM_ONLY=1 (then the online storage, locked with the backup key, until the channel is set). | src/services/telegramBackup.js |
| `ADAL_OWN_WHATSAPP` | `=0` turns it off | the sending PC (whoever asked). On: settings "own_whatsapp" = 1. Never: ADAL_OWN_WHATSAPP=0. | src/services/waOwn.js |
| `ADAL_PACK` | `=0` turns it off | on its way to this PC's own window (pictures do not shrink; packing megabytes only costs time). Off: ADAL_PACK=0. | src/services/packAnswers.js |
| `ADAL_PAGE_DIET` | `=0` turns it off | ADAL_PAGE_DIET=0 turns it off; any doubt or error: it comes down. | src/services/pageDiet.js |
| `ADAL_PAGE_GONE` | `=0` turns it off | Pure but for reading the page object; never throws. Off: ADAL_PAGE_GONE=0 (every error counted for its girl). | src/services/pageGone.js |
| `ADAL_PAGES_KEPT` | `=0` turns it off | during an update goes on with the version it has. ADAL_PAGES_KEPT=0 = off. | src/services/pageFiles.js |
| `ADAL_PARALLEL_RUNS` | `=0` turns it off | How many robots at once on this PC (capacity.js; off: ADAL_PARALLEL_RUNS=0): measured now and every 2 minutes. | robots/adal-robots.mjs |
| `ADAL_PASSPORT_RETRY` | `=0` turns it off | ADAL_PASSPORT_RETRY=0 turns it off. Every error is caught here. | src/services/passportRetry.js |
| `ADAL_PASSPORT_VISUAL` | `=0` turns it off | Every call is best effort: an error is a null result, never a thrown one. ADAL_PASSPORT_VISUAL=0 turns it off. | src/services/passportVisual.js |
| `ADAL_PASSWORD_TRIES` | `=0` turns it off | no guessing an employee's password (off: ADAL_PASSWORD_TRIES=0) | main.js |
| `ADAL_PASTE_ALL` | `=0` turns it off | A Select2 / Chosen list with no choices while the page asks for nothing (for 1.5 s at most; off with ADAL_PASTE_ALL=0). | src/services/insuranceCertificate.js |
| `ADAL_PASTE_BUTTON` | `=0` turns it off | Windows: PowerShell (STA) with System.Windows.Forms.Clipboard, at most 8 s. Off: ADAL_PASTE_BUTTON=0. | src/services/clipboardRead.js |
| `ADAL_PC_CHECK` | `=0` turns it off | Settings → This PC: the equipment check (off: ADAL_PC_CHECK=0) | main.js |
| `ADAL_PC_REPORTS` | `=0` turns it off | A run working has the internet (runFocus.js): the report waits. Off: ADAL_PC_REPORTS=0. | src/services/pcCheck.js |
| `ADAL_PDF_CHILD` | `=0` turns it off | 2026-11-25), and 1–2 s in which no page was answered. (Off: ADAL_PDF_CHILD=0, read here.) | src/services/pdfText.js |
| `ADAL_PDF_GIVE_UP` | `=0` turns it off | limit twice.) After 2 misses in a row in one check (or within 15 minutes), its other PDFs are not tried; the next check tries again. Off: ADAL_PDF_GIVE_UP=0. | src/services/musanedContracts.js |
| `ADAL_PDF_HELPER` | `=1` turns it on | With the fast CV (cvFast.js) a CV is drawn here at once; another PC only with ADAL_PDF_HELPER=1. | src/services/cvRender.js |
| `ADAL_PDF_HELPER_GUARD` | `=0` turns it off | Never throws; ADAL_PDF_HELPER_GUARD=0 turns the guard off (the old behaviour). | src/services/pdfHelperGuard.js |
| `ADAL_PEER_UPDATES` | `=0` turns it off | this PC is not trusted, and nothing here writes. Off: ADAL_PEER_UPDATES=0. | adal-companion/peerserve.go |
| `ADAL_PHONE_STAFF` | `=0` turns it off | the employee sign-in on the phone (off: ADAL_PHONE_STAFF=0) | main.js |
| `ADAL_PHONE_WATCH_MORE` | `=0` turns it off | with the 30-minute sweep before (off: ADAL_PHONE_WATCH_MORE=0). | src/services/cloudSync.js |
| `ADAL_PHOTO_QUALITY` | `=0` turns it off | Off with ADAL_PHOTO_QUALITY=0 (then the page uses the old Refine). | scripts/bench-cv-quality.mjs |
| `ADAL_PRESENCE` | `=0` turns it off | if myPCID == "" // os.Getenv("ADAL_PRESENCE") == "0" { | adal-companion/presence.go |
| `ADAL_PRESSED_BY_HOST` | `=0` turns it off | Off: ADAL_PRESSED_BY_HOST=0 (the tag as before) / ADAL_PRESSED_RESCUE=0 (no putting right). | src/services/pressedPC.js |
| `ADAL_PRESSED_OWN_BROWSER` | `=0` turns it off | A run pressed on a PC works in that PC's own browser. | src/services/pressedPC.js |
| `ADAL_PRESSED_RESCUE` | `=0` turns it off | a run pressed on a PC no robots answer to (off: ADAL_PRESSED_RESCUE=0) | main.js |
| `ADAL_PROFILE_CHECKS` | `=0` turns it off | passport expiry / age warnings, same passport on the form, sort by passport expiry (frontend lib/profileChecksOn.j | main.js |
| `ADAL_PROFILE_JEV` | `=1` turns it on | - JEV is never asked to make a profile (the PC's own reading, then Gemini). Off: ADAL_PROFILE_JEV=1 | src/services/passportScan.js |
| `ADAL_QUICK_GATE` | `=0` turns it off | --skip-tests             sign without the quick gate (scripts/quick-gate.mjs, about 2 minutes, run before every --sign; ADAL_QUICK_GATE=0 the same) | scripts/build-lan-release.mjs |
| `ADAL_REFINE_DEBLOCK` | `=0` turns it off | Removing JPEG blocks when a photo is refined. | src/services/refineV3.js |
| `ADAL_REFINE_ESRGAN` | `=1` turns it on | The ESRGAN photo enlarger (off unless =1). | scripts/esrgan-check.mjs |
| `ADAL_REFINE_RAW` | `=0` turns it off | twice (5.9 s, 700 MB on two cores). The same pixels, the same result. Off: ADAL_REFINE_RAW=0. | src/services/faithfulRefine.js |
| `ADAL_REFINE_V3` | `=0` turns it off | Off: ADAL_REFINE_V3=0 (the faithful refine, as before). | src/services/refineV3.js |
| `ADAL_REGISTERED_ELSEWHERE` | `=0` turns it off | (firstStage: a Musaned stage; taskGate). Off: ADAL_REGISTERED_ELSEWHERE=0 (failed, as before). | src/services/musanedWorkflow.js |
| `ADAL_REPLICA_DELTA` | `=0` turns it off | Companion: copying only the changed parts of the database from the first PC. | adal-companion/replicadelta.go |
| `ADAL_REST` | `=0` turns it off | Nothing of it when the robot browser has a window of its own on the screen. ADAL_REST=0 turns it off; any error: | src/services/restPage.js |
| `ADAL_REST_DEEP` | `=1` turns it on | another tab, services/crashedTab.js); ADAL_REST_DEEP=1: the page rests too. | src/services/restPage.js |
| `ADAL_REST_IDLE_TABS` | `=0` turns it off | moment a run takes it (tabManager.setupTab) or a person opens it. A signed-in one is never frozen (its keep-alive keeps the sign-in). Off: ADAL_REST_IDLE_TABS=0. | src/services/siteTabs.js |
| `ADAL_RESTORE_KEEP_KEY` | `=0` turns it off | test: the new PC made a new backup key). Off: ADAL_RESTORE_KEEP_KEY=0. | src/services/cloudSync.js |
| `ADAL_ROBOT_GUARD` | `=0` turns it off | ADAL_ROBOT_GUARD=0 turns it off. Never starts a browser, never shows a window. Every act: a "[guard]" line, counted. | src/services/robotGuard.js |
| `ADAL_ROBOT_PROCESS` | `=1` turns it on | Adal Robots with its window on the screen (the person ticks in it): only in that program (ADAL_ROBOT_PROCESS) and | robots/adal-robots.mjs |
| `ADAL_ROBOTS_BY_SITE` | `=0` turns it off | (insurance, a move) to "Other". Off: ADAL_ROBOTS_BY_SITE=0 (the page as before). | src/services/bySite.js |
| `ADAL_ROBOTS_DB_KEEP` | `=0` turns it off | the file and six PRAGMAs. An idle connection in WAL holds no lock: it stays a minute. Off: ADAL_ROBOTS_DB_KEEP=0.) | robots/adal-robots.mjs |
| `ADAL_ROBOTS_DB_SLOW` | `=0` turns it off | A statement that takes over 1 s is said (ADAL_DB_SLOW_MS), with the latest probe (dbProbe.mjs). Off: ADAL_ROBOTS_DB_SLOW=0. | robots/adal-robots.mjs |
| `ADAL_ROBOTS_DB_TWO` | `=0` turns it off | a write, so one held at the lock no longer stops the others. Off: ADAL_ROBOTS_DB_TWO=0 (one, as before). | robots/adal-robots.mjs |
| `ADAL_ROBOTS_EVERY_PC` | `=0` turns it off | (robots/adal-robots.mjs on a Companion: robotsEverywhere decides which runs it takes). Off: ADAL_ROBOTS_EVERY_PC=0. | main.js |
| `ADAL_ROBOTS_EVERYWHERE` | `=0` turns it off | A Companion's robots take runs while the main PC is off (services/robotsEverywhere.js; off: ADAL_ROBOTS_EVERYWHERE=0). | main.js |
| `ADAL_ROBOTS_EXTRAS` | `=0` turns it off | (ADAL_ROBOTS_EXTRAS=0: the queue only — a scratch copy's test.) | robots/adal-robots.mjs |
| `ADAL_ROBOTS_GATE` | `=0` turns it off | ADAL_ROBOTS_CPU (0.8) the limit, ADAL_ROBOTS_GATE_S (20) the longest wait; ADAL_ROBOTS_GATE=0: no gate. | robots/gate.mjs |
| `ADAL_ROBOTS_HEADLESS` | `=1` turns it on | Windows: the robots' browser has a window off the screen; ADAL_ROBOTS_HEADLESS=1 gives it none at all (Adal Robots | src/services/noWindows.js |
| `ADAL_ROBOTS_HERE` | `=0` turns it off | (its own process) reads it. ADAL_ROBOTS_HERE=1/0 forces it (a test). Off: ADAL_ROBOTS_EVERYWHERE=0 (a Companion's | src/services/robotsEverywhere.js |
| `ADAL_ROBOTS_IN_APP` | `=1` turns it on | itself (ADAL_ROBOTS_IN_APP=1, the server): runClaims directly. Off: ADAL_ROBOTS_EVERYWHERE=0 (runClaims grants all). | main.js |
| `ADAL_ROBOTS_KEEP_ON_BUSY` | `=0` turns it off | Anything else ends it as before. Off: ADAL_ROBOTS_KEEP_ON_BUSY=0. | robots/adal-robots.mjs |
| `ADAL_ROBOTS_LAST_END` | `=0` turns it off | written every 30 s (the time, free memory, runs working) and on a clean stop; the next start reads it and says one line. Off: ADAL_ROBOTS_LAST_END=0. | robots/lastEnd.mjs |
| `ADAL_ROBOTS_LOCK` | `=0` turns it off | (robotsLink.keepRobotsRunning). Off: ADAL_ROBOTS_LOCK=0. | robots/oneCopy.mjs |
| `ADAL_ROBOTS_NETFIX` | `=0` turns it off | its runs were refused as "can't be reached". Off: ADAL_ROBOTS_NETFIX=0. | robots/adal-robots.mjs |
| `ADAL_ROBOTS_NEW_CODE` | `=0` turns it off | token). The launcher, the service or keepRobotsRunning above starts it again on the new code. Off: ADAL_ROBOTS_NEW_CODE=0. | src/services/robotsLink.js |
| `ADAL_ROBOTS_NUDGE` | `=0` turns it off | A run pressed here came in through the copying: this PC's Adal Robots looks at once (robotsNudge.js; off: ADAL_ROBOTS_NUDGE=0). | main.js |
| `ADAL_ROBOTS_PORT_CHECK` | `=0` turns it off | started for nothing each time). Such a one is waited for, not doubled. Off: ADAL_ROBOTS_PORT_CHECK=0. | adal-launcher/robots.go |
| `ADAL_ROBOTS_SPAWN` | `=0` turns it off | The server starting Adal Robots itself (on Linux the service does it; =1 lets the server do it). | src/services/robotsLink.js |
| `ADAL_ROBOTS_THREADS` | `=0` turns it off | set before anything uses the pool (only Node's own modules are loaded above). Off: ADAL_ROBOTS_THREADS=0. | robots/adal-robots.mjs |
| `ADAL_ROBOTS_WINDOW` | `=1` turns it on | Env:   ADAL_ROBOTS_WINDOW=1: its browser on the screen, brought to the front when a person must tick (off: no window) | robots/adal-robots.mjs |
| `ADAL_ROBOT_WINDOW_VISIBLE` | `=0` turns it off | robotWindowVisible: the robot browser is a window on this PC's screen (Windows; off: ADAL_ROBOT_WINDOW_VISIBLE=0 — | adal-companion/robot.go |
| `ADAL_ROLE_BACK_AT_ONCE` | `=0` turns it off | when it returns"; it waited 10 minutes as a Companion, two restarts). Off: ADAL_ROLE_BACK_AT_ONCE=0 (10 minutes, as before). | src/services/sync/roles.js |
| `ADAL_ROLE_STEADY` | `=0` turns it off | not handed back in 10 minutes. Off: ADAL_ROLE_STEADY=0. | src/services/sync/roles.js |
| `ADAL_RTL_GEN` | `=0` turns it off | ADAL_RTL_GEN=0), and this test fails when a page uses a left/right class that rtl.css does not turn. | tests/rtlFresh.test.js |
| `ADAL_RUN_CHOOSER` | `=1` turns it on | (The old choosing of a PC: ADAL_RUN_CHOOSER=1 — off since 2026-12-01, a run works where it was pressed.) | src/services/worker.js |
| `ADAL_RUN_CLAIMS_SWEEP` | `=1` turns it on | A scratch copy in a test (ADAL_RUN_CLAIMS_SWEEP=1): a PC gone mid-run is still failed, "stopped — PC went away". | main.js |
| `ADAL_RUN_FOCUS` | `=0` turns it off | A robot run has the internet (runFocus.js): this round after it (off: ADAL_RUN_FOCUS=0 — the light round below). | src/services/cloudSync.js |
| `ADAL_RUN_PRECHECK` | `=0` turns it off | Off: ADAL_RUN_PRECHECK=0. Any error in the check itself: the run starts, as before. | src/services/runPrecheck.js |
| `ADAL_RUN_TAB_GUARD` | `=0` turns it off | this program opened it or not. Off: ADAL_RUN_TAB_GUARD=0 (only this program's own run tabs, as before). | src/services/siteTabs.js |
| `ADAL_RUN_WHERE_PRESSED` | `=0` turns it off | (The main PC on: still the runs a person pressed on this PC — worker.PRESSED; off: ADAL_RUN_WHERE_PRESSED=0.) | robots/adal-robots.mjs |
| `ADAL_SAFE_FILES` | `=0` turns it off | Written whole or not at all, the one before kept (services/safeFile.js; off: ADAL_SAFE_FILES=0). | src/services/mainPC.js |
| `ADAL_SCAN` | `=0` turns it off | temporary file is removed at once. The picture waits in memory (5 minutes at most) for the page to take it. - ADAL_SCAN=0 turns the whole thing off. | src/services/scanner.js |
| `ADAL_SCAN_AT_ONCE` | `=0` turns it off | (they follow behind, the form fills them in). Off: ADAL_SCAN_AT_ONCE=0 (they waited until DETAILS_BY_MS) | src/services/passportScan.js |
| `ADAL_SCAN_SKEW` | `=0` turns it off | on this PC (it went to the cloud readers: 25 s, or nothing without internet). Off: ADAL_SCAN_SKEW=0 | src/services/passportScan.js |
| `ADAL_SERVER_BUNDLE` | `=1` turns it on | (routes/lanUpdate.js). On again for older Companions: ADAL_SERVER_BUNDLE=1. | src/routes/standby.js |
| `ADAL_SESSION_CLOCK` | `=0` turns it off | Reads only: nothing is typed, nothing sent. Off: ADAL_SESSION_CLOCK=0. | src/services/sessionClock.js |
| `ADAL_SETUP_CHECKLIST` | `=0` turns it off | Settings → Agency: the new agency's setup checklist, read only (services/setupChecklist.js); off: ADAL_SETUP_CHECKLIST=0 | main.js |
| `ADAL_SHORT_WORDS` | `=0` turns it off | Only the words a person needs, the rest behind ⓘ (frontend lib/shortWords.jsx); off: ADAL_SHORT_WORDS=0 | main.js |
| `ADAL_SHOW_WINDOWS` | `=1` turns it on | opens Adal Keep. ADAL_SHOW_WINDOWS=1 shows them again (for a developer, by hand). | src/services/noWindows.js |
| `ADAL_SIGNIN_GATE` | `=0` turns it off | One Musaned sign-in at a time in the office; Google's "Try again later" stops the run and holds the others (signInGate.js; off: ADAL_SIGNIN_GATE=0). | src/services/musanedWorkflow.js |
| `ADAL_SIGN_OUT_ALL` | `=0` turns it off | robots go on), and so do this PC's data, robots, sync and backups. Off: ADAL_SIGN_OUT_ALL=0. | src/services/userLogin.js |
| `ADAL_SITE_MAP` | `=0` turns it off | Off: ADAL_SITE_MAP=0 (callers take their old path). Errors are caught: a failed goTo says why, the caller goes on | src/services/musanedWorkflow.js |
| `ADAL_SITE_PUBLISH` | `=1` turns it on | publish-install.mjs also puts the website's install script online. | scripts/publish-install.mjs |
| `ADAL_SITE_TAB_ADOPT` | `=0` turns it off | the browser itself, never a page that did not answer in time. Off: ADAL_SITE_TAB_ADOPT=0 (as before). | src/services/siteTabs.js |
| `ADAL_SITE_TAB_BLANK` | `=0` turns it off | A free site tab is kept on a blank page in the robot window. | src/services/siteTabs.js |
| `ADAL_SITE_TAB_ONE_ROUND` | `=0` turns it off | which opened the sites the first had not reached yet: Tasheer twice). A round that finds another still going opens none. Off: ADAL_SITE_TAB_ONE_ROUND=0. | src/services/siteTabs.js |
| `ADAL_SITE_TABS` | `=0` turns it off | as before. Looked at once at the start and every 2 minutes (only a missing tab is opened, never one loaded again). Off: ADAL_SITE_TABS=0. Never throws. | src/services/siteTabs.js |
| `ADAL_SLOT_CHECK` | `=0` turns it off | Sync between PCs: checking each PC's place before it copies. | src/services/sync/node.js |
| `ADAL_SPARE_BLANKS` | `=0` turns it off | Looked at with robotGuard's look. ADAL_SPARE_BLANKS=0 turns it off. | src/services/spareBlanks.js |
| `ADAL_SPARE_TABS` | `=0` turns it off | not the robots'. ADAL_SPARE_TABS=0 turns it off; any error: nothing is closed. | src/services/spareTabs.js |
| `ADAL_STAGE_COUNTS` | `=0` turns it off | (ADAL_STAGE_COUNTS=0: off). The tabs read it every few seconds; the chosen check moves a girl, the next read shows it. | src/routes/automations.js |
| `ADAL_STALL_PROFILE` | `=0` turns it off | over 500 ms, a 20 s CPU profile (Node's own, at most once in 10 minutes) says the functions that took the time. Off: ADAL_STALL_PROFILE=0. | robots/dbProbe.mjs |
| `ADAL_STANDBY` | `=0` turns it off | Another PC standing in for the first PC while it is away (and keeping its own server copy). | adal-companion/owndocs.go |
| `ADAL_STATUS_BOARD` | `=0` turns it off | the profiles by status, drag to change (frontend StatusBoardPage); off: ADAL_STATUS_BOARD=0 | main.js |
| `ADAL_STATUS_SWEEP` | `=0` turns it off | "Update all statuses" (one press checks every girl's status). | main.js |
| `ADAL_STEADY` | `=0` turns it off | card and the broadcast all gave nothing, and then with growing pauses (1, 2, 5, 10, 20, 30 min). Off: ADAL_STEADY=0 (as before). | adal-companion/steady.go |
| `ADAL_STEP_POPUP` | `=0` turns it off | Off: ADAL_STEP_POPUP=0 (all), ADAL_BROKER_SEARCH=0 (the search box only). | src/routes/stepPopup.js |
| `ADAL_STEP_TIMES` | `=0` turns it off | One line per step in robots.log (ADAL_STEP_TIMES=0: off): services/stepTimes.js. The functions below are hoisted, so this can sit up here. | src/services/insuranceCertificate.js |
| `ADAL_STOP_ON_PORT_TAKEN` | `=0` turns it off | an own copy whose program is gone first). Off: ADAL_STOP_ON_PORT_TAKEN=0. | main.js |
| `ADAL_STOP_ORPHANS` | `=0` turns it off | Node, never the copy this program runs now. Off: ADAL_STOP_ORPHANS=0. | adal-companion/orphans.go |
| `ADAL_STRICT_PACKAGES` | `=1` turns it on | the update goes on without it. Off: ADAL_STRICT_PACKAGES=1. | adal-companion/lanupdate.go |
| `ADAL_SWEEP_ALWAYS` | `=1` turns it on | 10 minutes; Windows' own notices (fs.watch) come at once as before. (Off: ADAL_SWEEP_ALWAYS=1.) | src/services/docPipeline.js |
| `ADAL_SYNC` | `=0` turns it off | cmd.Env = append(cmd.Env, "ADAL_ISOLATED=1", "ADAL_SYNC=0") | adal-companion/standby.go |
| `ADAL_TASK_GATE` | `=0` turns it off | Not one in line or done already for her (taskGate.js; off: ADAL_TASK_GATE=0). | src/services/firstStage.js |
| `ADAL_TICK_WATCH` | `=0` turns it off | Musaned answers (its code box with the authenticator, or Musaned itself). Off: ADAL_TICK_WATCH=0. | src/services/worker.js |
| `ADAL_TOWER` | `=0` turns it off | /_tower/flag, or ADAL_TOWER=1; ADAL_TOWER=0 turns it off everywhere). | src/services/tower.js |
| `ADAL_TOWN_FILL` | `=0` turns it off | A profile read: an empty living town shows her place of birth (nothing is written). Off: ADAL_TOWN_FILL=0. | src/services/livingTown.js |
| `ADAL_TREE_NPM_NOTE` | `=1` turns it on | main PC's never has the signed bytes and answered the Companions 404 for it (RPFQ8LN, 27–30 Nov). Node never reads it. ADAL_TREE_NPM_NOTE=1: in the list, as before.) | scripts/build-lan-release.mjs |
| `ADAL_UPDATE_ASKS_ROBOTS` | `=0` turns it off | its start). Its /health says how many work. No answer: 0, as before. Off: ADAL_UPDATE_ASKS_ROBOTS=0. | src/routes/systemUpdate.js |
| `ADAL_USER_LOGIN` | `=0` turns it off | sign in with a username and password (off: ADAL_USER_LOGIN=0) | main.js |
| `ADAL_WA_AGENT_PROFILES` | `=0` turns it off | Each agent's ready girls not sent to it yet (waAgentPage.agentProfiles). Off: ADAL_WA_AGENT_PROFILES=0. | src/routes/whatsapp.js |
| `ADAL_WA_BUTTONS_FIRST` | `=0` turns it off | agency can be sent to Adal from the page. Off: ADAL_WA_BUTTONS_FIRST=0 (the old order). | src/services/waLinkCode.js |
| `ADAL_WA_DROP_NOTICE` | `=0` turns it off | waWatch.js — WhatsApp problems a person is told about (review 2026-12-02; off: ADAL_WA_DROP_NOTICE=0). | src/services/waWatch.js |
| `ADAL_WA_FAST` | `=0` turns it off | WhatsApp: the page is told the moment the state changes, a CV send loses its idle pauses, the templates' PDFs are drawn at once, Offs: ADAL_WA_PUSH=0, ADAL_WA_FAST=0. | src/services/whatsapp.js |
| `ADAL_WAFID_STANDBY` | `=0` turns it off | has is closed. A Wafid run loads its page itself. ADAL_WAFID_STANDBY=1: as on any PC. | src/services/sessionKeeper.js |
| `ADAL_WA_GATE` | `=0` turns it off | Off: ADAL_WA_GATE=0 on the main PC (the cv-log answer carries gate: false). | src/routes/waSend.js |
| `ADAL_WA_MESSAGES` | `=0` turns it off | The phone reaches these through its live link to the PC (the same routes as the PC's own page). Off: ADAL_WA_MESSAGES=0. | src/services/whatsapp.js |
| `ADAL_WA_NO_DOUBLE` | `=0` turns it off | No double sends (review 2026-12-02, ADAL_WA_NO_DOUBLE=0 off): two sends of the same CV to the same agent at the same moment (a double click, | src/services/whatsapp.js |
| `ADAL_WA_NOTICE_LOG` | `=0` turns it off | GET /api/whatsapp/notices-log?limit=100 reads the newest. Off: ADAL_WA_NOTICE_LOG=0. | src/services/waNoticeLog.js |
| `ADAL_WA_NUMBER_BOX` | `=0` turns it off | router.get('/whatsapp', async (req, res) => res.json({ agent_limit: await agentLimit(req.app.locals.db), ...stateOf(who(req)), key: who(req), last_number: … | src/routes/whatsapp.js |
| `ADAL_WA_PAGE` | `=0` turns it off | the WhatsApp page instead of the Profiles tab (services/waAgentPage.js); off: ADAL_WA_PAGE=0 | main.js |
| `ADAL_WA_PUSH` | `=0` turns it off | WhatsApp: the page is told the moment the state changes, a CV send loses its idle pauses, the templates' PDFs are drawn at once, Offs: ADAL_WA_PUSH=0, ADAL_WA_FAST=0. | src/services/whatsapp.js |
| `ADAL_WARM_LINES` | `=0` turns it off | (HEAD /favicon.ico) from each such tab, out of sight; never in a tab a run works in, nothing is loaded. ADAL_WARM_LINES=0 turns it off. | src/services/warmLines.js |
| `ADAL_WA_SEND` | `=0` turns it off | Sending WhatsApp messages from Adal Keep. | src/routes/waSend.js |
| `ADAL_WA_SEND_PROFILE` | `=0` turns it off | Profiles to any chat (services/waProfile.js): CV, photos, passport, a short text — only on Send. Off: ADAL_WA_SEND_PROFILE=0. | src/routes/whatsapp.js |
| `ADAL_WATCH_ROBOTS` | `=0` turns it off | Off: ADAL_WATCH_ROBOTS=0 (no button, the route says off). | src/services/watchRobots.js |
| `ADAL_WHATSAPP` | `=0` turns it off | (ADAL_ISOLATED=1, a copy of an agency checked on another PC, or ADAL_WHATSAPP=0) — it | scripts/brain/real.mjs |
| `ADAL_WIFI_EVERY` | `=0` turns it off | wifiSeen: asked every 5 minutes, not with every announcement (netsh is a program started each time). Off: ADAL_WIFI_EVERY=0. | adal-companion/office.go |
