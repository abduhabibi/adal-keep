# A girl chosen is told at once (2026-11-30) — `ADAL_CHOSEN_NOTIFY=0` turns it all off

- The contracts check no longer shows its progress on the Profiles page bar (the "Checking on … / Last checked" line, the Cancel button);
  it still runs by itself every hour. "Check now" (a person's click) still shows its progress. (`GET /api/contracts/check` says `quiet: true`.)
- The moment the check saves a girl who is newly chosen or whose stage changed (not cancelled/rejected), `services/chosenNotify.js` makes ONE notice:
  - the 🔔 list (a tasks row, key `chosen|<profile id>|<STAGE>`: the same change is never told twice);
  - every window of every PC (Main and Companions load Main's server) shows a 3-second toast with her name and stage; a click opens her profile
    (`components/ChosenToasts.jsx`, asks `GET /api/tasks/chosen?after=<last seen id>` every 5 s; a window that never saw one starts from now);
  - the paired phones: a live-channel message `{ t: 'chosen', profile_id, name, stage, title }` and a Firebase data push `{ type: 'chosen', … }`.
- Told when the check READS it (inside the scan loop, right after the girl is saved), not at the end of the whole check.
- NOT changed: the gap between checks stays one hour. Main's robots.log shows the check twice stopped at its 30-minute limit and ~100 PDFs
  in a row taking 30 s each; a shorter gap would put checks back to back on Main. (The step-time lines will say what a check costs now.)
- Phone app: the push and the live message carry the name and stage, but adal-phone must show a `chosen` message as an Android notification
  (opens her profile): that is app code and a phone build, not done here. Until then the phones still see the notice in the 🔔 task list.

## Counts on the stage tabs, and a profile for every chosen girl (2026-11-30)
**Counts (`ADAL_STAGE_COUNTS=0` off).** `GET /api/automations/stage-counts` — ONE grouped count on `profiles.musaned_stage`, not the girls — gives
the number on each Musaned contract stage and a total. A strip on the Profiles page (`MusanedStageCounts.jsx`, under the phase tabs) shows
"EPRO Approval (12) · EPRO Approved … · Total (n)" and asks again every 8 s, so a girl the chosen check moves shows on her new stage a moment later.
I could not find the tab strip of the owner's screenshot in this code (those stage names are the server's `STAGES`, whose old "Stage" filter
was removed from the lists): the strip is a new, plain one. If the tabs are elsewhere, the same endpoint feeds them.

**Chosen girl with no profile (`ADAL_CHOSEN_MAKE_PROFILE=0` = the old rule, never created).**
Already there: the check reads the Employment Requests list (direct data call), finds each girl by contract number, then passport, then her
name; it had the code to make a profile from the list and the candidate's contract data (`profileFromRequest`), but the passport-only rule
(2026-11-26) kept it off. Now on by default:
- a chosen girl found by none of those is made from what Musaned shows: name, passport number, request number, stage, employer (name, ID),
  visa number, job, payment (the contract's other details come with the contract read, as for any girl); nothing is invented;
- never twice: a profile with her passport (or her ID) already, whoever made it, is hers and is only updated;
- the notes say "Made from Musaned — needs her documents (passport scan, photos, CV)"; no picture is asked for or saved, so Photo and
  Full Body Photo stay empty (a person's);
- told once: "New chosen girl: <name> — profile made" (🔔 list, windows' toast, phones), then the usual stage notices on later changes.
The old test rule ("a girl not here is not made") moved to `ADAL_CHOSEN_MAKE_PROFILE=0` in `tests/chosenList.test.js` and `tests/passportOnly.test.js`.
