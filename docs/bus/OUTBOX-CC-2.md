---
## ROUND 159.2 — CC-2 — invoices in the mail read (saved documents) + to-fetch list; phone-card name rule in the rules file (12-14-2026 16:05 CT / 22:05 UTC)

Nothing written to production; mail read-only (documents read in place, no copy made); $0.

**A. Invoices (`mail_invoices.py`).** 323 companies with a trade subject (151.1 list, not-a-business rows left out).
- **Why 153.2 found so few:** Mail never downloaded most attachments. PDF / XLS attached to these companies' own messages: 27,055 — **9,654 saved on this Mac, 17,401 only listed in the index.** invoice_to_us: 6,648 attachments in 4,993 messages, 2,516 saved / 4,132 not. they_offer_us: 7,570 in 5,580 messages, 4,537 saved / 3,033 not. Other subjects: 12,837, 2,601 saved / 10,236 not. 201 companies have a PDF / XLS; 136 have one saved; 65 have none saved.
- **Read:** 1,694 saved documents opened, 626 with no text header (scans), 60 companies whose header names them.
- **`157-2-b08.json` (37 rows; judge `rows=37 passed_rows=35 rows_with_fails=0 values_not_in_evidence=0`)**: 38 phones, 29 addresses, 8 websites printed in a letterhead (`website_in_letterhead`, not judged), 14 fax, 28 legal-name lines, 0 tax-id lines. Almost all of it CONFIRMS companies that already have the field: of the missing fields, 1 address and 0 phones were filled.
- Refused after the first run (tests added): the fax printed again as a phone (1), an address under "Bank Address:" (1), number runs that are not phones (3).
- `159-2-held.json`: 17 companies whose document header does not name them. `159-2-to-fetch.json`: 268 documents of 116 companies (newest 3 each, invoices first) for the Gmail connector or the owner.

**B. Phone cards (`linkCardByName` in `contact-match.rules.ts`, two named tests, registered in `verify-contact-match-rules.mjs`; `card_links.py` calls it through the bridge).**
- 794 unassigned cards against 2,709 live companies: **tier 1 = 27, tier 2 (queue) = 67** → `applists/159-2-cards.json`.
- Added to the lead's rule after reading the first output: a company word that is a person's name on other companies (a company named after a person) is weak — with a person match it is queued, alone it links nothing (292 cards); generic words are checked in singular and plural.

Also in this PR: the 157.2 lane refuses a "website" that is not a host name (one such row was produced and corrected in `157-2-b01.json`).

SEAT: CC-2 | ITEM: ROUND-159.2 | CT: 2026-12-14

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

