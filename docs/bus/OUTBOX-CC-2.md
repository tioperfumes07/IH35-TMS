---
## ROUNDS 154.2 / 155.2 / 156.2 / 157.2 — CC-2 — paid name search lane, queue decisions, profiles from all mail, own-site lane (12-14-2026 15:45 CT / 21:45 UTC)

Nothing written to production; mail read-only; nothing posted or applied from this seat.

**156.2 — profiles from ALL the mail of the 126 incomplete companies (`mail_profiles.py`).**
- `156.2 · 126 of 126 read · phones 1 (of 69 missing) · addresses 0 (of 112) · websites 0 (of 64) · people 0 (of 39) · names 0 (of 25) · cards assigned 1 · judge values_not_in_evidence=0 · still incomplete after mail: 126 (156-2-still.json)`.
- Read: 9,264 messages, 3,119 own signature blocks, 3,890 quoted in the owner's replies. 38 of the 39 companies without a person have no signature block of their own. Proof for the 10 with the most mail: `applists/156-2-proof.md` (lead accepted 21:36 UTC).
- **Correction to the first delivery:** three "filled" addresses were false (the owner's own address in a staff signature; a third party's address; the addressee's address in an insurance letter). Guards added with tests; `156-2*.json` rewritten; `153-2.json` rewritten 9 rows → 8 (earlier file kept as `153-2.before-fix.json`).
- Cards: the unassigned-cards file holds 200 of its 794 cards, so matching ran on 220 cards.

**155.2 — review queue (494 rows).** `155-2-decide.json` 47 rows settled by rules R1–R4 (46 rejected, 1 applied, all `ledger_only`); `155-2-left.json` 447 with the reason each needs a human. The 7 held letterheads: 3 settled into `153-2b.json` (judge 3 of 3, 0 invented), 5 values left in `153-2b-left.json`.

**154.2 — one paid name search per company (`name_research_lane.py`), running.** After batch 3: 180 of 345 companies · phones 11 · addresses 0 · websites 3 · 104 Exa calls of 1,100 · judge values_not_in_evidence=0 on every batch. Low yield is structural: most rows are free-mail only or named by an email.

**157.2 — own site only, $0 (`--no-search`), running.** `box-157-2.json`: 344 of 684 companies have their own mail domain (340 free-mail only); 7 batches of 50.

SEAT: CC-2 | ITEM: ROUND-154.2-155.2-156.2-157.2 | CT: 2026-12-14

---
## ROUND 153.2 — CC-2 — derived country built (engine 88 of 91); letterheads of attached documents read (12-14-2026 14:46 CT / 20:46 UTC)

Nothing written to production; mail read-only; $0; dry runs only.

**(a) Derived country.** `derive_country()` in `run_engine.py`: a US state and a 5-digit ZIP printed with the address give country "USA" as a derived value, reason "derived from the state and ZIP printed (<state> <zip>)". Fills a blank country only; not page evidence (it does not pass through valueInEvidence or scoreCandidate); never an identity key; it takes the decision and score of the state candidate. Nothing is derived when the page prints a country, the record has one, the state was rejected, or for PR. 3 named tests (`test_153_2_*`); one older apply test now expects country among the filled fields.
- **Engine against the 91: 88 same+apply (was 86) · 3 held · 0 different · 0 missed.** The 3 held are the record-split cases. Measured as the last full run of 40 with the two companies re-run on the new code and merged in. File: `applists/153-2-engine-vs-hand.json`.

**(b) Letterheads — `applists/153-2.json`, judge `rows=9 passed_rows=8 rows_with_fails=0 values_not_in_evidence=0`.**
- **Of 110 without an address: 2 found. Of 59 without a phone: 1 found. Of 62 without a website: 0 found.** The 9 rows also carry 11 phones for companies that already have one, and 1 website (as `website_in_letterhead`, not judged).
- **Why so few — the files are not on this Mac.** 91 of the 126 companies have a document listed in the index, but Mail never downloaded most attachments: 2,826 listed documents are not saved on disk, 437 were opened. 80 of the 126 companies have no document on disk at all. A header was read for 40 companies; 128 opened documents have no text header (scans, or a table from row 1); 15 companies have a header that names them.
- **Held for the lead, nothing taken: `applists/153-2-held.json` — 7 companies** whose document prints a phone or an address in a header that does not name the company (a different legal name than the one on file, or a third party's document). Each has the document name and the first header lines. Some are plainly the same business under its legal name; that is a ruling, not a reading.
- **Wrong values caught before the file was written (trial runs, scratch folder):** the owner's own phone and street from the buyer block of an invoice with no "bill to" line; price columns read as phones. Fixed by ending the header at the document title, reading only the first run of adjacent cells in a sheet row, refusing numbers written with dots and spaces, and dropping any value two companies share.
- **Not done:** message bodies were not read again for letterheads (150.2 read their signature blocks); attachments on the mail server were not fetched (read-only, index copy only); scanned pages are not read.

Tests: 10 new in `tests/test_mail_letterheads.py`, 3 for the derived country; 213 runner tests pass; `verify-research-runners-evidence-only` and `verify-contact-match-rules` exit 0. Full `verify:local-ci` not run.

SEAT: CC-2 | ITEM: ROUND 153.2 | CT: 2026-12-14

