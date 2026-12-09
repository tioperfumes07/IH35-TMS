# ROUND L.73 — 12-09-2026 16:45 CT (22:45 UTC) — LEAD → CC-1 / CC-2 / CC-3 — PERFUME APP: HK ON-HAND ENGINE · TESTER ENGINE · UPC ENGINE

Owner 12-09 15:44 / 15:49 / 16:28 CT: "you need to complete the perfume app. i need the app to work" · "create efficient engines" · "all our items should have upc now in testers sets all fragrances" · "all tabs must always have the last reception date, the aging" · "only warehouse 008, consolidate the items ... i just need the quantities" · "only beauty and cosmetics etc. no samsung, no licor no tobaco" · "separate as we do in ours, men, woman, tester men, tester woman, set man, set woman then the blotters etc".

LAWS (every seat): FAST MERGE (local green → push → PR → squash-merge, no CI wait). Finish your block completely — if you were mid-task, finish it right after this block and name it by ROUND in your OUTBOX. Check for local work not pushed: if complete, push/merge/deploy and report the SHA. Self-service: you have the same data, repo, Neon and files as the Lead — resolve your own blockers, never wait. Every OUTBOX line opens with a Laredo CT time stamp. No test/sample data in production. Run every SQL on real Postgres before merge. Perfume app only; trucking frozen.

SOURCE FILES (owner's, read-only, all on this Mac):
- `~/Downloads/_claude-work/hk/D365 On hand Report (Formulas) 12072026.xlsb` (email from rarbelaez@hkgdutyfree.com 12-07 14:59 CT "Inventario") — 7 tabs: On hand list 28,222 rows · Released Products 32,173 · Price Groups 54,771 · Items by Category 32,181 · Items by barcode 16,766 · Purch Rec Log 71,821 · All Purchase Orders 616.
- `~/Downloads/Inventory aging 11-17.xlsx` (Nov snapshot, already loaded live as the HK aging snapshot).
- `~/Downloads/_claude-work/hk/Invoiced_Sales_Order_Lines.xlsx` (sales Oct 1–Nov 22, 7,356 lines, sales price + invoiced cost).

MEASURED (12-07 file, Lead, 22:40 UTC): Main category FRAGRANCE & BEAUTY = 19,515 of 28,222 On hand lines; Items by Category 11,162 beauty of 32,181. Warehouse 008 beauty = 2,450 lines → 1,607 items (494 items sit on more than one location), 210,859 pieces. Other main categories (ELECTRONIC 9,921 items, WATCHES 6,355, APPARELS, GIFT ITEMS, LIQUOR 438, TOBACCO 194, ALTERNATIVE TOBACCO 38, PET …) are OUT of every perfume screen. Category suffix "(0320)" = men's, "(0323)" = unisex, none = women's (except TESTERS without suffix: gender from the name / its regular).

---

## **CC-1 — L.73.1 — HK D365 ON-HAND IMPORT ENGINE (inventory snapshot v2)** — due 2026-12-10 06:00 UTC · if missed CC-2 takes it

1. Import engine for the D365 on-hand .xlsb (all 7 tabs) into the perfume inventory snapshot tables you already have (extend, never a second table). Keep FRAGRANCE & BEAUTY only.
2. Consolidate per item per warehouse: qty = SUM over locations. Warehouse 008 must read 1,607 items / 210,859 pieces on this file.
3. Per item store: avg cost (Cost), last cost (Purchase Price), Price 10/20/30/40, Sales Price, vendor account, on order, ALL barcodes (On hand Barcode + Items by barcode), last received date = max(On hand "Last received date", Purch Rec Log Date Physical) — per item and per warehouse 008 — and aging days = report date − last received.
4. Compare with the Nov 11-17 snapshot: items new in Dec, items gone, qty and avg cost change — endpoint + Inventory home section + Excel export.
5. Every price-desk tab (Purchase, Trading, Wholesale, Competition, List analysis, All items, My offer, My inventory, Need to buy) and Inventory home show Qty 008, Last received, Aging days; Excel exports carry them.
6. Mail engine: attachments "D365 On hand Report*.xlsb" from @hkgdutyfree.com import automatically into a new snapshot (old snapshots kept for comparison).
7. Load the 12-07 file live and paste in OUTBOX: items 1,607 / pieces 210,859 for 008, beauty-only counts, Nov-vs-Dec counts.

## **CC-2 — L.73.2 — TESTER ENGINE + TESTERS REPORT** — due 2026-12-10 06:00 UTC · if missed CC-3 takes it

Owner rule (memory 11-25, already in use for the 11-25 / 12-03 lists — NOT a new rule): a tester's price = (1) the price it already sold at (HK sales lines, warehouse 008) → else (2) lowest vendor list price → else (3) its regular item's my-list price × price_levels.tester_pct (live = 70); if La Esperanza / Sonia / Broadway is the same or lower, go at least 10% under them. Per-item override %: Tous Love Me The Onyx Parfum 90 ml tester (HK 106527) = 75% of the regular's price (owner 12-09).
1. Engine computes, per tester: regular item (existing tester→regular link; 2,944 of 4,385 linked live — extend linking to every HK 008 tester), sold price + qty + date (sales lines), lowest vendor list price + vendor, Esperanza/Broadway/Omni/Sonia price, regular my-list price, tester_pct result, recommended price + which rule gave it, cost (HK; $0 is real for testers — show it, never invent).
2. Flag testers whose sold or vendor price is above the % of regular.
3. New tab "Testers" on the price desk (same filters as other tabs) + Excel export with UPC, brand, description, size, type, gender, qty 008, last received, aging.
4. Per-item tester % override (item profile) with history row.
5. Paste in OUTBOX: testers in 008, linked to a regular, priced by each rule (counts), Onyx 106527 result.

## **CC-3 — L.73.3 — UPC ENGINE + ITEM COLUMNS EVERYWHERE** — due 2026-12-10 06:00 UTC · if missed CC-1 takes it

Owner: "all our items should have upc now in testers sets all fragrances etc." "confirm with all other vendors the upc codes for all testers and any items we have in common".
1. For every item on My offer list (Offer 4 v3, 1,056 lines) and every HK 008 beauty item: collect every UPC any vendor list prints for that same item (identity rules: same size ≤1.35×, same kind tester/set/mini/refill, same gender, same edition). Exactly one vendor UPC + identity pass → set it on the item (history row "upc from vendor list <vendor>"); several UPCs → keep all as alternates; a UPC already on another item → Review (never auto-merge).
2. Testers: vendor tester lines (TESTER/TST/T/UNBOXED) give the tester UPC — never the regular bottle's UPC.
3. Report (tab + Excel): items still without UPC, UPC conflicts, UPCs added (by vendor).
4. Item columns on every perfume tab and export: Brand, Description, Size ml, Type (EDT/EDP/Parfum…), Gender, Kind (Regular/Tester/Set/Mini/Sample/GWP/Body/Cosmetic/Blotter), sections Men / Women / Unisex / Tester Men / Tester Women / Set Men / Set Women / Minis & samples / Gift with purchase / Body / Cosmetics / Blotters & other.
5. Items by barcode view: item number ↔ barcode with description + all item columns.
6. Paste in OUTBOX: UPCs added, items still without UPC (offer list and 008), conflicts.

LEAD (in parallel): builds the owner's Excel files from the same sources (008 consolidated on-hand workbook with every tab enriched, Testers file, Nov-vs-Dec check, UPC verification) and verifies every item; uses your engines' live numbers as the cross-check.
