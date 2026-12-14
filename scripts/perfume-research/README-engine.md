# Contact Match Engine — source runners (PR-C, ROUND 134.2)

Design: Contact Match Engine design (lead, 2026-12-13), sections 5, 7, 9 and 11 (scenarios 19-24).
Rules: `apps/backend/src/perfume/contact-match.rules.ts` — the runners call them through `rules_bridge.ts`; no rule is re-written in Python.

| File | What it does |
|---|---|
| `runners/base.py` | `candidate()` refuses a fact with no saved evidence file or from a source that is never evidence. `finish()` keeps a value only if `valueInEvidence()` is true. `Context` holds the page reader and the paid search behind `spendGuard()`. |
| `runners/owner_data.py` … `linkedin.py` | One runner per source, in the order of design section 5. `linkedin.py` is an interface only: it records "blocked: needs the owner's signed-in browser". |
| `run_engine.py` | Per company: `pendingMethods()` → runner → `scoreCandidate()` → ledger. **Dry run unless `--post`.** It writes a blank profile field only with `--post --apply` and decision `applied`. |
| `nightly.py` | The one nightly entry: companies the ledger export calls `not_finished`, at most $2. `--emit <new folder>` writes request files and `manifest.json` (sha256 per file); `--post [--apply]` sends on the engine's own login. |
| `engine_session.py`, `engine-credential.mjs` | The engine's own login (role `ResearchEngine`) and the one-time creation of its password on the job host. |
| `sender.py`, `sender.md` | The checks every sender of a night's folder makes: checksum, stale-decide refusal, stop on the first non-200, result file, resume. No connection of its own. |
| `tests/` | `python3 -m unittest discover -s scripts/perfume-research/tests` — saved page fixtures, no network, no paid search. |

## Environment

- `EXA_API_KEY` — search. Without it every search method is "blocked", never "done".
- `PERFUME_API_BASE`, `PERFUME_APP_ORIGIN` — only with `--post`. The job signs in as the engine's own user (see "The engine's login" below), never with a person's browser session and never with a shared secret. Every row it sends is marked `found_by` = `engine`.
- `engine_saved_run.py` — the same rules over SAVED evidence only (web pages, signature files, checked signature rows): no fetch, no search, $0. Dry run by default; `--post --apply` sends on the engine's login.
- No key is ever read from a file in this repo.

## State and resuming

`<state-dir>/attempts.jsonl` and `candidates.jsonl` (default `~/Downloads/_claude-work/research-engine`) are the dry-run output and what makes a run resumable. A method with a `done` row is not run again. A refused search, a robot check, or a run stopped by `--max-usd` leaves the method owed.

## Where it runs

On the owner's Mac: the page reader is real Chrome there. Scheduling the nightly entry is a step for the owner or the lead.

## What is live (updated ROUND 147.2, 12-14-2026)

### The Owner-session rule

Every route below answers only to a signed-in **Owner** who holds the perfume desk grant (`ownerOnly()` in each routes file: 401 with no session, 403 `owner_only`, 403 `perfume_desk_not_granted`). Under the routes, row-level security (`perfume.is_owner()`) shows the tables to that user only. Consequences:

- A coder seat has no session and reads no production row. Its database role sees 0 perfume rows. It works from files.
- **The lead reads and writes production from the Owner's browser tab**: it pulls an export with `GET`, saves it to `~/Downloads/_claude-work/applists/`, and posts the files a seat produced. Seats name the exact route and fields; they never ask for a password and never run `--post` / `--apply`.
- Row-level security is never bypassed for research work.

### Routes

| Route | What it does | Writes? |
|---|---|---|
| `GET /api/v1/perfume/contacts/companies/export` | Every live company, 2,000 a page (`cursor` = last id, `since`, `limit`). | no |
| … `?records=1` | Adds per company: `approved`, `quotes`, `sales_orders`, `mailings_sent`, `purchase_orders`, `vendor_price_lists`, `has_vendor_record`. | no |
| … `?archived=1` | The set-aside companies ("Not relevant" on Sort contacts) with how and when each was set aside. | no |
| `GET /api/v1/perfume/contacts/completeness` | The one completeness count (`source_kind` optional). Blank includes the literal "Not verified". | no |
| `GET /api/v1/perfume/contacts/view` | The Sort contacts rows (`limit` / `cursor` page it). | no |
| `GET /api/v1/perfume/research/status` | Each company as found / not public / not finished, with methods tried and owed (`status`, `limit`, `cursor`). | no |
| `GET /api/v1/perfume/research/summary` | Ledger counts by decision, finder, kind and method. | no |
| `GET /api/v1/perfume/research/company/:id` | Every candidate and attempt on file for one company. | no |
| `GET /api/v1/perfume/research/candidates` | The review queue ("Needs your eye" and "Rejected"). | no |
| `POST /api/v1/perfume/research/candidates` | Found facts, up to 500 a call. The same fact from the same page is stored once. | ledger only |
| `POST /api/v1/perfume/research/attempts` | Search and page-read attempts, up to 500 a call. | ledger only |
| `POST /api/v1/perfume/research/redecide` | Looks at every queued value again against what is on file. `dry_run` is the default. | decision and reason only |
| `POST /api/v1/perfume/research/candidates/:id/decide` | The decision on one candidate. `applied` fills a blank field (409 with the value on file when it is not blank). With `ledger_only: true` (needs `reason`, never with `overwrite`) only the decision and reason change. | profile field, unless `ledger_only` |
| `POST /api/v1/perfume/companies/:id/website-status` | What a check of the website found: ok / dead / parked. The website itself is never cleared. | status beside the website |
| `PATCH /api/v1/perfume/companies/:id/details` | Fill-blank write of one profile field (what `run_engine.py --post --apply` calls). | profile field |

Route tests: `apps/backend/src/perfume/research-routes-http.test.ts` (guard, request check, status codes) and the service tests beside each service.

### Files the lead pulls and posts

All in `~/Downloads/_claude-work/applists/`. None of them is committed: they hold the owner's data.

| File | Made by | Then |
|---|---|---|
| `companies-export.json`, `audit-view.json`, `queue-export.json`, `144-2-archived-companies.json`, `146-2-companies-records.json` | the lead, from the `GET` routes above | read by the scripts here |
| `<round>-decide.json` (rows `{id, decision, reason[, ledger_only]}`) | `queue_questions.py`, `classify_different.py`, `reconcile_ledger.py` | the lead posts each row to `…/candidates/:id/decide` |
| `candidates-*.json`, `attempts-*.json`, `manifest.json` (a payload folder) | `backfill_ledger.py`, `tenant_directories.py emit` | the lead posts them to `…/research/candidates` and `…/research/attempts` |
| `<round>.json` + `<round>.checked.json` | a research round, then `check_evidence.py` (the machine judge) | only checked rows are applied |
| `141-2-dead-sites.json` | `verify_dead_sites.py` | the proof per site; a status is stored through `…/website-status` (no script here calls that route) |
| `evidence/<company id>/NN-<host>.txt` | `pagetext.py` (real Chrome) | every value must be printed in one of these |

### Scripts added since PR-C

| Script | What it does (all read saved pages or exports; $0; none writes to production) |
|---|---|
| `recover_saved.py`, `recover_people_splits.py` | Re-read every saved evidence page with the engine: values, named people, split proposals. |
| `classify_different.py`, `queue_questions.py` | Make the queue decidable: only real questions stay in "Needs your eye". |
| `site_no_contact.py`, `verify_dead_sites.py` | Companies with a website and no phone or address; prove a "dead" site with a second method. |
| `tenant_directories.py`, `registry_lane.py` | Mall / market tenant lists and official state registries. |
| `mail_display_names.py`, `set_aside_review.py`, `sort_by_hard_records.py` | Read the owner's mail index **read-only** (counts and display names only; never a body). |
| `backfill_ledger.py`, `reconcile_ledger.py` | Load earlier result files into the ledger; make the ledger follow what was written. |

### The morning procedure (ROUND 150.3)

1. In the owner's tab, save three exports into `~/Downloads/_claude-work/applists/`: companies, research status, and the queue ("Needs your eye").
2. Run `npm run perfume:research:nightly -- --companies <companies> --ledger-export <status> --queue-export <queue> --emit <new folder>`.
3. Read the one summary line: companies run, files written, cost. `manifest.json` lists the files in sending order with a sha256 each.
4. Send the folder from the owner's tab with a loop that follows `sender.md`. It refuses a changed file and a decide file older than the live queue.
5. If it stops, read `results.json`, fix the cause, and run the same loop again: it starts at the first file without a result and sends nothing twice.
6. Compare `GET /research/summary` with `expected_summary_delta` in the manifest. A second send of a finished folder must answer `inserted 0`.

### The engine's login (ROUND 152.3 — owner decision 12-14-2026: "let it login")

The engine is a user of the app: one row in `identity.users`, role `ResearchEngine`. It logs in the way a person does (password, `POST /api/v1/auth/office/email-login`) and gets a session of its own. No person's session is used and nothing goes around the tables' protection.

- **What it can do.** Insert ledger rows marked `engine`; fill a company field that is NULL, empty or "Not verified" (phone, other phones, address, city, state, zip, country, website, facebook, instagram); add a person (name and title) the company does not have. Score 80 or more is written, 50–79 waits in "Needs your eye", under 50 is rejected and kept.
- **What it cannot do.** Change or remove anything on file; read mailings, prices, quotes or any other perfume table; call any route outside `/api/v1/perfume/research/` (`auth/engine-session-scope.ts`). The database holds this itself: policies and two triggers in `db/migrations/202617840900_perfume_research_engine_identity.sql`, guarded by `tools/guards/engine-identity-blank-only.mjs`, proved by `tests/engine_identity_db_proof.sql`.
- **Told apart.** `found_by` / `decided_by` = `engine` on the ledger row, and one history row per write (`engine_filled_blank`, `engine_added_person`).
- **Off.** `POST /api/v1/perfume/research/engine/switch {"enabled": false}` from the owner's tab. The engine's next statement is refused. `GET` the same path shows the switch and whether a password is stored.
- **The password — created once, on the job host.** `node scripts/perfume-research/engine-credential.mjs` makes a random password, stores it in the Mac's login keychain (service `ih35-perfume-research-engine`) and prints only its argon2id hash. **The one human step:** from the owner's signed-in tab, `POST /api/v1/perfume/research/engine/credential {"password_hash": "<that hash>"}`. The password is never typed, shown, or written to a file; a host without a keychain sets `PERFUME_ENGINE_PASSWORD` in the job's environment instead.
- **Run.** `PERFUME_API_BASE=<api address> PERFUME_APP_ORIGIN=<app address> npm run perfume:research:nightly -- --companies <export> --post --apply` (or `run_engine.py … --post --apply`). Without `--post` nothing is sent.

### What the nightly job cannot do yet, and why
- **It cannot search** without `EXA_API_KEY` in the environment: `exact_email_search` and `name_place_search` are recorded "blocked", so `tenant_pages` and `registry` have no leads either.
- **It cannot read LinkedIn**: that needs the owner's signed-in browser, which the job never uses.
- **It is not scheduled.** Nothing starts it; that is the owner's or the lead's step.
- **It applies one value per field.** When several values score "apply" for one field, a real `--apply` writes the first; the rest stay in the ledger.
- **It never splits a record.** A record with two company domains is held ("record must be split first") until a person splits it.

### A company domain that redirects (lead ruling 12-14-2026, ROUND 148.2)

When the company's own email domain returns an empty home page on the first try (or its home page came from the www / plain-http try or from a page saved earlier), the own-site runner asks the server once where it sends a reader (`redirect_of`). If the domain redirects to another host, that host is the company's own page and its values score with the key `company_domain`, unless the target is a parking / domain-sale / hosting-default host, a marketplace, a directory, or a social network's home page (`redirect_kind` in `runners/own_site.py`). The company's own page on Facebook or Instagram counts as `own_social`. The evidence file gets a third header line `REDIRECTED-FROM: <domain> …`, and the candidate's reason says `<domain> redirects to <host>`. A redirect counts only from a domain of the record's own emails (checked again in `scoreCandidate()`).

### A mailbox at the company's own domain (lead ruling 12-14-2026, ROUND 149.2)

A page that prints a mailbox at the company's own email domain (`news@fragrantica.com` for a record that holds `editor@fragrantica.com`) carries the identity key `company_domain` (55); the source weight is the page's type as usual, so an own-social page applies (80) and a mall tenant page goes to the queue (75). Limits, all in `scoreCandidate()`: the domain is one of the record's email domains and never a free-mail / provider domain; a page that prints mailboxes at 3 or more different domains is a list of companies and qualifies only when the row with that mailbox also prints the company's name (`mailbox_row_names_company` in `runners/extract.py`; the name inside the address itself does not count). A directory, a people-search site or a press page is never evidence, whatever it prints.

### Engine against the hand-checked set

40 companies, 91 values a person found and applied (ROUND 132.1). The engine reproduces **88 of 91** as "apply" (was 53, then 80, 82, 83, 86). The 3 it does not:

- 3 held: the record has two company domains and must be split first (the values are found and score 90).
- (ROUND 153.2) the 2 countries that were missed are now filled as a DERIVED value: a US state and a 5-digit ZIP printed with the address give "USA" (`derive_country()` in `run_engine.py`). It fills a blank country only, is not page evidence, is never an identity key, and takes the decision of the state it is derived from.

## Signatures in the owner's mail (ROUND 150.2)

`mail_signatures.py` completes profiles from what the correspondents wrote themselves: the signature under their own messages. Source type `owner_mail`, $0, nothing leaves the machine.

- **Read-only.** The Mail index is opened `mode=ro` with `query_only`; message files are opened for reading. Nothing is written under `~/Library/Mail`.
- **Signature lines only.** The block is the lines after the last closing line (regards / saludos / atentamente / thanks / `--`) of the sender's own text, up to the legal footer. The quoted reply is cut first (plain text and HTML), so another person's signature is never read. With no closing line, the block may still open with the sender's own full name on a line of its own near the end; otherwise the message has no signature; a mailing (unsubscribe link, list headers) is not read.
- **Which senders.** The lead's lists first (`trade-incomplete.json`, then `real-incomplete.json`, each in its order; their senders are read deeper — 8 signatures out of the 40 newest messages — and single-message senders are read too), then `151-1-senders.json`, then every other sender with 2 or more messages who is on an email of a live company, or is not in the app and the owner has written to them. The 3 newest messages with a signature are read, out of the 10 newest.
- **Which values.** A value is taken when it is in 2 or more of the sender's messages, or in 1 message whose block also prints the sender's own name and email. Phones and addresses use the reader of `runners/extract.py`; labels office / mobile / WhatsApp in English and Spanish. A fax number is not a phone. A number under 10 digits is not taken.
- **Files.** `150-2.json` (round-file rows; the judge `check_evidence.py` must print `values_not_in_evidence=0`), `150-2-new.json` (senders not in the app, for the lead to create), `150-2-numbers.json`. Evidence: `evidence/<company id>/NN-owner-mail-<date>.txt`. Files are rewritten after every 100 companies of the lead's list; a second run reuses its evidence files.
- **Not judged:** a website printed in a signature is written as `website_in_signature`, never `website`: the judge takes a website only from a page that was opened. The person's title is carried on the person row; the judge checks the name.

## Letterheads of attached documents (ROUND 153.2)

`mail_letterheads.py` reads the first lines of the documents (pdf / xlsx / xls) a company attached to its OWN messages: the letterhead of an invoice, a price list or an offer. Source type `owner_mail`, read-only, $0.

- **Header lines only.** The first 14 printed lines of page 1 or sheet 1, cut at "bill to / ship to / customer", at a table heading, and at the document title when a letterhead is already above it. In a sheet row only the first run of adjacent cells is read (the buyer block sits to the right).
- **The header must name the company** (its name, its first two words when they are not words of the trade, its own non-free-mail domain, or one of its emails). A header that does not is written to `153-2-held.json` for the lead; nothing is taken from it.
- **Never the owner's data.** A header that prints one of the owner's own mail domains is his own letterhead and is not read; a value printed in the headers of two different companies is dropped.
- **Limit.** Only attachments that Mail has saved on disk can be read. Most were never downloaded (they are on the mail server); the script does not fetch them.
- **Files.** `153-2.json` (round-file rows for the judge), `153-2-held.json`, `153-2-numbers.json`; evidence `evidence/<company id>/NN-owner-mail-<date>.txt`.

## One paid name search per company, or the own site only (ROUND 154.2 / 157.2)

`name_research_lane.py` runs the engine (dry run) over one batch of a company list with a worker pool and writes judge-format
rows for the fields in `missing` only, from own site / own social page / official registry candidates the rules decided to apply.

- Paid search goes through the owner's `exasearch.py` tool with `CODER=cc2`; this code never reads the key. One search per
  company (the name search); the exact-email search is refused in this lane.
- `--no-search` reads the company's own site only ($0). Social pages printed in the saved text of the own site are written
  as `social_in_page_text` (not judged).
- After each batch it runs the judge and appends a progress line to `<prefix>-progress.txt`.

    python3 -W ignore scripts/perfume-research/name_research_lane.py --batch 3 --workers 6
    python3 -W ignore scripts/perfume-research/name_research_lane.py --no-search --box <list.json> --size 50 --batch 1 --prefix 157-2 --state-root <dir>

## A profile from all of a company's mail, and the phone cards (ROUND 156.2)

`mail_profiles.py` reads, read-only, every message of a company in both directions: its own signature blocks, its signatures
quoted in the owner's replies (only the quote whose header names the company's email), and the letterheads of its documents.
A phone card is assigned when its number is printed in the company's signature or letterhead, or its name is the full name
of a person who signs for the company; a card that fits two companies is assigned to neither.

Guards added after wrong values were seen live:
- a block that prints one of the owner's phones or mail domains, or only somebody else's email, is not the sender's signature;
- an address at one of the owner's own mail domains is not a correspondent;
- a letterhead ends at the date line or the salutation, and an address is read only in its first 6 lines (a letter prints
  the addressee under the date).

Measured on the 126 incomplete companies: 9,264 messages, 7,009 signature blocks, 1,402 refused as somebody else's; missing
phones filled 1 of 69, addresses 0 of 112, websites 0 of 64, people 0 of 39. The mail does not print what is missing.

## Vendor data from the invoices in the mail; phone cards linked by name (ROUND 159.2)

`mail_invoices.py`: for every company with a trade subject in the mail, counts its PDF / XLS attachments by subject class
and by "saved on this Mac" / "only listed in the index", reads the header of each saved document through
`mail_letterheads.py`, and writes the newest 3 not-saved documents per company to `159-2-to-fetch.json`. The fax, tax-id
line and legal-name line of the same saved header ride along unjudged. Refused after the first run: the fax printed again
as a phone, an address under "Bank Address:", number runs with a 5-digit group and no "+".

`card_links.py`: asks the rule `linkCardByName` (rules file, through the bridge) for every unassigned card. Tier 1 = a
company word (4+ letters, not generic) and a word of a person on that company. Tier 2 = queue only. A company word that is
a person's name on other companies never links on its own.

    python3 scripts/perfume-research/mail_invoices.py
    python3 scripts/perfume-research/card_links.py --cards <cards.json> --records <export.json> --contacts <contacts-view.json> --senders <151-1-senders.json> --out <159-2-cards.json>
