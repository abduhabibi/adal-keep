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
