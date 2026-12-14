---
## ROUND 150.2 (trade list) — CC-2 — the 126 trade companies read first; `150-2.json` rewritten (12-14-2026 12:08 CT / 18:08 UTC)

`~/Downloads/_claude-work/applists/150-2.json` is rewritten: the companies of `trade-incomplete.json` are the first rows, then the rest of the 682, then the others. Judge: `rows=170 passed_rows=160 rows_with_fails=0 values_not_in_evidence=0`. Nothing written to production; mail read-only; $0.

**The trade list, said plainly: 42 of 126 companies have a row, and the signatures fill few of the fields that are missing.**
- Missing phone: 4 filled of 59. Missing address: 1 of 110. Missing website: 1 of 62 (as `website_in_signature`). Missing named person: 0 of 4.
- What the 42 rows do carry: 58 phones (most are further numbers for companies that already have one), 32 people with the email they write from, 15 titles.
- Why the 55 unfilled phones are unfilled (measured): 26 have letters whose last lines print no phone at all; 20 have a signature block that prints no phone; 4 have only empty or mailing bodies; 2 print a number the reader does not take (short or unknown format); 2 print a phone once in a block without the sender's name and email (the value rule); 1 has no readable sender. The limit is what these senders print, not the reader.

**Changed for the lead's lists (stated because it goes past "3 newest"):**
- Senders of `trade-incomplete.json` and `real-incomplete.json` are read deeper: up to 8 signatures out of the 40 newest messages. The value rule is unchanged, so more messages can only make "printed in 2 messages" truer.
- Their single-message senders are read too (a single message can still pass the value rule with name and email in the block).
- With no closing word, a block is still read when it opens with the sender's own full name on a line of its own near the end.
- A closing word with nothing under it ("GRACIAS." after a postscript) no longer hides the block above it.

**Whole run now:** senders read 808 · with a signature 568 · with a value 306 · phones 218 · titles 67 · addresses 51 · websites 82 · people named 130 · new senders not in the app 72 (`150-2-new.json`).

22 evidence files of the earlier run are no longer referenced by a row; they hold signature lines only and were left in place.

Tests: 16 in `tests/test_mail_signatures.py`, 195 runner tests pass. Full `verify:local-ci` not run. Still owed: the derived-country rule.

SEAT: CC-2 | ITEM: ROUND 150.2 trade list | CT: 2026-12-14

