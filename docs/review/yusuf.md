# Robots review — Yusuf (2026-12-02, branch claude/yusuf-review from release-1202b)

One line per finding: what · why it matters · fixed (commit, off switch) or left (why).

- A "running" run whose PC died stayed "running" until that same PC started again · its card said "working", nobody could start it again · **fixed** 01384d05: every 5 min any PC ends a run silent 30 min that is not its own working one, with "look whether it is saved on the site, then start it again" (`ADAL_ORPHAN_SWEEP=0`).
- Failed runs showed the browser's words ("Target closed", "Navigation timeout of 60000 ms exceeded") and no next step · staff could not tell what to do · **fixed** 079286c1: plain words + next step on the run card and the AI-actions list; the run and its log unchanged (`adal-off plain-failures`).
- While a run works the card said only "working in its own browser tab" · the person did not know what is happening now · **fixed** (next commit): a "Now: …" line with its latest step from its own log (`adal-off now-line`).
- Runs pressed on a PC tagged with the typed name ("Pressed on Office PC") waited for ever · **fixed earlier** in release-1202b (pressedPC.js: computer name, putting right every 30 s, the main PC's own browser).
- A run's tab closed by another program sharing the browser (Yusra's robots closing the main PC's run tab) · **fixed earlier** (run-tab guard, `ADAL_RUN_TAB_GUARD=0`).
- "Requesting main frame too early!" · false "went away" · slow start of a pressed run · **fixed earlier** (frameSafe, pcAnswers grace, robots nudge).
- Proof on a real PC · **fixed earlier**: scripts/robot-selftest.mjs (PASS on Yusra's PC, 1 and 2 at once).
- A run's `updated_at` is not moved by its log lines (writeLog writes only the log) · other checks that read `updated_at` as "last sign of life" are misled · **left**: the new sweep reads the log's own times instead; changing writeLog touches every run's write path on the final day.
- The main PC can still drive a Companion's browser for a run whose `on_device` is set when that Companion's own robots are not up (old path, chooser era) · needed when a Companion has no robots, risky when it has · **left**: no live signal yet of a Companion's robots being up on the main PC (adal-companion's announcement would need to carry it — a release of adal-companion).
- Staff by hand that the robot could prepare: the Wafid slip after FIT and the insurance fetch are already queued by themselves; Tasheer has no status reader (no SMS, picture captcha) · **left**: a Tasheer reader needs its sign-in (a person's captcha) — not without a person.
- Capacity and parallel runs · checked: 1–10 by capacity.js, one lane per site and account, one sign-in per site in the office (signInGate), never two runs on one girl · nothing found to change.
- Run history · checked: every run has its row (who, where, how it ended); the PC name now is the computer name · nothing found to change.
