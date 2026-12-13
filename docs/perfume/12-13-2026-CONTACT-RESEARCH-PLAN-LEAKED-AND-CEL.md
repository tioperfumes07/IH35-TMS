# TIO Perfumes — Contact research plan (leaked emails + cel contacts)

Owner ask (12-13 13:21 / 13:25 CT): *"those leaked emails are supposed to be searching online, google, linkedin, etc. … contact data especially so i can call, or visit … person i should be reaching."* · *"research online … most reliable and trustworthy methods, more than one … create a plan … assign to you and cc1 2 and 3 … format and method … no one deviates, drifts."*

This file is the ONLY method. A row that was not produced this way is rejected. Supersedes the method text of ROUND 127/128 boxes (the lists stay the same).

---

## 1. The goal, measured (live app, 12-13 13:20 CT)

| Set | Count | Missing |
|---|---|---|
| Leaked contacts | 1,549 on 1,229 companies | 1,385 no phone · 883 no name |
| Leaked companies with their own domain | 590 | phone, address, person to call |
| Leaked contacts with gmail/yahoo/hotmail only | 639 (482 sit on a "company" that is just their email) | the real business behind the address |
| Cel cards (owner's phone) | 682 | 592 not linked to any company record |

**Done = every company has, with evidence: real company name · main phone · street address (city, state/province, country) · website · at least one named person to reach (full name + title) — or an honest `none` with the URLs that were opened.**

## 2. The methods (researched 12-13, ranked by trust)

We use a *waterfall*: try the most reliable source first, stop a field once it has Tier-A proof, go to the next source only for what is still empty. Industry enrichment practice is the same idea — many independent sources in order, each answer scored, cross-checked before use ([waterfall enrichment](https://dev.to/nikita_st/whats-the-best-way-to-enrich-lead-data-in-2026-a-technical-look-at-waterfall-enrichment-30m4)).

| # | Method | What it gives | Trust | Notes |
|---|---|---|---|---|
| M1 | **Company's own website** — the email domain: home, Contact, About, Team, footer, Imprint/Legal, Privacy page | phone, address, people, legal name | **A** | Check the domain is not parked/for sale and is the same business (name or logo match). |
| M2 | **Official business registry** — Florida [Sunbiz](https://search.sunbiz.org/) (most vendors are in Miami), NY Dept. of State, NJ business search, other US states' SOS; everywhere else [OpenCorporates](https://bellingcat.gitbook.io/toolkit/more/all-tools/opencorporates) (free website search, 170+ jurisdictions) | legal name, registered/principal address, officers (owner/manager names) | **A** | Officer = a person to reach. Registered agent ≠ contact person. Same name in another state is NOT a match. |
| M3 | **Mexico: INEGI [DENUE](https://www.inegi.org.mx/servicios/api_denue.html)** (official census of establishments) — web map search by name / razón social and state | razón social, phone, email, website, street address | **A** | Use the public web search; the API needs a registration token (owner's decision, not ours). |
| M4 | **Google Business Profile / Google Maps listing** of the company (search "<company> <city>") | phone, street address, hours | **B** | Must match name AND city/domain. |
| M5 | **LinkedIn via Google X-ray** — `site:linkedin.com/in "<company>"` and `site:linkedin.com/company "<company>"`; read Google's result lines; open the profile only by hand | person name, title, city | **B** | Accept only if the line names THIS company and the city or domain matches. "Missing: <company>" under a result = reject. LinkedIn's own search is paused on the owner's account — do not use it. |
| M6 | **The company's own Facebook / Instagram business page** | phone/WhatsApp, address | **B** | Common for small LatAm/Mexico stores. Must link to the same website or show the same email/phone. |
| M7 | **Exact email search** — the full address in quotes on Google; then the local part + "perfume" | the business behind a gmail/yahoo address | **C** (lead only) | Only a lead: the page it finds must then pass M1/M4/M6. |
| M8 | **Owner's own records** — Apple Contacts card, Apple Mail signature (FROM that address) | name, phone, company | **A** | Copy exactly; never add +1/+52. |

**Never used:** ZoomInfo, RocketReach, Apollo, Lusha, Yelp, D&B, any "people search" site, guessed `www.<name>.com`, pattern-built emails, AI summaries, any page not actually opened.

## 3. Acceptance rules (same for everyone)

1. **Phone:** Tier A, or Tier B with name + city match. Copy exactly as printed; `+` code only if printed. Two different phones from two sources → keep both, label each with its source.
2. **Address:** must start with a number (or be a Mexico "Calle … #…"/"Av. … No."), with city and country. PO Box goes in a note, not the address.
3. **Person:** full first + last name + title, tied to THIS company by M1/M2/M8, or M5 with city/domain match. No Mr./Mrs./Dr. No department boxes (sales@, info@) as people.
4. **Company name:** the legal or trading name the site/registry prints; proper case; country first is applied by the app, not by the researcher.
5. **Website:** the company's own domain only.
6. **Fill blank fields only.** Never overwrite a value already in the app; a conflict goes in `conflicts:[]` for the lead.
7. **Every field carries its evidence:** `{field, value, url, method, query, opened_at}`.
8. **None is honest:** if nothing passes, write `{company_id, none:true, urls_opened:[…], queries:[…]}`.

## 4. Who does what

| Seat | List (in `~/Downloads/_claude-work/applists/`) | Count | Methods, in this order | Output file | Deadline (UTC) |
|---|---|---|---|---|---|
| **CC-1** | `box-128-corp-A.json` | 295 companies | M1 → M2 → M4 → M5 (via WebSearch) → M6 | `128-1.json` | 2026-12-14 04:00 |
| **CC-2** | `box-128-corp-B.json` | 295 companies | M1 → M2 → M4 → M5 (via WebSearch) → M6 | `128-2.json` | 2026-12-14 04:00 |
| **CC-3** | first `box-127-cards-nocompany.json` (377 cel cards → `127-3.json`, method M8 then M1), then `box-128-freemail.json` | 377 + 639 | M8 → M7 → M1/M4/M6 → M3 (Mexico) → M2 | `127-3.json`, then `128-3.json` | 127-3: 2026-12-13 23:00 · 128-3: 2026-12-14 10:00 |
| **Lead (Claude)** | the people side of all 1,229 leaked companies + 72 first.last emails | — | M5 in the built-in browser (real Google result lines), M4 by hand | applied directly, logged in the register | rolling |
| **Lead QA** | every coder file | — | reopen 10% of rows' URLs; 1 invented row = whole file rejected and redone | apply via app API, fill-blank only | within 1 h of each 25-row block |

If a seat misses its deadline, the lead takes over the unfinished rows of that list.

## 5. Output format (exact)

One JSON array per file, appended every 25 rows, never rewritten:

```json
{
  "company_id": "uuid from the list",
  "company_name_found": "Legal or trading name as printed",
  "phone": [{"value": "+1 305-555-0100", "url": "https://…/contact", "method": "M1"}],
  "address": {"street": "1234 NW 72nd Ave", "city": "Miami", "state": "FL", "zip": "33126", "country": "United States", "url": "https://search.sunbiz.org/…", "method": "M2"},
  "website": "https://example.com",
  "people": [{"name": "Full Name", "title": "Purchasing Manager", "url": "https://www.linkedin.com/in/…", "method": "M5", "tie": "company + Miami"}],
  "conflicts": [],
  "queries": ["\"Example Perfumes\" Miami phone"],
  "urls_opened": ["https://example.com", "https://example.com/contact"]
}
```

Nothing found: `{"company_id": "…", "none": true, "queries": […], "urls_opened": […]}`.

## 6. Proof of done (re-measurable)

- `DONE 128.n = rows written / with phone / with address / with ≥1 person / none` — counts the lead recomputes from the file.
- Applied counts are re-read from the live app (contacts view: leaked with no phone, leaked with no name) before and after each apply and written to the register.

## 7. LOGIC — Updated 12-13 13:30 CT (owner: "for most of these emails you do not have web pages, so you must design the plan … google, linkedin, webpage, other sources until you gather the entire company data")

Every leaked contact falls in ONE of four types. The type decides the ladder. Measured live 13:31 CT on 1,549 leaked contacts:

| Type | How to recognize | Count | Ladder (go down until every field is filled or the ladder ends) |
|---|---|---|---|
| **T1 Own domain, live site** | email is @company-domain and https://domain opens a real business page | part of 889 | M1 site (contact/about/team/footer/legal) → M2 registry by the legal name printed on the site → M4 Google Maps → M5 LinkedIn X-ray for the person → M6 Facebook/Instagram |
| **T2 Own domain, NO live site** (parked, for sale, dead, redirects elsewhere) | same email, but the domain doesn't open a business page | part of 889 | Google `"@domain"` and `"domain"` (pages that print the address) → M5 `site:linkedin.com/company` + `site:linkedin.com/in "<domain word>"` → M2 registry by the domain word and by the company name in the app → M4 Maps → M6 Facebook/Instagram → M3 DENUE if Mexico-looking (.mx, Spanish) |
| **T3 Free mail, business-looking name** (azizafragrance@gmail, perfumeriaX@hotmail, or a company name already on the record) | gmail/yahoo/hotmail etc. + business word or real company on file | **271** (`box-129-free-bizname.json`) | M7 exact email in quotes → turn the name into a business name ("Aziza Fragrance") → M4 Maps `"<name>" perfume` + city → M6 Facebook/Instagram page with that email/phone → M3 DENUE (Mexico) → M2 registry by that name → M5 LinkedIn for the owner |
| **T4 Free mail, personal-looking** (jdoe123@gmail) | no business word, no company | **389** (`box-129-free-personal.json`) | M8 Apple Contacts + Apple Mail FROM/TO that address → M7 exact email in quotes (Facebook, Instagram, marketplace, directories of their own store) → M5 LinkedIn by the name if a name is found → if a store is found, continue as T3 → else honest `none` |

**Region (owner 12-13 13:32 CT): most leaked contacts are NOT Mexico — they are USA, Latin America, Europe and others.** Decide the country first (email domain ending .co.uk/.it/.es/.pa/.co/.cl…, language of the site, phone code printed, the leaking vendor's region), then use THAT country's official registry for M2:
- USA → the state's Secretary of State (Florida Sunbiz, NY DOS, NJ, CA bizfile, TX SOSDirect…).
- UK → Companies House (free; officers + registered address). EU and rest of world → OpenCorporates, which links to each national registry.
- Latin America → the national registry where public (e.g. Panama Registro Público, Colombia RUES, Chile, Peru SUNAT RUC lookup); else OpenCorporates.
- Mexico only → INEGI DENUE (M3).
Never assume Mexico; never search a Mexico source for a non-Mexico contact.

**Use the leak itself as a clue.** Every leaked contact carries `leaked_by` (the vendor whose mailing exposed it) and `first_leak_on`. Same vendor's list = same trade and usually the same region (e.g. a Panama vendor's list → LatAm buyers). Use it to pick the city/country words in searches and to judge a match. Never write it as the contact's company.

**How far to go (no stopping early, no endless loop):** every record gets the full ladder for its type — at least 6 distinct queries/sources, each logged in `queries`/`urls_opened`. Only after the full ladder may it be `none`. A record that found a company name but no phone stays open and goes through M4/M6/M2 again with that name.

**Profile complete =** company name · type of business (store, distributor, trader, duty free…) · phone · street address · city · country · website or social page · ≥1 person (name + title). Partial is written as partial, never padded.

**Seats (supersedes §4 lists; methods/format unchanged):**

| Seat | Records | Deadline (UTC) |
|---|---|---|
| CC-1 | `box-128-corp-A.json` (295 own-domain companies) — classify each T1/T2 first, then its ladder | 2026-12-14 04:00 |
| CC-2 | `box-128-corp-B.json` (295 own-domain companies) — T1/T2 | 2026-12-14 04:00 |
| CC-3 | `box-127-cards-nocompany.json` (377 cel cards) → then `box-129-free-personal.json` (389, T4) | 127-3: 2026-12-13 23:00 · 129-3: 2026-12-14 10:00 |
| Lead | `box-129-free-bizname.json` (271, T3) in the built-in browser with real Google/Maps results + LinkedIn X-ray for every company the coders resolve + QA of all files | rolling |

Output file names: CC-1 `128-1.json`, CC-2 `128-2.json`, CC-3 `127-3.json` then `129-3.json`. Add `"type": "T1|T2|T3|T4"` to every row.

## 8. No drift

- Only these lists, only these methods, only this format.
- No new lists, no research leads (hidden by owner 12-13), no price list sending, no deleting anything.
- Questions go to the lead in the pane; the method does not change without an owner instruction written here.

## 9. THE LAW — tools that give real text + a machine judge (owner 12-13 13:46 CT: "find a solution so the coders search tools do provide the text … strict rules and laws so they work honestly and provide truthful and honest and real data")

**Why:** the coders' WebSearch returns titles and links but not the page text, and a summary of a page can be wrong. Scraping search engines from a script hits bot checks (tested 12-13: DuckDuckGo shows a robot challenge) — we never get around those. So we split the job:

| Step | Tool | What it is allowed to give |
|---|---|---|
| Find pages | **WebSearch** (and the lead's real Google in the built-in browser) | URLs + result titles only. A title is never a phone or address. |
| Read a page | **`python3 scripts/perfume-research/pagetext.py <company_id> <url> …`** — real headless Google Chrome on the Mac (JavaScript runs, frames followed), saves the exact visible text to `~/Downloads/_claude-work/applists/evidence/<company_id>/NN-<host>.txt` | The ONLY source of phones, addresses, names, emails. Tested 12-13: aairieperfume.com → frame → "+1 (954) 953-4679". |
| Judge | **`python3 scripts/perfume-research/check_evidence.py <file>.json`** | Passes a value only if it is found inside its evidence file. Writes `<file>.checked.json` + `<file>.report.txt`. |

**Laws (breaking one = the whole file is rejected and redone):**
1. **No value without an evidence file.** Every phone, address and company name carries `"evidence_file": "<company_id>/NN-host.txt"`; every person carries `evidence_file` or (LinkedIn) `url` + `search_result_title` exactly as the search returned it.
2. **Copy, never compose.** The value is copied character-for-character from the evidence file. No reformatting, no added +1/+52, no completed addresses, no guessed names, no translated names.
3. **WebFetch summaries are not evidence.** WebFetch may be used to decide which page to open; the value still comes from a `pagetext.py` file.
4. **No people-search sites, ever** (Whitepages, Spokeo, BeenVerified, TruePeopleSearch, Radaris, Intelius, etc.): we research BUSINESSES, never a private person's home address, age or relatives. A personal-looking email with no business found is `none`. **No search-engine scraping, no CAPTCHA, no login walls.** `pagetext.py` refuses Google/Bing/DuckDuckGo/LinkedIn/directories by design. Do not modify it to get around that.
5. **`none` is a result, not a failure** — but only after the full ladder of its type (§7) with ≥6 logged queries.
6. **Run the judge before saying DONE.** Every 25 rows: run `check_evidence.py` on your file; fix or drop every FAIL; the DONE line quotes the judge's own summary line (`rows=… passed_rows=… values_not_in_evidence=0`).
7. **The lead re-runs the judge** on every file and re-opens 10% of evidence URLs with `pagetext.py`. Only `<file>.checked.json` rows are applied to the app, fill-blank only.
8. **Stay in your lane:** your list, your output file, this plan. No new lists, no app writes, no deletes, no edits to the scripts. Questions go to the lead.

**Updated output row (replaces §5):**
```json
{
  "company_id": "uuid", "type": "T1|T2|T3|T4",
  "company_name_found": "As printed", "company_name_evidence": "<cid>/01-example.com.txt",
  "phone": [{"value": "+1 (954) 953-4679", "evidence_file": "<cid>/02-example.wixsite.com.txt"}],
  "address": {"street": "6851 W Sunrise Blvd, Suite 180", "city": "Plantation", "state": "FL", "zip": "33313", "country": "United States", "evidence_file": "<cid>/03-example.com.txt"},
  "website": "https://example.com",
  "people": [{"name": "Full Name", "title": "Owner", "evidence_file": "<cid>/03-example.com.txt"},
             {"name": "Full Name", "title": "Buyer", "url": "https://www.linkedin.com/in/…", "search_result_title": "Full Name - Buyer - Example Inc | LinkedIn"}],
  "queries": ["…"], "urls_opened": ["…"]
}
```

### Law 9 — PERFUME ONLY, LEAKED LIST ONLY (owner 12-13 14:20 CT: "cc3 is searching Andes, but Andes is a logistics company. we are only focusing on our leaked messages from perfumes.")
- Scope is the leaked perfume contacts. The cel-cards list (`box-127-cards-nocompany.json`) is STOPPED — no seat researches it.
- A record that turns out to be logistics, trucking, freight, customs broker, transport, taxi, accounting or anything that is not perfume / fragrance / beauty / duty-free retail or wholesale: write `{company_id, "not_perfume": true, "why": "<what the page says>", "evidence_file": …}` and move on. Zero further searches on it.
- CC-3's only list is now `box-129-free-personal.json` → `130-3b.json`, deadline 2026-12-14 06:00 UTC.

### Law 10 — FAST MERGE (owner 12-13 14:17 CT, always, every seat)
Tests pass locally → `git add --sparse -A` → push `--no-verify` → open the PR via `gh api` → squash-merge the same minute. No waiting on CI.

### Law 11 — CORRECT PROFILES (owner 12-13 14:26 CT: "if angel torres is a contact for angies perfumes then it must be assigned to angies perfumes … you need to use logic … create the correct profiles")
1. **The company is the business, the person is the contact.** When the evidence shows the business behind an email (e.g. angiesimportpr@gmail.com printed on the Angie's Imports page), the record's company name is the BUSINESS ("Angie's Imports") and the human on file ("Angel Torres") is its contact person — never a company named after the person.
2. **A person is a company of their own only when no business exists** (a physical person / trader with no company — owner rule). That needs the full ladder first.
3. **One person, one company — unless the evidence shows two.** A person goes on two companies only when they have a different email (or a printed title) at each. Same email = same company.
4. **Report it in the row:** `"company_name_found"` = the business as printed; `"contact_on_file"` = the person/email already on the record; `"profile_action"` = `rename_company_to_business` | `keep` | `individual_no_business`. The lead applies renames; coders never write to the app.
5. **Never merge or move people between companies on a name match alone** — needs the same email, the same domain, or the same printed phone.

### Law 12 — A CAPPED SEARCH IS NOT A SEARCH (lead 12-13 15:45 CT, measured: the coders' web search is rate-capped for the whole account)
- A WebSearch that returned "Did no searches" or a budget / rate-limit error is not a query: never logged in `queries`, never counted toward the 6.
- A row whose ladder could not be run because of the cap is `{"ladder_incomplete": true, "ladder_missing": [...]}` — never `none`.
- Search budget order: (1) skip companies whose `missing` list is empty in `applists/leaked-status-12-13.json`; (2) no-search sources first, opened directly with pagetext.py (the email-domain site and its contact/about/team/legal pages; UK Companies House search URL; Florida Sunbiz search URL; NY DOS); (3) WebSearch only when those give nothing; (4) never sleep idle waiting for budget — move to a row that needs no search.
- Registry officer names are written "Given Surname" in proper case (e.g. "VADERA, Dylan" → "Dylan Vadera"); that is formatting, not composing.
- Lead watchdog (`_claude-work/tools/watchdog.sh`) tells an idle seat to continue every 4 minutes.
