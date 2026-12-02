# Every PC works on its own copy, always (2026-12-02)

The owner (Adal Nuzla's two office PCs, DESKTOP-1ACAO6S and DESKTOP-10RD4GN):
> "I don't want it to ask me to work on this PC or that PC. I need it to work on this PC always, whether that PC is on
> or off, just update each other on updates and files." — "adal keep tells me to reload itself again and again."

## What changed
| Part | Where | Off switch |
| --- | --- | --- |
| A Companion's window works on its own full copy once it has joined and answers, **also while the other PC is on**. It leaves the copy only after a minute of no answer (a server restarting after an update does not move the window) | `adal-companion/ownalways.go`, one branch in `full.go` `fullLoop` | `ADAL_OWN_ALWAYS=0`, or a file `own-always-off` in `C:\AdalKeepCompanion` |
| A new window opens the own copy first; the other PC is used only when the own copy is not there | `adal-launcher/ownfirst.go`, three lines in `direct.go` `firstAnswering` | the same two |
| A window still on the other PC's pages moves to the own copy by itself, with no "The other office PC is not answering · Work on this PC's copy" note. With no own copy, it moves to the online pages when the other PC stops answering. The "The other office PC is on · Open it" note is gone the same way | `adal-keep-frontend/src/lib/companionOnline.js` (`watchOwnCopy`), `lib/companionDirect.js` | `adal-off` = `ownalways` |
| A reload or a move happens by itself only when nobody is typing (20 s with no key or click, and no text box in use), and at most once in 30 minutes in a window. "Adal Keep was updated · Open the new version" is no longer shown: the new version opens that way | `adal-keep-frontend/src/lib/quietMove.js`, `components/UpdateBanner.jsx` | `adal-off` = `quietmove` |

Unchanged:
- The copying itself: `sync/engine.js` both ways, field by field. A clash keeps both (merged twins, documents by content), and nothing is deleted.
- The updates going from PC to PC, and which PC holds the main role (robots, backups, the phones' online copy).
- A PC without the full copy works as before.

## Tests
- `adal-companion/ownalways_test.go`: the window goes to the own copy once it is ready and stays through a short silence. It leaves after a minute of no answer, comes back when the copy is ready again, and both off switches work.
- `adal-launcher/ownfirst_test.go`: the own copy is opened first, and both off switches work.
- `adal-keep-backend/tests/quietMove.test.js` (in the quick gate):
  - nothing happens while someone types or uses a text box;
  - at most one reload in 30 minutes, whatever asks for it, so there is no loop;
  - none of the notes is shown with the switch on;
  - the off switch works.
