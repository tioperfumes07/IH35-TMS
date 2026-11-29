# 36-HOUR RECONCILIATION — every perfume / ScentsX owner ask, 2026-11-27 10:24 CT → 2026-11-28 22:24 CT

Owner 2026-11-28 22:24 CT (verbatim): "I expect all the items and things and changes and builds I asked for and changes are all in the repo and
are qued to be completed fully and done make sure all changes form the last 36 hours is being built and done. Some might be superseded by
other builds. Check journal etc"

Sources read in full (LEAD, 22:30 CT): ~/Desktop/IH35-CLAUDE-JOURNAL.md (lines 9700–10267, every LEAD + P1 entry in the window), this repo's
docs/perfume/11-28-2026-PERFUME-OWNER-ASKS-REGISTER.md (rows 1–73), docs/registers/11-28-2026-P1-OWNER-REQUESTS-REGISTER-0700-1705CT.md,
docs/bus/11-27-2026-LEAD-OWNER-REQUESTS-WORK-QUEUE.md (Q1–Q16), docs/bus/11-27-2026-LEAD-ROUND-L.31-MASTER-PERFUME-WORK-DISTRIBUTION.md
(M1–M27), the coder boxes in ~/Downloads, open PRs. 242 commits landed on main in the window.

Statuses: DONE = merged and live-checked · OPEN = queued to a named seat with a box · OWNER = needs the owner's decision or press (fact
stated, nothing built on a guess) · SUPERSEDED = replaced by a later ask or build (named).

## A. OPEN — queued, each with its seat and box

| # | Ask (owner time CT) | Seat · box · deadline (UTC) | What is left |
|---|---|---|---|
| A1 | 11-28 21:58 Compliance module finished: FinCEN 105, 8300, W-8BEN, AML (no money-laundering association) declaration, EIN, sales-tax id, RFC, visa, passport, pagarés, on every vendor/customer profile | CC1 · L.54 · 11-29 08:00 | AML table + rule; profile Compliance tab (both roles); module home + tabs; list column. Engine for the rest exists (measured) |
| A2 | 11-28 21:09 Receiving inventory tab + format | CC2 · L.52 · 11-29 05:00 | Purchasing › Receiving: open PO lines, UPC scan, qty/lot per line, receive all, slip PDF/Excel |
| A3 | 11-28 21:13 New contact: typing a name / email shows unassigned leads that start the same | CC3 · L.53 · 11-29 05:00 | unassigned-suggest route + combobox on name/email/phone in every creator, link on save |
| A4 | 11-28 21:37 Every module in Transportation format: home page with KPIs, data, graphics; tabs on top; sub tabs hover | DONE so far: Inventory (P1), Leads (#30184), tabs+hover on every module (#30178). Remaining homes split in §D | Desk, Mail, Vendors, Customers, Campaigns, Traders, Shows, Catalogs, Sales, Purchasing, Items, Reports, Books; Compliance in L.54 |
| A5 | 11-28 21:09 / 16:01 / 17:00 / 17:49 Full linkage + connectivity everywhere (money, AR/AP, CoA, books, customers, vendors, leads, sales, purchases, inventory, receiving, items, catalogs, trades, traders, campaigns, price desk) | ALL · L.51 sweep · resumes after L.52/L.53/L.54 | per-seat trail docs/perfume/11-28-2026-L51-LINKAGE-<SEAT>.md: each link both ways proven on a real DB |
| A6 | 11-28 19:28 Every missing catalog (payment terms, payment methods, return / write-off reasons, units, concentration, sizes, incoterms) | CC2 · P1.4.2 census (read-only; owner cleans catalogs himself, 19:58) | census list to owner; build each missing catalog he names |
| A7 | 11-28 19:28 "what else are we missing" vs QBO Advanced / NetSuite wholesale | CC3 · P1.4.3 module walk | EXISTS / PARTIAL / MISSING table → new boxes |
| A8 | 11-28 15:12 Check and fix every page and tab (PERF-N02: 8 tabs names centered / not clickable) | CC3 · L.42.3 | finish the walk, fix each tab |
| A9 | 11-28 15:12 CONTROL reports like the pictures | CC1 · L.45.1 (PR #30134 open, partly landed as #30130) | land the rest of #30134 or close it with what is covered |
| A10 | 11-28 17:24 / 18:12 Items missing size / conc / gender / UPC | DONE apply (type 635, size 7, UPC 325, gender 492) — conflicts listed in Items › Missing data | owner resolves the conflict rows (read-only list) |
| A11 | 11-28 17:52 Customer / vendor profiles to the Transportation standard | CC3 · P1.3.1 | redesign + live proof |
| A12 | 11-28 17:49 Full wiring both ways chain test | CC1 · P1.3.2 | (#30078 full-cycle test landed) extend to leads/campaigns/inventory |
| A13 | 11-28 18:02 POS codes: 1,813 "review" + 1,772 "not in app" | LEAD | Excel 11-28-2026-Claude-Lead-TIO-POS-CODES-REVIEW.xlsx given; owner marks, LEAD applies |

## B. OWNER — your decision or press (facts measured; nothing built on a guess)

| # | Item | Fact |
|---|---|---|
| B1 | 4 B&S rows: B&S Fragrances and Cosmetics Inc (10 people) · BS GG (Mauricio, Liquor) · B&S Global (distributor) (1) · B&S Brand Distribution BV (B&S Group) (5, Amine, Perfume) | one company with divisions, or separate legal entities? |
| B2 | Salespeople: which names are salespeople, their customers, commission % | LISTA DE CLIENTES POR VENDEDOR has names only |
| B3 | Customer deposits: a true 2150 liability vs unapplied payments (QuickBooks way) | engine for unapplied exists |
| B4 | 321 placeholder costs (1–99¢) need real costs; 4 merged survivors carry a $0 cost while the twin has one (Billie Eilish 2, Clinique mascara …) | L.49 healed the 2 safe ones live (CK Eternity $26.75, D&G Q $56.80) |
| B5 | 1,441 testers with no regular version on any list | needs a supplier list carrying the regular |
| B6 | OFAC possible matches: Haz International 0.737, Victory International 0.609 vs "I A C INTERNATIONAL INC." | clear or confirm in Compliance › Sanctions |
| B7 | Al Hussein list prices are 192.8% of the vendor median (retail/MSRP list?) | nothing changed |
| B8 | 23 stores tagged beer/liquor/tobacco that also sell perfume — keep or delete | kept (13:46 rule) |
| B9 | Archived by the 11-27 Excel apply: Michel Germain, Groupe Bogart, Atelier Materi, Canali — restore? | restorable from Deleted |
| B10 | 9 same-name company pairs in different cities | left for you in Similar names |
| B11 | Sonia: 102 rows where her workbook and the app disagree + 156 unmatched | in Review |
| B12 | 264 UPCs still on 2 products (ties / size gaps) + Guess Bella Vita 250 ml vs 100 ml | held by the 13:09 rule |
| B13 | M Tilani Enterprise — no proof which company | in link review |
| B14 | Catalogs › Clean up › Apply (13 split rows + 7 slug rows) | owner cleans catalogs himself (19:58) |
| B15 | 14 CodeQL user-controlled-bypass findings; Faro purchases past 95-day deadline | trucking/USMCA — frozen until Monday |

## C. DONE in the window (merged + live), grouped — superseded items noted

- Items & desk: product types + testers 70% (#29938/#29939), UPC conflicts (#29940/#29941), item click + creator (#29942), CONTROL item fields + min price (#29948), Inquiry & reports (#29952), item filters (#29987), country of origin (#30009), brands assigned (580 live, #30127/#30132/#30137), item profile (#30091), missing-data fill (#30165), merged-twin costs (#30168 + live 2), POS codes 869 (#30151/#30156/#30159), Fill codes 3,326 (pressed; 3,326 codes_filled events), inventory home + HK report (P1 #30172–#30179), price desk 1–11 (P1 L.30, #30006).
- Money (ScentsX): receivables (#29943), returns (#29947), counts (#29951), purchase bills (#29956/#29957/#29960), ranking (#29972/#30028), statements/JE/GL/assets/loans/periods (#30012/#30013/#30021/#30022/#30025/#30057), banking (#30033), card settlements (#30044), credits & write-offs (#30046), supplier deposits (#30047), refund engines (#30052/#30055/#30056), M1 (#30064), M8 register close (#30066), sales tax (#30060), salespeople (#30062 — names OWNER B2), first-document books (#30138), isolation 0/9 (#30072), full-cycle test (#30078).
- Contacts / leads: duplicate engine + pop-ups (#29982/#29988/#29993/#29996), one vendor record 44/45 (#29991/#29994/#29998), profiles QuickBooks-style (#30075–#30077), approval (#30081 + triggers #30129), company form (#30086/#30087), phone contacts (#30094/#30135/#30154), Leads source tabs (#30120 — SUPERSEDES the 17:36 rename request), All contacts A–Z + Leaked emails (#30153), Leads top tabs (#30178 — SUPERSEDES the old single-tab-row layout), every box a combobox (#30176), speed (#30154/#30158 + indexes), stub merges, Shabbir/Gautam owners, Mexico→USA fixes, person-title catalog + divisions (#30181, live: 78 titles, 144 people linked, divisions set for Amine/Mauricio/Claudia/Thiery), Leads home (#30184).
- Compliance: P1 #30145 module (SUPERSEDED in scope by A1 L.54, which finishes it).
- Speed / main green: #30031 #30034 #30036 #30105 #30112 #30140 #30155 #30158 #30177.

## D. Module homes (A4) — split now

| Module | Seat | After |
|---|---|---|
| Customers, Vendors, Campaigns, Traders, Shows | CC3 | L.53 |
| Purchasing, Items, Sales | CC2 | L.52 |
| Compliance | CC1 | L.54 (in scope) |
| Books, Reports, Catalogs, Desk, Mail | LEAD | now |

Every home: KPI strip (clickable to the tab it counts), 1–2 charts, one table, live counts only — same pattern as PerfumeLeadsHome.tsx /
PerfumeInventoryHome.tsx; first tab of the module so the sidebar opens on it. Fast-merge law. No new guards.

## E. Added by P1 23:05 CT — the 22:15 CT asks (HKG files + Ricardo's rule)

| # | Ask | Status |
|---|---|---|
| E1 | Ricardo (HKG): no HK item number, no HKG reference, no HKG email in anything sent to a customer | DONE #30183 (Send list HK code column removed; outbound mail refused on any HKG reference; campaigns skip @hkgdutyfree.com) |
| E2 | Inventory aging 11-17 (all groups) + Invoiced Sales Order Lines: stores vs wholesale 008 margin | DONE #30189 + live snapshot d2895498 — $12,047,525.86 / 22,189 lines; sales net $1,445,100.95, cost $1,048,467.13; fragrance wholesale 22.0% vs stores 38.1% |
| E3 | Liquor and tobacco November 2026 list (111 rows) | SUPERSEDED — owner 11-29 00:05 CT "Disregard the licor tobacco list"; nothing loaded |
| E4 | Rule 70 ("create no tests") — P1 had added tests after 21:41 | DONE #30186 removed them |
| E5 | Main red: verify-orphan-fk-inventory (customer_refunds / vendor_refunds display_id, vendor_refunds.vendor_id) from #30052 / #30056 | LEAD (money lane) — posted on the board 22:55 CT |
| E6 | A6 catalog census (owner 19:28 "all missing catalogs"; read-only per 19:58) | DONE P1 — docs/perfume/11-29-2026-CATALOG-CENSUS.md + Excel 11-29-2026-P1-TIO-CATALOG-CENSUS.xlsx: 13 Catalogs lists, 8 catalog tables, 6 lists fixed in code, 3 not in the app; 3 decisions for the owner |
