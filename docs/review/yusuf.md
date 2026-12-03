# Robots review — Yusuf (2026-12-02, branch claude/yusuf-review from release-1202b)

One line per finding: what · why it matters · fixed (commit, off switch) or left (why).

- A "running" run whose PC died stayed "running" until that same PC started again · its card said "working", nobody could start it again · **fixed** 01384d05: every 5 min any PC ends a run silent 30 min that is not its own working one, with "look whether it is saved on the site, then start it again" (`ADAL_ORPHAN_SWEEP=0`).
- Failed runs showed the browser's words ("Target closed", "Navigation timeout of 60000 ms exceeded") and no next step · staff could not tell what to do · **fixed** 079286c1: plain words + next step on the run card and the AI-actions list; the run and its log unchanged (`adal-off plain-failures`).
- While a run works the card said only "working in its own browser tab" · the person did not know what is happening now · **fixed** 436e6f9d: a "Now: …" line with its latest step from its own log (`adal-off now-line`).
- Runs pressed on a PC tagged with the typed name ("Pressed on Office PC") waited for ever · **fixed earlier** in release-1202b (pressedPC.js: computer name, putting right every 30 s, the main PC's own browser).
- A run's tab closed by another program sharing the browser (Yusra's robots closing the main PC's run tab) · **fixed earlier** (run-tab guard, `ADAL_RUN_TAB_GUARD=0`).
- "Requesting main frame too early!" · false "went away" · slow start of a pressed run · **fixed earlier** (frameSafe, pcAnswers grace, robots nudge).
- Proof on a real PC · **fixed earlier**: scripts/robot-selftest.mjs (PASS on Yusra's PC, 1 and 2 at once).
- A run's `updated_at` is not moved by its log lines · **fixed 2026-12-03** 4a62dae0: while running, at most once a minute (`ADAL_LOG_TOUCHES=0`); tested logTouch.test.js.
- The main PC could drive a Companion's browser while that Companion's own robots were up · **fixed 2026-12-03** 5683110e: adal-companion announces `robots: true/false`; such a run is handed to that PC's robots (`ADAL_ANNOUNCE_ROBOTS=0`, `ADAL_NO_REMOTE_WHEN_ROBOTS=0`); tested go TestRobotsUpAnnounced, companionRobotsUp.test.js. Needs the new adal-companion.exe.
- Staff by hand that the robot could prepare: the Wafid slip after FIT and the insurance fetch are already queued by themselves; Tasheer has no status reader (no SMS, picture captcha) · **left**: a Tasheer reader needs its sign-in (a person's captcha) — not without a person.
- Capacity and parallel runs · checked: 1–10 by capacity.js, one lane per site and account, one sign-in per site in the office (signInGate), never two runs on one girl · nothing found to change.
- Run history · checked: every run has its row (who, where, how it ended); the PC name now is the computer name · nothing found to change.

## 2026-12-03 — branch claude/yusuf-night (from release-1202c c19b787a)

- (20)+(21) Every girl's status every night, PCs free by day · **done** 81cb95f3: once a night in the window set (Settings → Portals → Robots at night, 01:00–05:00 by default) "Update all statuses" runs by itself — Musaned's whole list once (each girl's Musaned status; a chosen girl moves to her stage), LMIS's list once, the Wafid tab's girls one at a time; read only, one site after the other, no new sign-in. "Night only" (off by default) holds the 5-minute Musaned/LMIS reads for the night (`ADAL_NIGHT_CHECKS=0`). Tested nightChecks.test.js (window across midnight, once a night, night only, settings), selectionCheck.test.js as before.
- (22) Tasheer with a person's help · **done** acb8bbf6: at the picture check the run's tab comes to the front in the robot window; letters the person types into the page are seen and the robot presses LOGIN/Confirm once; the notification's way still works; the robot never reads the picture (`ADAL_TASHEER_IN_WINDOW=0`). Tested tasheerInWindow.test.js (headless stand-in page), tasheerFast/tasheerUpload as before.
- (23) How the robots did · **done** c559401c: on the Robot history page, each site's success rate (14 days), done/failed, average time, its last days and top failure reasons in plain words (`ADAL_ROBOT_RESULTS=0`, adal-off robot-results). Tested robotResults.test.js; frontend built.
- Not tested on a real PC: the night run itself (needs a night and signed-in sites), Tasheer's real picture check, the Companion announcement (needs the new .exe).
