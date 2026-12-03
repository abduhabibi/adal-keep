# Final review — security, accounts, licence and lock (Umar, 2026-12-02)

Branch `claude/umar-review` from `release-1202b` (2bc57e88). Each fix is behind its own off switch; only my own and
related tests were run (the full gate is run at integration).

| # | Finding | Why it matters | State |
|---|---|---|---|
| 1 | The lock screen showed the number of the PC whose licence it followed ("PC 028043"), as if it were this PC's | Nobody could tell which PC was locked or why | **Fixed** b7de9eca: "This PC N", and "Adal Admin locked this PC" or "Adal Admin locked the office PC M; this PC follows it", with the lock's time (`ADAL_LOCK_WHY=0`) |
| 2 | An old kept lock (another PC's licence) locked a PC until its Unlock arrived | A lock with no Lock pressed now (the 2 Dec 16:46 lock is likely this) | **Fixed** earlier (claude/lock-live-word 30d967d1, in release-1202b): the agency's current word "open" from another PC wins (`ADAL_LOCK_LIVE_WORD=0`). Left: with every other PC off and no internet, an old kept lock can still show until the Unlock comes |
| 3 | Only a signed Adal lock can lock (own licence, or a kept agency licence); trial, day 21, sign-out, Supabase quota, robot hold do not | The owner's rule | **Checked**, no change needed |
| 4 | No record of who changed or deleted what | Disputes, mistakes and misuse cannot be traced | **Fixed** 6ed397bb: audit_log — every change that went through: who, from where, what, her profile, field names only (never values); 180 days; on Employees for who may manage staff (`ADAL_AUDIT_LOG=0`) |
| 5 | Secrets could reach server.log / PC reports / sent logs if any line ever printed them (none found printing one today) | Logs leave the PC (reports, support) | **Fixed** 32f3e715: every console line redacts JWTs, Bearer tokens, API keys, password / token / otp values (`ADAL_LOG_REDACT=0`) |
| 6 | POST /api/companion/ingest is open to any computer on the office network with no key, and attached a file straight into any girl's field (Passport too) by her number; a suspended computer got through | Anyone on the Wi-Fi could replace her documents | **Fixed** 1b40678e: from a computer not approved the file goes to the file tray only; suspended → refused (`ADAL_INGEST_GUARD=0`). Note: a Companion pinned with ADAL_PROFILE_ID also lands in the tray now (it sends no PC key) |
| 7 | Employee passwords (device-login) and the older /api/auth/login had no limit on wrong tries | A password could be guessed at the screen | **Fixed** 26709d18 + next commit: 8 wrong in 10 min per employee / username per computer → wait (`ADAL_PASSWORD_TRIES=0`). The agency sign-in had its limit already |
| 8 | Every other route: another computer needs this PC's Yes (networkGate), every change needs a signed-in employee with the toggle (staffGuard) | The base of API auth | **Checked**: the open list is only status, pairing and sign-in pages; /api/messaging/ai/event is open but has no route behind it (404) |
| 9 | middleware/auth.js gives every request "owner" | Looks alarming | **Left**: it only fills req.auth for old routes; the real checks are networkGate + staffGuard (above). Removing it would break routes that read req.auth |
| 10 | The agency sign-in never expires (only Log out or Admin's "sign out all") | A lost phone stays signed in | **Left**: the owner chose long-lived sign-ins (2026-12-01); Admin's sign-out-all (epoch) ends them all. Suggest: an idle limit as a choice in Admin |
| 11 | Password reset by Admin: the agency account is made and reset in Admin; employee passwords are set by the agency's admin on Employees | — | **Checked**, exists |
| 12 | Roles: Admin / Office / Data entry presets with toggles (delete, templates, robots, settings, staff, export); checked on the server for every change | — | **Checked**, exists. Left: roles do not hide what may be *seen* (every employee sees every profile) — a bigger change, not for the last day |

## The clock ("Open until") and the security list — 2026-12-03

Branch `claude/umar-clock` from `release-1202c` (c19b787a). Every piece has its own off switch.

| Piece | What | Tested | Off |
|---|---|---|---|
| Open until (PCs) | Adal's signed date per agency in its own file `licenses/<main PC>.clock.json` (an older PC never meets a licence it cannot read), kept in the shared settings so all PCs open / close together; 21 days from the first start, not before 2026-12-24; trusted time never goes back, follows Supabase's clock (the steady timer while running: a PC clock moved ahead or back does not count); line at 7 / 3 / 1 days; 3 red grace days; then view-only | `openClock.test.js` (fake clock: every boundary, forged / older files, never ends, never lock, the trusted time) | `ADAL_CLOCK=0`; per agency "never lock" |
| View-only | the server refuses every write (POST / PUT / PATCH / DELETE) except signing in / out, the code, the PCs' copying, status, print / preview / export; no new robot run is picked (a working run finishes); no WhatsApp message (person or automatic); nothing deleted; Admin's Lock untouched; Telegram is only the backup and goes on | `openClock.test.js` (10 write routes refused, 7 allowed, the robot queue, WhatsApp) | `ADAL_CLOCK=0` |
| 5-digit codes | one secret per agency (made by Admin, in the signed file), a code per choice (+1 / +3 / +6 / +12 months / never) changing every 30 s; ±2 steps; each once; the grant (HMAC with the secret) copied to the other PCs, an edited one ignored; 6 wrong codes / 10 min | `openClock.test.js` (right, wrong, reused, too old, drift, tampered grant, never) and `clockAdmin.test.js` (Admin's shown code opens the PC) | `ADAL_CLOCK=0` |
| Admin "Open until" | panel per agency: +1 / +3 / +6 / +12, a date, never ends, never lock, signed with the licence key, PC nudged; the codes shown live | `clockAdmin.test.js` end to end on the pretend Supabase | — |
| Admin two-step | authenticator-app code after the password (TOTP, QR code the first time), once each, ±1 step; lost phone: remove `ADMIN_TOTP_SECRET` from adal-admin/.env | `adal-admin/tests/twoStep.test.mjs` (RFC 6238 vectors, the whole sign-in, wrong / used code) | `ADMIN_TWO_STEP=0` |
| Idle sign-out | the signed-in employee is signed out after N minutes with no mouse / key / touch; Settings, default 30, 0 = never | `idleSignOut.test.js` (the setting); the window's timer not tested in a browser | `ADAL_IDLE_SIGNOUT=0` |
| See / change / delete | two new role toggles (see profiles and documents; add and change profiles), on for every role and roles saved before; checked on the server | `permsSeeChange.test.js`, `staffRoles.test.js` (3 assertions updated for the new toggles) | `ADAL_PERMS_SEE_CHANGE=0` |
| Audit + erase | the change log now writes into the one audit_log table (it used its own columns, which that table does not have: nothing was written on a real PC); "Erase her data" shows in the same list | `auditLog.test.js` | `ADAL_AUDIT_LOG=0` |

Left / to do by a person:
- **Starting dates** need Admin's clicks once this is installed (I did not write to the live Supabase): Test agency → "never ends"; Adal Nuzla → date 2027-06-03. Without them, every agency is on the 21-day start: open until 21 days after this version first runs there (never before 2026-12-24), then 3 grace days, then view-only.
- The per-employee page is the roles table (each employee has a role); there are no per-person overrides.
- Peer (LAN) time is not used for the trusted time: only Supabase's clock and this PC's steady timer.
- Not tested in a browser: the line, the code box, the Admin panel's look, the idle timer. Not run on the office PCs.
