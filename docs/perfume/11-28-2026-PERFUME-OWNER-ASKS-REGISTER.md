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

## Rule for every seat (owner law, restated 17:03 CT)
FAST MERGE LAW — the 4-minute weekend method: targeted tests + the guards you touched pass locally → merge at once. Backend tests run on a
real migrated Postgres (this Mac: localhost:5432, a DB of your own, `DATABASE_URL=postgres://localhost:5432/<yours> npm run -s db:migrate`,
never without that explicit local URL). Never a test / sample row on production.
