---
## ROUND 150.2 — CC-2 — profiles from the correspondents' own email signatures (12-14-2026 12:05 CT / 18:05 UTC)

Owner order. Nothing written to production; $0; the Mail index and the message files were opened read-only; no message body was copied — the evidence files hold signature lines only.

**Files for the lead (complete, not a first batch — the whole run takes 13 seconds):**
- `~/Downloads/_claude-work/applists/150-2.json` — 143 company rows, source `owner_mail`. Judge: `rows=143 passed_rows=133 rows_with_fails=0 values_not_in_evidence=0`.
- `~/Downloads/_claude-work/applists/150-2-new.json` — 52 senders not in the app (email, name, title, company, phones, address, website, first / last message).
- `~/Downloads/_claude-work/applists/150-2-numbers.json`.

**Numbers.** Senders read 732 · with a signature 468 · with a value that passes the rule 243 · phones 185 · titles 48 · addresses 45 · websites 70 · people named 87 · company names for email-named companies 0 · new senders not in the app 52.
- Phone labels: {'office': 74, 'no label': 64, 'mobile': 42, 'whatsapp': 5}.
- People: 87 named, each with the email they write from. All of them are on companies that already count a named person, so "new people for companies with no named person" is 0. The records file has counts, not names, so I cannot say how many of the 87 are already on file — the lead's apply decides.
- Company names for email-named companies: 0 — no row of `146-2-companies-records.json` that is named by an email had a sender with a signature that prints a company.

**The lead's list (`real-incomplete.json`, 682 companies), said plainly.** 384 of the 682 never wrote to the owner (he wrote to them), and 39 wrote once: there is no signature to read for those 423. 259 wrote 2 or more messages; 247 were read (5 are bulk-named mailboxes, 7 have under 2 messages outside the Sent folders). 80 of the 247 gave a row. The other 63 rows are companies outside the list. Batches of 100 are built in (`BATCH`), but the full list finished before the first batch was due.

**Rules as built (`scripts/perfume-research/mail_signatures.py`).**
- Signature = lines after the LAST closing line of the sender's own text, up to the legal footer. The quoted reply is cut first, in plain text and in HTML. No closing line = no signature (a body is not searched for loose numbers).
- A value is taken when it is in 2 or more of the sender's messages, or in 1 message whose block also prints the sender's own name and email.
- A mailing is not read (list headers in the index, or an unsubscribe / web-version line). The first run took a call-centre number and a store address from two mailings; I saw it in a spot check of 9 rows, fixed it and removed the files of that run.
- Evidence line 1 is `URL: owner-mail` with no domain. The judge accepts a website when its host is in line 1 of ANY file of the company, so a sender's email there would have let websites pass that no page supports. The sender is on line 2.

**Not done / limits.**
- A website in a signature is `website_in_signature`, not `website` (the judge takes a website only from an opened page). Title rides on the person row; the judge checks the name only.
- Fax numbers are not taken (the shared reader drops them), so there is no "fax" label. Numbers under 10 digits are not taken.
- A signature with no closing word above it is missed; so is a name printed with a degree prefix. 9 rows were spot-checked by me against their lines, not all 143.
- **US state + ZIP → country "USA" (ruled YES as derived): not built in this round.** It is an engine change with its own tests and dry run; it is next.
- **149.2 extra values:** listed with their page lines in `~/Downloads/_claude-work/applists/149-2-mailbox-key-values.json` — 29 values (24 apply, 5 queue), each with the line that prints the value and the line that prints the mailbox. 1 value has no matching line found by the lister. None is applied.

Tests: 14 new in `tests/test_mail_signatures.py` (made-up messages only), 193 runner tests pass, `verify-research-runners-evidence-only` exit 0. Full `verify:local-ci` not run.

SEAT: CC-2 | ITEM: ROUND 150.2 | CT: 2026-12-14

