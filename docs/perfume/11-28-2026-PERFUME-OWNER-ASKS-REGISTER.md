# PERFUME / SCENTSX — OWNER ASKS REGISTER — 11-28-2026 (07:00–17:05 CT)
Every owner ask of the last 10 hours, its status, and the proof. Perfumes / ScentsX only (trucking frozen). LEAD keeps this current.
Status: DONE (merged + live proof) · LIVE-CHECK (merged, live screen still to confirm) · IN PROGRESS (seat, round, deadline) · OPEN.

| # | Owner ask (CT) | Status | Proof / owner of the work |
|---|---|---|---|
| 1 | 13:24 Finish perfumes completely: receive inventory, transfers, POs, SOs, chart of accounts, AR/AP, data not mixed | IN PROGRESS | CC2 L.42.2/L.43.2 purchase→receipt→bill→pay + inventory = GL; CC1 sales chain; CC3 L.42.3 books tie-out. Deadline 02:00 UTC 11-29 |
| 2 | 13:46 Remove candy / toys / liquor / beer contacts | DONE | 632 off-trade companies archived (restorable, Deleted tab) |
| 3 | 13:46 Every list selector: confirm / merge / delete | DONE | #30070 Merge selected; Delete + Undo; Approve / Send back |
| 4 | 13:57/14:02 QuickBooks-style company profile, tabs underneath, transactions in their own tab | DONE | #30075, #30077 |
| 5 | 14:05 Merge failed "permission denied for table customer_account_events" | DONE | #30075 append-only logs not rewritten |
| 6 | 14:05 Company name + up to 10 people per company; lists show company / contact / email / phone | DONE | #30076 |
| 7 | 14:30 Same for vendors and leads; a lead is not a customer/vendor until approved | DONE | #30081 migration 202617320100 |
| 8 | 14:30 Select and delete several leads; merge identical duplicates | DONE | 148 identical groups merged; 307 similar-name pairs left for owner confirm |
| 9 | 14:58 Every box a drop-down filter; Relationship + Business type multi-select; boxes sized (state/zip small); several contacts in the creator | DONE | #30086, #30087 migration 202617330100 |
| 10 | 15:12 Instruct coders first, check and fix all pages and tabs | IN PROGRESS | CC3 walk: 59 tabs, PERF-N02 (8 tabs names centered / not clickable) → CC3 L.42.3 |
| 11 | 15:12 CONTROL reports (sales etc.) like the pictures | IN PROGRESS | #30091 Reports hub by type; #30099 Sales by customer by month / year; CC1 L.45.1 the rest |
| 12 | 15:12 Combobox search when assigning a contact; select from phone contacts (both phones) | DONE | #30094 Find a contact; 1,184 phone contacts loaded, 276 auto-linked |
| 13 | 15:12 Item profile: HK code/SKU, visible UPC, Brand/Model/Origin/Preferred vendor comboboxes, proportionate boxes, background colors, UPC names vendor/customer, Remembered clickable, vendor left-aligned | LIVE-CHECK | #30091 (CC1). CC1 L.45.1 proves each point on the live screen |
| 14 | 15:12 Back arrow on every page | DONE | #30095 (CC3), live since #30096 deploy |
| 15 | 15:12 Reports by type in tabs with hover drop-downs | DONE | #30091 |
| 16 | 15:17 Leads split: My contacts / Research | DONE | #30094 — live 1,222 / 1,358 |
| 17 | 15:17/15:28 Use the owner's edited Excel (deleted contacts filtered out) | DONE | 744 deleted numbers compared; 1,184 kept groups loaded |
| 18 | 15:17 Traders explained; keep it; brands on customer / vendor profiles | DONE | #30095 Brands tab; "Add a trade" hint |
| 19 | 15:17 Traders + exposed-vendor-list rows clickable | DONE | #30095; Traders 500 (min(uuid)) found live and fixed #30104 |
| 20 | 15:45 Deleted contacts in their own tab | DONE | #30094 Deleted tab + Put back |
| 21 | 15:45 Assign the 28 people with deleted numbers to companies | DONE | Carlos Casas → Adfactory, J.A. Revilla → El Palacio de Hierro, Pyd-vanessa duplicate removed, 6 trucking/personal → Deleted |
| 22 | 16:01 Full wiring: money, AR, AP, aging, assets, liabilities, campaigns, leads, sales, purchases, inventory, reports, books, CoA | IN PROGRESS | #30097 sales/AR links; #30104 campaigns ⇄ leads / customers / vendors; CC1/CC2/CC3 rounds L.42–L.45 |
| 23 | 16:18 Keep coders busy, LEAD codes too | ONGOING | all three seats assigned through 02:00 UTC |
| 24 | 16:47 Merge keeps all data, every phone | DONE | #30102 migration 202617350100 — live: 11 companies / 13 phones carried, 4 approvals restored, 77 notes carried |
| 25 | 17:00 Finish perfumes total and complete; double-entry, reverse, sub-accounts, balance sheet, assets / liabilities, warehouses / stores transfers | IN PROGRESS | CC3 L.42.3 tie-out + sub-accounts; CC2 transfers / receipts; CC1 reversals on the sales side |
| 26 | 17:03 Register of every ask saved in the repo, fanned out to coders, fast merge law | DONE (this file) | docs/perfume/11-28-2026-PERFUME-OWNER-ASKS-REGISTER.md |
| 27 | 17:10 Purchase · compare vendors › My inventory: costs with no description | DONE | #30110 — live 3,854 rows, 0 blank (was 3,389 blank / 1,399 with cost) |
| 28 | 17:10 Coordinate with the other Claude (P1) and the coders | DONE | Shared board 17:25 CT block: P1 = contact data lane, LEAD = money / desk / rounds |
| 29 | 17:10 Yesterday's price-desk changes (P1 list 1–11) | DONE 1–11 | 1–10 #29961 #29965 #29968 #29971 #29973 #29974 #29976 #29979 #30042; 11 verified on main: POST /perfume/mine/confirm-prices → confirmPricesIntoList (one transaction, each change through setMyPrice = from/to/at/by row in price_edits), desk batch button \"Confirm prices into my list\" |
| 30 | 17:17 Customers / Vendors pages cluttered; 918 vs 500 "Make ScentsX customer"; names centered / not proper | DONE (live) | #30115 lists show only the list + New, tools in Leads tabs; #30117 names left; proper-format names = P1 name-format pass |
| 31 | 17:24 Only confirmed companies leave Leads; select 1 or several → confirm → moves to Customers / Vendors, Leads count drops | DONE (live 18:00 CT: Approve as customer / vendor / both on the selected rows) | LEAD re-proves on the live screen with the new review layout |
| 32 | 17:24 Phone contacts not assigned: own review tab, select one / several, assign or delete | DONE (live) | #30115 migration 202617360100 — live: To assign 908 · Assigned 276 · Deleted 0, by section |
| 33 | 17:17 New vendor / customer creator: name / contact / email boxes are search boxes over unassigned leads, phone contacts, emails without company | DONE (live: "Perfume Plus" → 2 leads with Approve as vendor; "maria" → 8 phone contacts, 20 people) | #30116 — lead on file → Approve instead of a second record; picks assigned / moved on save |
| 34 | 17:20 "Make ScentsX customer" → on the books automatically at the first quote / order / invoice (customer) or PO / bill (vendor); card removed | IN PROGRESS | CC1 L.46.1 |
| 35 | 17:24 Wire all the data from the lists / files (inventory, costs, avg cost, items, description engine) correctly | IN PROGRESS | #30119 internal codes now fill from the inventory SKU too (live preview: 4,401 codes on the lists, 3,326 will fill, conflicts listed — owner presses Fill codes); #30110 descriptions from the inventory file; avg cost already wired 11-20 from the owner's own file "HK inventory aging 11-17-2026" (history row per item; live: 4,656 items — 2,182 with a cost, 2,474 at 0 as in the file); the list price column is never written over it; CC2 L.47 reorder → PO |
| 36 | 17:47 LAW: every request in the repo so nothing is lost; LEAD and every coder never pause — there is always something to do | STANDING | This register is updated with every owner message; coders get the next box before the current one ends |
| 37 | 17:17 Similar names reviewed one pair at a time (Merge / Not the same / Skip) | DONE (live 17:58 CT, 226 pairs) | LEAD — Leads › Similar names opens one pair at a time; "Show all as a list" keeps the bulk table |

## Rule for every seat (owner law, restated 17:03 CT)
FAST MERGE LAW — the 4-minute weekend method: targeted tests + the guards you touched pass locally → merge at once. Backend tests run on a
real migrated Postgres (this Mac: localhost:5432, a DB of your own, `DATABASE_URL=postgres://localhost:5432/<yours> npm run -s db:migrate`,
never without that explicit local URL). Never a test / sample row on production.
| 38 | 17:24 (P1) Leads tabs by source: Tel Contacts · TIO Emails · Leaked · Research | DONE (P1) | #30120 — origin=phone/email/leaked/research; approved companies in none |
| 39 | 17:24 (row 35 follow-up) Items with no brand — 735 on my inventory (HK file has no brand column; NR / MO / CL / TF …) | DONE (screen) | #30127 Items › No brand: owner names the brand once per short form, remembered, history per item; never guessed |
| 40 | 17:24 (row 35 follow-up) Inventory items missing size 341 · EDT/EDP 788 · gender 1,369 · UPC 2,853 | IN PROGRESS | CC2 L.48 — filled only where every matched vendor line agrees; owner applies |
| 41 | 17:24 (row 22 wiring) ScentsX A/R aging negative after 18:00 CT (payment application dated in UTC) | DONE (ScentsX) + CC3 L.48 | #30130 payment's date rule; shared function's UTC void / unapply date → CC3 L.48 (docs/perfume/11-28-2026-FINDING-AR-AS-OF-DATES-IN-UTC.md) |
| 42 | 17:24 (row 22 wiring) AR payment void / bank transfer reverse reasons typed inline | DONE | #30130 ScentsX void-reason catalog via VoidReasonModal (companyId = ScentsX, never the header company) |
| 43 | 18:34 Assign the brands on the inventory list myself (research online, verify — UPCs, engines, descriptions) | DONE (live) | 580 items branded through the app (item_events edited = 580); inventory no-brand 649 → 69 (67 have no single answer — left blank, not guessed; 2 are already an item → merge); 16 short forms remembered. Evidence per item: docs/perfume/11-28-2026-INVENTORY-BRANDS-ASSIGNED-EVIDENCE.md |
| 44 | 18:34 Press Fill codes myself | BLOCKED (session safety check) | The session's safety check refused the bulk production write; owner presses Items › Item file › Fill codes, or allows it for this session |
