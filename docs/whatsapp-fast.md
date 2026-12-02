# WhatsApp: instant state, faster CV sending, a list per agent (2026-12-02) — branch `claude/whatsapp-fast` from 925a0d63

1. **Connected, shown at once** (`ADAL_WA_PUSH=0` off). Every change of WhatsApp's state (QR, code, signing in, ready, error) is announced on the
   /api/changes stream as table `whatsapp_state` (`setState` in `services/whatsapp.js`); the Connect card and the WhatsApp link page ask again the moment they
   hear it (they used to look every 1.5 s while linking and every 15 s once ready). The phone gets it over its live link as before.
2. **Fast CV sending** (`ADAL_WA_FAST=0` off). Where the time went: a 1.5-3 s "person's pace" pause after EVERY message (also after the last one and
   between two templates), the PDFs drawn one after the other as each message came, the file read and encoded again for every agent. Now: no pause after the
   last message, a 0.4-1.0 s pause between different chats (1.5-3 s stays between messages to the SAME chat), all templates' PDFs drawn at the same
   time at the start (a failed one only fails its own sends), the file encoded once per template. Photos/PDFs are never resized or recompressed.
   Measured with the numbers of the code (mocks): 1 girl, 3 agents, 2 templates: idle pauses 13.5 s -> 8.15 s; 4 templates drawn in 121 ms instead of 480 ms.
   NOT measured on a real WhatsApp (no linked account here): the real send (upload) time of a PDF is WhatsApp's and the line's.
3. **Ready for each agent** (`ADAL_WA_AGENT_BOARD=0` off). `GET /api/whatsapp/agents/ready`: for each active agent, the girls in Waiting with a CV that have not been
   sent to that agent. The WhatsApp page shows "Ready for each agent": tick some or all, Send (the usual bulk send, to that agent only). Not unit-tested against a
   real database (it needs the journey of each girl); the pieces it uses (`available`, `whatsapp_sends`) are the existing ones.
Tests: `tests/waFast.test.js`; the 17 existing WhatsApp tests pass. The quick gate failed ONE test, "in a real browser" (robotGuard), on its 60 s limit while
the PC's load average was 35-50 (other sessions' runs); that file alone passes (52 s). Not caused by these files.
