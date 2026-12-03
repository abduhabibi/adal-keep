# An agency lost everything: its data onto a brand-new PC (Adal, 2026-11-27)

Proven on this Linux PC with a test agency only. Two Adal Keep instances (the old PC, the new PC), the real
Admin server and page on a stand-in for the online database, and a stand-in for Telegram. Commits on branch
`aisha-recovery` (823cf4ec). Screenshots and the test scripts are in []().

## The steps

1. **The new PC: install Adal Keep (Main installer) and open it once.** Its first start signs its chat in.
   That makes it a new agency online, so it shows up in Admin → Work with its own PC number. Nothing is typed
   about the old agency, and there is no pairing. On this new PC Adal Keep is empty ([0-new-pc-empty.png](0-new-pc-empty.png)).
2. **Admin → Work → click the agency that lost its PC.** Below the table is its **Backup** box: the newest
   backup's time and "N of N documents" ([2-agency-backup-box.png](2-agency-backup-box.png)).
3. **Press "Restore onto another PC…" and type the new PC's number**
   ([3-type-the-new-pc-number.png](3-type-the-new-pc-number.png), [4-number-typed.png](4-number-typed.png)). Press **Restore there**.
   - Admin sends the backup's address and key to that PC through the online relay.
   - The new PC fetches every piece from Telegram itself and checks it. It unpacks the documents and photos
     and stages the database, the account-vault key and the locked secrets.
4. **The new PC restarts by itself (Windows)** and opens with the restored database.
   - Every girl, document and photo is back ([7-new-pc-restored.png](7-new-pc-restored.png), [8-restored-girl-with-photos.png](8-restored-girl-with-photos.png)).
   - Every site password opens.
   - On Linux, restart the service by hand (the restart is Windows-only in the code).
5. **Licence:** Admin → Billing, give the new PC number the agency's paid days.
   - The licence belongs to a PC number, and the backup does not carry it.
   - Until then the new PC is on its own trial (21 days), so the office can work at once.
6. **Companions:** each one connects to the new Main by its new number ("Connect to another PC").
   They knew the old Main's number.

The same works with "Restore on its PC" when the agency keeps its PC (a repaired disk, a reinstall).

## What arrived (measured)

| | old PC | new PC after the restore |
|---|---|---|
| girls | 12 | 12 |
| photos (Photo, Full Body Photo) | 24 | 24, every one byte-identical (SHA-256) |
| site passwords in the vault (Musaned, LMIS) | 2 | 2, both decrypt to the same text, still sealed on disk |
| backup key | yes | yes (after the fix below), so the new PC's next backup goes on with the agency's key |
| licence | trial, PC 091835 | its own: trial until Admin gives the new number its days |

Time for this test agency (7.4 MB): backup 0.95 s, restore 0.55 s, start with the restored database 3.3 s.

## Answers

**What does the new PC need first?**
- The installer, then one start with internet. That gives it its chat account, a new agency online, so Admin
  can reach it.
- Nothing else is typed. Admin gives it the backup key with the restore.
- The licence comes last, in Billing, by the new PC number.

**The account-vault key.**
- It is inside the backup index (`vault_key`), with the locked secrets (`secrets`) and the chat account. The
  index is encrypted with the backup key (AES-256-GCM, scrypt).
- On restore it is staged as `account-vault.key.restored`. On the next start it replaces the new PC's key, and
  the old one is kept as `account-vault.key.before-restore-<time>`.
- Proven: both test passwords decrypt on the new PC.
- Two more copies exist:
  - outside the program folder (`%LOCALAPPDATA%\AdalKeep\keys`, on the same PC only);
  - online in `keep_meta '/_keys'`, locked.
- The backup key itself travels in Admin (`keep_meta '/_backup'.key`), unless sealing (ADAL_BACKUP_SEAL) is on.

**When Telegram is gone, the second sources:**
- **A Companion's locked copy** (every minute, in the office). On the new PC: Settings → Backup → "Restore
  from this Companion", with its address. A Companion also makes the agency's Telegram backup from its copy
  when Main has been off 30 minutes.
- **Every PC's own full copy** (companion-full). The new PC joins the agency from another PC and gets
  everything from it, and the main role moves to it.
- **Online storage** (`sb:` pieces). Backups fall back to it while Telegram cannot be reached. A NEW agency
  cannot read the old agency's online pieces yet (see the gaps).
- The online copy (`keep_meta`) is not a backup: answers for the phones only.

**How long for 2,000 girls and 20 GB?**
- These are estimates, not measured. The work on the PC itself is small: this test restored at about 13 MB/s.
- The download decides, because pieces come one at a time (4 MB each), so 20 GB is about 5,000 pieces:

  | download speed | time for 20 GB |
  |---|---|
  | 5 Mbit/s (Main's Wi-Fi stick) | about 9–10 hours |
  | 20 Mbit/s | about 2.5 hours |
  | 100 Mbit/s | about 30–45 minutes (Telegram's own speed per piece then counts) |

- The database of 2,000 girls (about 100–200 MB) is a few minutes of it.
- From a Companion on the office LAN it is limited only by the LAN.

## Fixed (behind an off switch)
- **Photos were not in the backup.** Everything added in the window is kept under `uploads/`, and the backup
  took only `data/SafeStorage`. Here SafeStorage was empty, so a restore would have brought back the girls
  with none of their photos.
  - Now `uploads/` goes into the same document sets (thumbnails left out; they are made again) and comes back
    to the same place.
  - Test `tests/backupUploads.test.js`. Off: `ADAL_BACKUP_UPLOADS=0`.
  - The first backup after the update sends every photo once: it takes a while on a slow line.
- **The new PC lost the backup key at its restart.** Admin's restore saved the key again, locked with the new
  PC's own vault key, a moment before that key was replaced by the agency's. After the restart nothing opened
  it, and the new PC would have made a new backup key.
  - Now the key the backup brought is kept as it came. Off: `ADAL_RESTORE_KEEP_KEY=0`.
- **For tests:** Telegram's address can be a local stand-in (`ADAL_TELEGRAM_API`, never set on a PC).

## Big gaps (not fixed)
1. **Restore is Windows-only for the restart.** On Linux (this PC's service) it needs a restart by hand.
2. **Sealing breaks Admin's restore.** With sealing on (`key_sealed` instead of `key`), Admin says "no backup
   yet". It would need the escrow key on Adal's PC to unseal first.
3. **Online-storage pieces of another agency.** Telegram file ids work with Adal's shared bot from any PC. But
   a backup that went to online storage (Telegram was down) cannot be read by the NEW agency's account
   (storage rules allow its own folder only). An agency that used its own bot is also not readable with Adal's.
4. **The new PC keeps its own identity.** That means its new PC number, sync id and trust files, a licence to
   move by hand in Billing, and the Companions to reconnect by hand.
5. **Telegram itself was a stand-in here, and so was the online relay between Admin and the PC.**
   - The Admin server, its page and buttons, and the PC's own restore code are the real ones.
   - The relay row was carried by the test, exactly as the PC's relay carries it.
   - Not tried on Windows.
