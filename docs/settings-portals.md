# Settings → Portals (2026-12-02) — off: `?adal_off=portals` (or localStorage `adal-off` holding `portals`)

- **Settings → Portals** now holds every site account in one card ("Accounts"): LMIS, Musaned, Tasheer, Insurance (FetaP), Enjaz. Add, edit,
  delete, make default — the same lists and the same vault as before (`/lmis/accounts`, `/musaned/accounts`, `/tasheer/accounts`,
  `/insurance/accounts`, `/visa/accounts`): nothing is copied, nothing recreated, no password moves. Musaned's authenticator, Wafid and the
  insurance card were already on this tab; WhatsApp and Telegram moved here from Integrations (`?tab=whatsapp` opens Portals).
- **Profile page / AI actions**: the account pickers there (`pickOnly`) only pick one by name; no "+ Add", edit, delete and no password chip
  (`SignInChip`, `AccountPassword`) any more.
- Off: the profile page shows and edits accounts as before, and WhatsApp/Telegram sit in Integrations again. Code: `components/PortalAccountsCard.jsx`,
  `lib/portalAccounts.js`; the two pickers got two props that default to the old behaviour.
