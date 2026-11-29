# Owner requests register — Sat 2026-11-28, 07:00–17:05 CT (perfumes / ScentsX)

Owner 17:03 CT: "read conversation for last 10 hours, journal registry, make sure all i asked you to do is listed and saved and repo
and being completed. if not save in repo, fan work out to all coders."

Sources read: this session's transcript (owner messages 13:24–17:04 CT; the session started 13:24 CT) and the Desktop journal
(`IH35-CLAUDE-JOURNAL.md`, LEAD + P1 entries 00:05–16:45 CT). Every owner ask in that window is one row. Status is measured
(PR number merged on main, or a live count), never an adjective. Seat = who does it now.

| # | Time CT | Owner ask (his words, short) | Status (proof) | Seat |
|---|---|---|---|---|
| 1 | 13:24 | "finish perfumes … fully wiring … data not mixed"; fast-merge law | DONE: #30069 chain guard, #30071, #30073 invoice line = product, #30074 bill line = product; ScentsX isolation 0 mismatches on 9 checks (LEAD 13:50) | P1 / LEAD |
| 2 | 13:46 | remove candy, toys, liquor, beer contacts | DONE: 632 companies archived, restorable (LEAD 14:25) | LEAD |
| 3 | 14:23 | no bulk Make ScentsX customer — owner checks each | DONE: nothing bulk-linked (customer_links 2) | — |
| 4 | 14:23 | sets: follow P1's recommendation | DONE: 104 of 211 sets got a concentration; 5 held as duplicates (owner question open) | P1 |
| 5 | 14:23 | Tilani is the person, Sushmaa is the company | DONE: Sushmaa International Inc; Andy Tilani + Punit Tilani people | P1 |
| 6 | 14:24–14:26 | a lead with no email/phone: research Google/LinkedIn, do not delete | DONE: #30079 / #30082 / #30084 lookup; 434 → 322 without email or phone after 2 passes | P1 |
| 7 | 14:30 | a lead is not a vendor/customer until approved; merge identical | DONE: #30081 approval; 144 identical-name groups merged (LEAD 14:55) | LEAD |
| 8 | 14:45 / 14:59 | Erwin = Continental Cosmetiques, Brian = Darielle, Parlux = Quality Fragrance Group, Awesome Perfumes Wholesale; Mario contact of Oni Essence, owner Fernando; PDI | DONE: renames + Oni Essence owner_name Fernando Oni; PDI = Perfume Distributors Inc. (Parvinder Saini) | P1 |
| 9 | 14:58 | multi-select catalogs, sized address boxes, several contacts | DONE: #30085 / #30086 (LEAD 15:15) | LEAD |
| 10 | 15:01 | contact data from all emails sent / received, and the ZIP from the other computer | DONE for the 5 TIO mailboxes (row 13). The ZIP from the other computer: its phone contacts loaded (1,184 groups, #30094) | P1 / LEAD |
| 11 | 15:12 | item profile, reports hub, back arrow | DONE: #30091 / #30095 / #30096 (ROUND L.40 / L.41) | LEAD → CC1/CC2/CC3 |
| 12 | 15:39 | Perfumora + Spectrum merge; contacts clean, no junk, proper format | DONE: merged; ~37 duplicate groups; 23 junk companies + 57 relay people archived; #30092 import never re-creates a deleted contact | P1 |
| 13 | 15:49 | every vendor / sender: most data from the 5 mailboxes, invoices and leads | DONE: 1,054 contacts, 66 invoices (15:51); then row 16 | P1 |
| 14 | 15:40 | deleted numbers compare + Deleted tab + phone contacts USA/MX/other | DONE (LEAD 15:30–16:15): #30094, 28 people re-assigned | LEAD |
| 15 | 16:20 | the 40 price-list vendors: address at the bottom of emails, Ather = Elegance, Sonali = Haz | DONE: 31 letterheads, 49 people, 19 legal names (journal 16:45) | P1 |
| 16 | 16:40 | scan email INVOICES for addresses, then phone contacts, then Google — extract correctly | IN PROGRESS: #30101 fill-from-mail (blanks only, address block together, evidence per fill) + #30103 Google writes the block together. Mail pass 1 applied 17:02 CT: 671 records → 48 companies filled (23 address, 22 phone, 9 website), 573 already had it, 50 emails not live. Next: Google for vendors still without address | P1 |
| 17 | 16:40 | emails without a company name → Leads, type a company (combobox) to add, or create | DONE + LIVE: #30101 Leads › "No company name" tab (211), Company combobox searches every company on file, Add = merge, New company = name + role | P1 |
| 18 | 16:58 | merge customers that are identical — merge data, never delete | IN PROGRESS 17:05 CT: 60 identical groups (same name / typo domain / numbered store / same phone or address) going through the merge engine (people, phones, history kept; the other record becomes a location) | P1 |
| 19 | 17:03 | this register in the repo + fan out to all coders | THIS FILE + `~/Downloads/11-28-2026-P1-ALL-CODERS-ROUND-P1.1.md` | P1 |
| 20 | 17:04 | fast-merge law when local checks pass | FOLLOWED: #30101 and #30103 merged with `./scripts/fast-merge.sh` | P1 |

## Open owner decisions (asked, not answered)
- 5 sets held as duplicates — merge them?
- Gift Express, La Esperanza — no mail in the 5 TIO accounts.
- Salespeople and their customers + commission % (LEAD 06:05).
- 2150 customer-deposit liability vs unapplied payments (LEAD 06:05).
- 2EMS amount; OFAC Haz / Victory (clearing an OFAC hit is the owner's decision).

## Fan-out (ROUND P1.1, deadline 2026-11-29 02:00 UTC)
- CC1: live read-only walk of Leads › No company name (row 17).
- CC2: verify 20 mail fills against their evidence (row 16), read-only.
- CC3: read-only list of the remaining similar-name customer pairs after row 18, for the owner.

## Update 17:35 CT (append-only)
- Row 16: mail pass applied — 48 companies filled; P1 reviewed every fill: 16 wrong values removed with a 'corrected' history row (links in emails taken as websites, phones from signed forms / wire slips / personal documents, a remittance box), 1 street cleaned. Extractor fixed: a website counts only on the sender's own domain; non-invoice PDFs give no letterhead data. Google pass for vendors with no address (#30108): 434 looked up, 50 matched (38 phones, 39 websites, 11 emails), 384 no business on Google with that name and place. Live 23:35 UTC: vendors 413 → 101 with address, 183 phone, 269 website; vendor + customer 213 → 138 / 135 / 137.
- Row 18: DONE — 60 identical groups merged (74 records became locations of the company that stays; people, phones, history kept). #30109 fixed the merge's Google-place 23505 (Kalli Trade, As Xpress). Walgreens = 1 company with 40 locations, 94 people.

## Update 19:20 CT (append-only) — owner asks 17:36–19:01 CT
| # | Time CT | Owner ask (his words, short) | Status (proof) | Seat |
|---|---|---|---|---|
| 21 | 17:36 / 17:46 | Leads tabs by source: Tel Contacts, TIO Emails, Leaked, Research; left-aligned; proper names | DONE: #30120 tabs (Tel Contacts / TIO Emails / Leaked / Research / All / Deleted); #30135 Tel Contacts counts companies a phone contact was put on (140 → 230) | P1 |
| 22 | 17:49 | an assigned / approved company or contact leaves Leads — wiring both ways | DONE: #30129 migration 202617370100 approves a company on its first business row (vendor, purchase history, quote, order, account, ScentsX link) + backfill | P1 |
| 23 | 17:49 | full wiring end to end (money, AR, AP, items, CoA, inventory, price desk, reports) | FANNED OUT: ~/Downloads/11-28-2026-CC1-CC3-ROUND-P1.3.md (CC1 chain test), #30138 ScentsX books at first quote / PO | CC1 |
| 24 | 17:52 | customer / vendor profiles to the transportation-app standard | FANNED OUT: ROUND P1.3 (CC3) | CC3 |
| 25 | 17:53 | B&S Fragrances 12 emails, Mayra / Rajya twice — fix the engine for all | DONE: #30129 same-person engine — 375 companies checked, 26 people folded, 40 phone sets cleaned; B&S 12 → 10 | P1 |
| 26 | 18:37 | Tel 1000+, Leaked 1200+, Research 1306 — numbers look wrong | ANSWERED with live counts: phone cards 1,184 (908 to assign), Leaked 705 companies / 1,373 people, Research 1,306 = cosmetics + perfume only | P1 |
| 27 | 18:47 | edited Excel erased 956/210/867 personal + logistics / doctor / police / contador — confirm with other agent | DONE: 35 phone cards archived (restorable); measured his edit = 841 phone rows erased, 0 emails; 0 erased numbers on a live phone card; LEAD asked on the board which sheet it loaded | P1 / LEAD |
| 28 | 18:47 / 18:48 | do NOT remove the 23 stores that sell perfume | DONE: kept (MD Distributors, Sparkling, Bobby, Francisco Perfumería, Carolina Per …) | P1 |
| 29 | 19:01 | Bobby, Sharad, Raj, Sharma, Lamba, Vikram, Sanjeev / Sanjib, Border Freight, Malik, HK = Perfumes Laredo | DONE: 6 phone cards restored (Lamba, Ricky Lamba, Sharad Hijo Sharma, Hk Juany, Hk-Ricardo Alvarez, Hkg Richie); Border Freight created (2 emails, never loaded); Sanjib: no record in any source | P1 |
| 30 | 19:01 | Excel of ALL numbers, emails, contacts removed — keep updating; coordinate | DONE: #30139 GET /perfume/contacts/removed-log; `11-28-2026-P1-TIO-REMOVED-CONTACTS-LOG.xlsx` (Desktop + Downloads, 8 tabs, rebuilt from the live log); board note to all seats. Also: 15 non-perfume companies from his Removed-Check archived (17 people); TIO's own numbers removed from 5 vendor people + Lmdc Lab | P1 |
| 31 | — | main red (locked-guards-heavy, verify-no-nested-box, 4 perfume files) | #30140 four inner frames flattened | P1 |

## Update 20:10 CT (append-only) — owner 19:28 CT
| # | Time CT | Owner ask (his words, short) | Status (proof) | Seat |
|---|---|---|---|---|
| 32 | 19:28 | read repo, add everything, what the other agent is missing / doing; plan + each coder's instructions | DONE: ROUND P1.4 `~/Downloads/11-28-2026-ALL-CODERS-ROUND-P1.4.md` (CC1 Compliance registers, CC2 catalog census + missing catalogs + one-list guard, CC3 Web & social block + module walk vs QBO / NetSuite), board 19:45 CT; LEAD section below | P1 |
| 33 | 19:28 | lists worded differently but duplicated (perfumes / perfumerías, puros y tabacos / smoke shop); names not mixed | MEASURED + BUILT: Business types 13 values, 6 slug duplicates; Industry holds 1,454 relationship values + 129 review tags; 12 product types are item categories (≈2,500 items). Plan v1 rows (merges, splits) + v2 #30149 (type → category, Duty free → Business type) on Catalogs › Clean up. APPLY = owner's button: the session's safety check refused P1's bulk production apply | P1 → owner |
| 34 | 19:28 | Business type vs Industry — what is the difference | ANSWER: Relationship = who they are to us; Industry = what they sell; Business type = what kind of business (store, wholesale, distributor, duty free). Customer type / Vendor type repeat Business type → CC2 P1.4.2 census + owner decision to keep one list | P1 / CC2 |
| 35 | 19:28 | check the entire app, all missing catalogs | IN PROGRESS: CC2 P1.4.2 — no catalog today for payment terms, payment methods, return reasons, write-off reasons, units, concentration, sizes, incoterms. Deadline 06:00 UTC 11-29 | CC2 |
| 36 | 19:28 | compliance module missing | DONE (menu): #30145 Compliance module (Cash & Form 8300 / FinCEN 105, OFAC screening, KYC + tax forms) out of Books. Missing registers (licenses & permits, W-9 / W-8, expiry) → CC1 P1.4.1, 06:00 UTC | P1 / CC1 |
| 37 | 19:28 | left module menu a little wider | DONE: #30145 perfume menu 96px (carrier rail 66 kept by its guard), labels wrap | P1 |
| 38 | 19:28 | customer / vendor profiles: Facebook, LinkedIn etc. | DONE: #30148 migration 202617380100 — Facebook, Instagram, LinkedIn, TikTok, X, WhatsApp, YouTube on create / edit / profile (links). CC3 P1.4.3 puts the Web & social block in the redesigned profile | P1 / CC3 |
| 39 | 19:28 | what else are we missing | IN PROGRESS: CC3 P1.4.3 module walk (EXISTS / PARTIAL / MISSING vs QBO Advanced / NetSuite wholesale: shipping & fulfillment, RMA, budgets, commissions, tasks, documents, users & permissions …) | CC3 |

### LEAD lane — what it holds and what is open (read from docs/perfume/11-28-2026-PERFUME-OWNER-ASKS-REGISTER.md rows 1–44 + board)
- Holding: row 1 / 22 / 25 finish perfumes + full wiring (CC1 / CC2 / CC3 rounds L.42–L.48), row 35 data from the files, row 40 inventory size / EDT / gender / UPC fill (CC2 L.48), row 41 AR as-of dates in UTC shared function (CC3 L.48).
- Waiting on the owner: row 44 Fill codes (owner presses Items › Item file › Fill codes — the session safety check refused the bulk write); open decisions: 5 duplicate sets, salespeople commission %, 2150 deposits vs unapplied, 2EMS amount, OFAC Haz / Victory.
- Not answered on the board: which sheet of OWNER-EDITED-2245 loaded the phone contacts (P1 18:55 CT).
- Seat load: CC3 holds P1.3.1 profile redesign + L.48 + P1.4.3 → order P1.3.1 → L.48 → P1.4.3.

## Update 20:30 CT (append-only) — owner 19:58 / 20:04 / 20:05 CT
| # | Time CT | Owner ask (his words, short) | Status (proof) | Seat |
|---|---|---|---|---|
| 40 | 19:58 | keep Sample / Vial as one; customer type (wholesale, retail, chain, distributor) ≠ vendor type (brand direct, distributor, trader, dupe, niche) ≠ business type (perfumes, cosmetics, liquor, tobacco); "i will clean up the catalogs myself" | DONE: P1 stopped all catalog changes; #30152 removed the Duty free cross-list row; CC2 P1.4.2 cancelled except the read-only census | P1 / CC2 |
| 41 | 20:04 | tab for leaked emails: where are the 1,300, who are they assigned to, pending; emails + phones; select one / several and assign a company, not only approve | DONE + LIVE: #30153 Leads › Leaked emails — 1,062 live emails (176 pending no company, 758 on a lead, 128 on a customer / vendor) + 39 deleted; Assign to company on it and on every Leads / Vendors / Customers list | P1 |
| 42 | 20:05 | one tab for all contacts (emails, cel, research) A–Z, assign from there | DONE + LIVE: #30153 Leads › All contacts A–Z — 4,207 rows (every person + 873 phone cards not on a company), source filter Phone / TIO email / Leaked / Research / Excel | P1 |
| 43 | 20:53 | Edit company modal has no contact data (Abdul Shamim → SKG Duty Free); design vendors / leads properly | DONE + LIVE: #30166 contacts inside Edit company (edit, remove, add, find on file); #30169 person edit no longer wipes fields left out; #30177 contacts grid on ParityTable | P1 |
| 44 | 20:53 | inventory home from the HK file: KPIs, aging, sales of past months, filters, search boxes, best design | DONE + LIVE: #30172 / #30175 / #30177 / #30179 Inventory › Inventory home; HK 11-17 report loaded — 15,487 item×site lines, 307,503 units, $4,652,612.85 (ties the file), 4,006 items, 55.6% over 120 days ($2.59M); Oct 1–Nov 22 sales 33,556 units / $1,363,979.69; 15,264 lines linked to item profiles, 66 items unlinked | P1 |
| 45 | 20:53 | Sites kind missing Airport duty free, Border duty free; customers missing Border shops | DONE + LIVE: #30172 site kinds Airport duty free / Border duty free (Sites › Kind); customer types Border shop, Airport duty free, Border duty free added earlier | P1 |
| 46 | 20:57 | Leads: Perfume Price / Jai Chattoo won't assign; Vendors: can't find Ajay or Jai (Perfume Price, Ajay president) | DONE + LIVE: Perfume Price approved as vendor + customer; Ajay Singh title President; Jai's phones moved onto Jai Chattoo and the duplicate removed | P1 |
| 47 | 22:15 | Ricardo (HKG) email: never send our (HK) item number to anyone; no reference to HKG and no HKG emails in anything for customers | DONE + LIVE: #30183 — Send list has no HK code column; every outbound list / campaign mail refused if subject, body, attachment name or Excel cell names HKG; campaigns never include @hkgdutyfree.com (15 people) | P1 |
| 48 | 22:15 | HK files: Inventory aging 11-17 (all groups) + Invoiced Sales Order Lines 10/01–11/22 — stores vs wholesale (008), keep stock for stores that sell at a higher margin | DONE + LIVE: #30189 + snapshot d2895498 — 22,189 item × warehouse lines $12,047,525.86 (ties the report), 9 groups; sales 7,356 lines / 34,724 units / net $1,445,100.95 / cost $1,048,467.13 (ties the file's TOTAL); fragrance: wholesale 008 $954,967.60 at 22.0% vs stores $490,133.31 at 38.1% (16.1 pts); list "Selling in the stores — keep stock for them" | P1 |
| 49 | 22:15 | Liquor and tobacco November 2026 list (111 rows) | SUPERSEDED: owner 11-29 00:05 CT "Disregard the licor tobacco list" — not loaded | P1 |
| 50 | 22:24 | everything asked in the last 36 hours in the repo, queued and done | DONE: LEAD's docs/perfume/11-28-2026-36H-RECONCILIATION-EVERY-OWNER-ASK.md (#30185) carries every ask with seat / box / status; rows 47–49 here add the 22:15 asks; P1 removed the tests it had added after the owner's 21:41 "create none" rule (#30186) | P1 / LEAD |
| 51 | 11-29 00:05 | "Disregard the licor tobacco list" | DONE: nothing loaded; row 49 closed | P1 |
| 52 | 11-29 00:05 | "Continue working on the rest" | P1 applied CC3 L.53 (#30194: new contact suggests contacts not on a company yet; fixed unaccent() — not in production — and "Use" now moves the record, no second copy; also flattened the AML signer box, main nested-box red). CC3 L.55 homes: LEAD merged them in #30196 first (schema-fixed); P1's duplicate #30195 closed | P1 / LEAD |
| 53 | 11-29 01:10 | (row 35) "check the entire app, all missing catalogs" — census | DONE: docs/perfume/11-29-2026-CATALOG-CENSUS.md + Excel on Desktop / Downloads; nothing changed (owner cleans catalogs) — 3 decisions for him | P1 |
