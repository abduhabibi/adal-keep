# Sign-in codes from one Adal number — setup checklist

What it does: one Adal phone (its SIM gets the SMS sign-in codes of many accounts and agencies) hands each code to
Adal's router in Supabase. The router gives it to the **one** sign-in waiting for it, and the code shows on every
Adal Keep PC and phone of **that agency only**, as `LMIS · <account> · code 123456`. A person types it into the page;
no robot types it. A code that matches no single waiting sign-in is kept 10 minutes and seen only in Admin →
PCs / Fleet → Sign-in codes.

Nothing below has been run. Ask the owner before each Supabase step.

## 1. Supabase (Dashboard → SQL Editor → paste → Run), in this order

1. `adal-admin/supabase/keep-users.sql` — the username + password sign-in (needs `keep-sync.sql`, already run).
2. `adal-admin/supabase/code-router.sql` — the code router: `adal_code_waits`, `adal_code_deliveries`,
   `adal_code_loose`, `adal_code_phones`, `adal_route_code(…)`, `adal_code_site_busy(…)`. Safe to run again.
   Each agency reads and writes only its own rows; loose codes are Adal's only; everything is deleted after 10 minutes.

   Tested on a plain Postgres before: `psql -f adal-admin/supabase/tests/code-router.test.sql` → "all checks passed".

## 2. Make the Adal phone the codes phone

The phone signs in with its own Supabase user (made when it was paired). Find its user id: Admin → PCs / Fleet →
Sign-in codes shows nothing yet; Supabase → Authentication → Users (the phone's row), or the agency's phones list.

Then either Admin → PCs / Fleet → **Sign-in codes** → "The phone's user id" → **Make it the codes phone**, or in SQL:

```sql
insert into public.adal_code_phones (user_id, name)
values ('<the phone user''s id>', 'Adal codes phone')
on conflict (user_id) do nothing;
```

Only a phone in this table can hand in codes (`adal_route_code` refuses every other account).

## 3. On the Adal phone

1. Install phone app **2.04 (105)** (`adal-keep-backend/src/phone-app/AdalKeep.apk`, same signing key: it installs
   over 2.03 / 2.02).
2. Sign in with the username and password (the new start page), paired to Adal's own Adal Keep.
3. Settings → This phone → **Send LMIS codes to Adal Keep** → on. Android asks for SMS: **Allow**.
   (No Allow shown: Android → Settings → Apps → Adal Keep → ⋮ → Allow restricted settings, then Permissions → SMS.)
4. Below it: **This phone receives codes for all agencies** → on.
5. Optional, for two numbers in the phone: SIM 1 / SIM 2 numbers — a code then goes to the sign-in whose page showed
   that number's last digits.

The phone sends only the code, the site's name, the sender, the SIM slot, its number and the time — never the message.

## 4. The office PCs

Nothing to set: from the release with `codeRouter.js` (central part) every PC with a robot at a code page publishes its
wait and takes back its agency's codes every 3 s. Off on a PC: `ADAL_CODE_CENTRAL=0` (central) / `ADAL_CODE_ROUTER=0`
(all of it).

## 5. Check it

1. Start an LMIS run on an office PC; at LMIS's code page Admin → Sign-in codes shows it under "Waiting for a code".
2. The code SMS arrives on the Adal phone → within a few seconds every Adal Keep window of that agency shows
   `🔑 LMIS · <account> · code …` (a minute on the screen, then in the 🔔 list), and its phones get a push.
3. A person types it into LMIS; the run goes on by itself.

## Sites

| Site | Code by SMS | Hooked |
|---|---|---|
| LMIS | at sign-in | yes — the run waits for the person; a second LMIS sign-in waits while one waits for its code (all agencies) |
| Wafid | after "Save And Continue" (a person's step) | yes — the wait is recorded when the run hands the form to the person (10 minutes) |
| Musaned | the authenticator app; SMS only if Musaned's page says so | yes, only when the page says SMS |
| Tasheer | no SMS — a picture captcha | nothing to hook |
| Enjaz | no SMS — a picture captcha | nothing to hook |
