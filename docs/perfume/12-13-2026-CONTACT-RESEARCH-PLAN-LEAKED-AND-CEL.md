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

## 7. No drift

- Only these lists, only these methods, only this format.
- No new lists, no research leads (hidden by owner 12-13), no price list sending, no deleting anything.
- Questions go to the lead in the pane; the method does not change without an owner instruction written here.
