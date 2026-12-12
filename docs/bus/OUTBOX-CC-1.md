## 2026-12-12 CC-1 R102.2f MERGED — testers fallback offer/vendor maps for mis-linked rows (PR #30584, SHA eb36899e95)

**MERGED. SHA eb36899e9523628460f47d5af55791afa76438ef. PR #30584. main updated 2026-12-12.**

FINDING: PERF-102.2f — 22 NEEDS live after R102.2e. CTE premise in R102.2e was wrong: 0 of 18,611 snapshot lines point at merged items. Actual cause: price rows linked to wrong item type.

PER-ITEM FINDINGS (9 measured):
- 109784 NR HER MUSC NUDE 100ml: offer $29.40 on TESTER, reg buy $44.00 B&S → T2 fallback=$44.00
- 111256 GUCCI FLORA ORCHID INT 100ml: offer $60.97 on TESTER, reg buy $94.00 Classic → T2 fallback=$94.00
- 111526 CH GOOD GIRL 26 80ml: offer $61.60 on TESTER, no reg buy → T3 fallback tester_offer×70%=$43.25
- 111527 CH GOOD GIRL BLUSH 26 80ml: offer $66.50 on TESTER, no reg buy → T3 fallback=$46.50
- 111528 CH 212 VIP ROSE 26 80ml: offer $44.00 on TESTER, no reg buy → T3 fallback=$30.75
- 19578 CH MEN 100ml: offer $43.40 on TESTER, no reg buy → T3 fallback=$30.50
- 51495 TOUS NEON CANDY 90ml: no rows on tester, reg buy $20.60 La Mina → T2 fallback=$20.60
- 39776 CK ONE SUMMER 100ml: inventory rows only ($0.01/$3.17) — engine fix doesn't apply, still NEEDS
- 109782 ISSEY MIYAKE LEAU DISSEY 24 100ml: no rows anywhere — still NEEDS
- T2 ref prices from 12-10 ($38.10/$65.40/$64.50/$59.90): searched all price_list_rows (current + voided) — not found, presumed removed/expired

FIX: testerOfferMap (offer rows on tester item IDs; fallback for regOffer) + regVendorMap (buy rows on regular item IDs; fallback for vendor_)

LIVE PROOF: PENDING — awaiting Render deploy. Target: 641 · ≥628 priced · NEEDS ≤13 · below 0.

---

## 2026-12-12 CC-1 R102.2e MERGED — testers resolve merged item_id via recursive CTE (PR #30581, SHA 59548c69ce)

**MERGED. SHA 59548c69cea258d01e5d513bb91fee27676ca739. PR #30581. main updated 2026-12-12.**

FINDING: PERF-102.2e — 9 extra NEEDS rows (T2 ×4, T3 ×5)

ROOT CAUSE: listTesters queried pricing using raw snapshot item_id. Items merged into survivors appear in snapshot_lines with their old item_id; price_list_rows + regular_item_id moved to the survivor. No merge-chain resolution existed.

FIX:
- desk.testers.service.ts: recursive CTE resolves merged_into_id chain for all snapshot-line item_ids; effectiveId map replaces all pricing queries (vendor, item, sales, comp, upc, hk)
- TesterRow.item_id = effective id so testers-pricing.service.ts lookups also hit the survivor
- testers-pricing.test.ts: count guard updated (needs_price ≤ 13, with_priced ≥ 628); test (a) updated to use tester_item_number; new tests (d) T3 and (e) T2 guard added
- tsc -b exit 0

LIVE PROOF: PENDING — awaiting Render deploy. Will paste live counts (641 rows · ≥628 priced · NEEDS ≤13 · below cost 0) after deploy.

---

## 2026-12-12 CC-1 R103.6 MERGED — perfume.brands ENABLE+FORCE RLS + owner-only policy + REVOKE DELETE (PR #30557, SHA 675ce7d176)

**MERGED. SHA 675ce7d176ef6389a5881c4c073b5c193e2b4fcd. PR #30557. main updated 2026-12-12.**

FINDING: PERF-103.6

DONE bar:
- ✓ db/migrations/202617730100_perfume_brands_rls.sql: ENABLE+FORCE RLS; brands_owner_only policy (FOR ALL USING perfume.is_owner()); REVOKE DELETE FROM ih35_app
- ✓ scripts/verify-perfume-desk-isolation.mjs: BREACH_BASELINE 2→0; run() with retroactive-fix sets (tables fixed by later migration exempt from prior-migration violations)
- ✓ db/migrations/.ledger.json: 1706→1707
- ✓ CLAIMED-MIGRATION-NUMBERS.json: 202617730100 claimed

LIVE PROOF (Neon prod br-fancy-credit-akjnd07a, 2026-12-12 ~01:12Z):
- SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid='perfume.brands'::regclass → t, t ✓
- has_table_privilege('ih35_app','perfume.brands','DELETE') → false ✓
- Brand picker (Chrome): Lead to verify — Perfume › Items brand picker still lists brands.

---

## 2026-12-11 CC-1 R103.2 MERGED — ParityTable multi-sort + per-col filter + Phone assigned/rec (PR #30549, SHA 538facf81e)

**MERGED. SHA 538facf81e. PR #30549. main updated 2026-12-11.**

FINDING: PERF-103.2-D1

DONE bar:
- ✓ ParityTable.tsx: multi-column sort (click = primary, Shift+click = add level, 1/2/3 badges), per-column filter row (text-contains / picklist), both remembered per storageKey
- ✓ PerfumeContactsView.tsx Phone column: green "assigned" badge (contact has own phone) + yellow "rec" badge (company phone_card)
- ✓ PerfumeContactsPanel.tsx + PerfumeLeadsHome.tsx: country column extracted, filterable picklist
- ✓ ParityTable.multi-sort-col-filter.test.tsx: 3/3 pass (multi-sort exact order, Mexico filter, localStorage reload)
- ✓ verify-paritytable-external-sort: guard updated + PASS (selftest + live check)
- ✓ docs/audit/VERIFY-STATIC-BASELINE.json: +verify-responsive-layout.mjs (pre-existing on main, unbaselined)

LIVE PROOF: Lead to verify — Leads list sorted Country ↑ then Company ↑ filtered Country = Mexico; Emails tab Phone column ≥1 assigned + ≥1 rec.

---

_Archive: docs/bus/archive/OUTBOX-CC-1-2026-12-11.md_
