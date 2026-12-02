# Communication review (Hamza) — branch claude/comm-review from release-1202b (2bc57e88)
One line per finding: what — why it matters — fixed / left (why). Offs are env switches.

1. Two sends of one CV to one agent at once (double click, phone + PC, bulk + single) both passed the "not sent yet" check — the agent got it twice — FIXED: an in-flight lock per girl/agent/template (`ADAL_WA_NO_DOUBLE=0` off). Across two different PCs' WhatsApp accounts it is not covered (each PC has its own session): LEFT, needs a shared claim.
2. A CV WhatsApp accepted but whose record could not be written (database busy) was an unrecorded send — the next click sent it again — FIXED: the record is retried 4 times, then logged and shown as a warning in the answer (same switch).
3. A self video that failed to send left no record (only the answer to that one click knew) — no history of the failure — FIXED: a failed row is written (same switch).
