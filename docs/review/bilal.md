# Final-day review — Settings, new-agency onboarding, Adal Admin (Bilal, 2026-12-02)

Branch `claude/bilal-settings-review` from `release-1202b` (2bc57e88). One line per finding: what, why it matters, fixed / left.

- **No setup checklist for a new agency** — after the first-start wizard nothing tells a new office what is still missing (portals, staff, WhatsApp, backup) → **fixed** 00c7cf14: Settings → Agency → Setup checklist, 6 items done/not with "Set up" links, folds to "✓ All set" (off: `ADAL_SETUP_CHECKLIST=0` / adal-off `setup-checklist`).
- **Agency phones and owner name could never be changed** — asked once in the wizard; Settings only edited the email, so a wrong or changed number stayed forever → **fixed** ef7340a9: Settings → Agency → Agency details (owner, 3 phones; at least one phone kept) (off: `ADAL_AGENCY_DETAILS=0` / adal-off `agency-details`).
- **The agency name stays read-only** — the licence and the online copy know the agency by it → **left** on purpose; a rename needs Adal (Admin) to change both sides together.
- **The last Admin could be deleted** — the agency would be left with nobody able to manage employees, roles and Settings → **fixed** 9488b9d1: refused with a plain reason, the Employees page shows it (off: `ADAL_LAST_ADMIN_GUARD=0`).
- **Employees page hid the server's reason on a failed delete** — always "could not delete" → **fixed** 9488b9d1 (same commit).
- **Admin day-21 "Paid / OK" used the browser's prompt()** — once the browser blocks a page's prompts (the panel's own note at `ask()`), the button silently did nothing → **fixed** 1f28ed15: the panel's own dialog, a wrong number is said (off: localStorage `adm:day21-native` = 1). Not clicked through in a live Admin (needs its Supabase); syntax checked only.
- **Admin agency list** — health light, last seen, version per PC (with ✓ for newest and ⟲ rolled back), Lock/Unlock both behind a confirm with reason, lock history → **checked, nothing to fix**.
- **"Agency accounts" in Admin** — the agencies' sign-in accounts (username + password) do not exist yet; that is the owner's "Next: login + Supabase" item, to be done only after the open items → **left**.
- **Help button shows only where the Control tower is open** (`ADAL_TOWER=1`, the "Test agency", or Adal's signed flag) — most agencies have no Help button at all → **left**: opening the tower per agency is an Adal decision in Admin → Fleet; no code change needed. No Adal support phone/WhatsApp number is in the code, so none was invented for a contact line.
- **Brokers** — delete has a confirm and keeps the profiles → **checked, nothing to fix**.
- **Portals: one agency password** (earlier today, 91711e9a, already in release-1202b) — **done**.

Tests added: `setupChecklist.test.js`, `agencyDetails.test.js`, `lastAdmin.test.js` (all pass, with `staffRoles.test.js`). The full gate is left to integration (7 helpers on this PC).
