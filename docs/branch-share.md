# Branches: one password, one-click profile sharing (2026-12-02)

**What was chosen and why.** Two branches link with **one link password**. One branch presses *Make a link password*
(Settings → Agency → Branches). Its PC makes a long random password (`LINK-XXXX-XXXX-XXXX-XXXX`), good for a day and
usable once. The other branch types it in, and the two agencies are linked both ways. Supabase keeps only the password's
SHA-256. Both PCs make the same secret key from the password and keep it in their synced settings.

A profile is shared with **Share to branch** on her page. Her whole profile is packed: the text, every document, and her
photos exactly as they are, never made smaller. The pack is locked with that key (AES-256-GCM). It is then sent in
pieces of up to 19 MB with Adal's bot to **the sender's own Telegram channel**, the same one its backups already go to.
A tiny row in Supabase tells the other branch that something is waiting and gives the ids of the pieces. Within a few
minutes the other branch's PC fetches the pieces with the same bot and unlocks them. It takes her in with the existing
branch merge: matched by passport, nothing it already has is overwritten, and no document is added twice.

**Why not one shared Telegram channel for both?** A bot never sees its own posts, and every PC uses the same bot, so a
small mailbox would be needed anyway. Linking channels would also mean adding each other to private channels by hand.
With this design:
- Linking takes one password and nothing else.
- Telegram carries the large files, with no size worry in Supabase.
- Supabase knows only "who sent to whom, when". Neither Telegram, Supabase nor Adal can read a profile: only the two
  linked branches hold the key.

## Several at once (2026-12-02, the owner: "select it and click send")
On the Profiles list, select girls → **Send to branch** → tick one or more linked branches → **Send**. Each girl goes to
each branch exactly as the single Share does, one after another in the background, with progress shown. A resend
adds nothing twice: she is matched by passport and her documents by their contents. Her page shows "Sent to <branch>"
(settings `branch_sent`, synced). The off switch is the same.

## Parts and off switches
| Part | Where | Off |
| --- | --- | --- |
| Link / share / take in | `adal-keep-backend/src/services/branchShare.js`, `src/routes/branchShare.js` (one mount + one start line in `main.js`) | `ADAL_BRANCH_SHARE=0` |
| Settings card, profile button | `adal-keep-frontend/src/components/BranchShare.jsx` (one line each in `SettingsPage.jsx`, `ProfileDetailPage.jsx`) | `adal-off` = `branchshare` |
| Online rules | `adal-admin/supabase/keep-branch-share.sql` (run once in the SQL Editor) | — |
| Admin: linked branches on each agency's page | `adal-admin/server.mjs` `GET /api/branch-links`, `public/shell.js` `branchLinks` | (shows nothing until the SQL is run) |

Taking in runs on the agency's main PC only. Its other PCs get her by their normal sync.

Permissions:
- Linking needs *change settings*.
- Sharing needs *export and back up*.
- Phones are refused by the SQL.

## Tests
- `tests/branchShare.test.js`: two agencies' databases with a stand-in Telegram and a stand-in Supabase. It checks that:
  - a link is made with one password, both ways, and the password cannot be used twice;
  - a shared profile arrives with its text, documents and photos byte for byte;
  - what Telegram holds is locked;
  - sharing again duplicates nothing and overwrites nothing;
  - after unlinking, nothing more can be sent;
  - the off switch works.
- `tests/branchShareSql.test.js`: the SQL on a local Postgres. It checks that:
  - the link works both ways;
  - a phone is refused;
  - the tables cannot be read directly;
  - the mailbox works;
  - unlinking works;
  - the wrong-try limit and the open-password limit hold.
