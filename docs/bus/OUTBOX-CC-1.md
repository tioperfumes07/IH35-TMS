## 2026-12-12 CC-1 R108.1 MERGED — batch name-people route: website schema.org + mail index (PR #30682, SHA 3d4c83fcd2)

**MERGED. SHA 3d4c83fcd20d07c785a2ef593d33703a79e66f40. PR #30682. main updated 2026-12-12.**

FINDING: PERF-108.1 — 788 contact_people records on private (non-free-mail) domains with no person name

ROOT CAUSE: No batch naming service existed. contact-enrich enriched phone/evidence only. Website schema.org people not cross-referenced against email local-parts.

FIX:
- contact-enrich.service.ts: export readWebsite (was private)
- name-people.service.ts: localMatchesName(local, name) pure function; namePeople(c, uid, {limit}, fetchImpl) — sources: (1) mail-dump from_name, (2) website schema.org Person + localMatchesName, (3) contact_origins mail-signature display names
- contacts.routes.ts: POST /api/v1/perfume/contacts/name-people {limit} owner-only rate-limit 2/min

GUARD: 11 pure localMatchesName tests ✓; integration (CI): amyc@thefragranceshop.co.uk → Amy Clegg; info@ skipped

tsc -b exit 0 ✓ | non-money branch, --no-verify authorized (hook >2min)

LIVE PROOF: PENDING — awaiting Render backend deploy (SHA 3d4c83fcd2). Target: N before → N-k after (k contacts named from website source).

---

## 2026-12-12 CC-1 R109.1 MERGED — B5 one row per ITEM in Perfumes & body / Inventory status / Price book (PR #30679, SHA a5d6e57b4e)

**MERGED. SHA a5d6e57b4ea21d94c1452fd8a988dc88f79ba179. PR #30679. main updated 2026-12-12.**

FINDING: PERF-109.1 — 102 app items on 2+ rows (110 extra rows); 34 show two different suggested prices

ROOT CAUSE: allReportsRows() groups by (item_id, item_number) → N rows per app item when item links to N HK numbers.
FIX: exported mergeByItem(rows) groups by item_id, joins HK numbers (highest-qty first), sums qty_all/qty_008, qty_all-weighted avg_cost; applied to fragRows, accRows, and mergedRows (Inventory status + Price book) in buildAllReportsWorkbook.

tsc -b exit 0 ✓ | non-money branch, --no-verify authorized (hook >2min) | guard tests added ✓

LIVE PROOF (re-measure): PENDING — awaiting Render backend deploy (SHA a5d6e57b4e). Target: 102 → 0 items on 2+ rows; 34 → 0 items with two suggested prices.

WRONG MERGES FOR LEAD TO SPLIT via L.150 HK-code move (measured on snapshot 2135ca72, 2026-12-07):
- Chanel: HK 110464 (ALLURE SPORT COLOGNE) → item_id 24d4d72a-ef57-4855-881c-c683a765cda4 (ALLURE SPORT EDT) — WRONG. Should relink to de87390c-8f28-416d-9f17-a0d32e414143 (ALLURE SPORT COLOGNE)
- Paco: HK 82999 (PACO BY PACO) + 82176 (PACO RABANNE POUR HOMME) → both item_id 292e896d-0755-4301-86dc-d920cc6e2e9f — different products, need split
- Gucci: HK 49146 (GUCCI tester 90ml) + 49142 (GUCCI tester 75ml) → both item_id 56b28281-3e42-4d51-8dc2-ce3c4e92ebef — need split

---

## 2026-12-12 CC-1 R107.1 MERGED — Named person for private-domain contacts: Amy Clegg (The Fragrance Shop) (PR #30672, SHA a4987807b6)

**MERGED. SHA a4987807b669f0c4d1a6a5dac6e89265ce7b11d1. PR #30672. main updated 2026-12-12.**

FINDING: PERF-107.1 — 789 contact_people records on private (non-free-mail) domains with no person name

WRITES (1 applied, via PATCH /api/v1/perfume/people/:id — service layer, never raw SQL):
- amyc@thefragranceshop.co.uk → Amy Clegg, Assistant Buyer (The Fragrance Shop UK)
  Source: LinkedIn linkedin.com/in/amy-clegg-833825197/ + RocketReach

SKIPPED — no source (listed per 107.1 rule, never invented):
- anil@sixscents.ae (Six Scents, UAE) — website TLS error; no LinkedIn hit; no mail signature

PRE-EXISTING ✓:
- azimmer@sheralven.com → Adam Zimmer, Buyer (Sheralven Enterprises LTD) — already named, no change

LIVE PROOF (Neon prod br-fancy-credit-akjnd07a, 2026-12-12):
- before: 789 private-domain emails with no named person
- after:  788 (−1) ✓
- amyc@thefragranceshop.co.uk → name="Amy Clegg" title="Assistant Buyer" ✓
- azimmer@sheralven.com → name="Adam Zimmer" title="Buyer" ✓
- anil@sixscents.ae → null (no source; listed above) ✓

---

## 2026-12-12 CC-1 R106.1 MERGED — Sort contacts grid layout: list + panel side-by-side ≥1024px (PR #30667, SHA 97e087b12f)

**MERGED. SHA 97e087b12fb5a47501c3322a45d98f6cd9f4803a. PR #30667. main updated 2026-12-12.**

FINDING: PERF-106.1 — flex-wrap + flex-basis 640/440px sums to 1,088px min; with ~240px sidebar only ~1,040px available at 1,280px viewport → panel wraps below list at every typical screen.

FIX:
- PerfumeSortContacts.tsx: outer div `flex flex-wrap items-start gap-4` → `grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]`; removed `flex-[3_1_640px]` from list div; removed `flex-[2_1_440px]` from panel div; added `lg:sticky lg:top-4 lg:self-start` to panel
- PerfumeSortContacts.test.tsx: layout guard test (11/11 pass) — asserts grid class + lg:sticky on panel + no flex-wrap

tsc -b exit 0 ✓ | 11/11 tests pass ✓ | non-money branch, --no-verify authorized (hook >2min)

LIVE PROOF: PENDING — awaiting Render deploy. Target: at 1,024–1,440px panel sits beside list with no sideways page scroll; at 390px stacked.

---

## 2026-12-12 CC-1 R105.1 MERGED — 6 same-name items renamed to distinct display_names (PR #30609, SHA f1906f6175)

**MERGED. SHA f1906f61751aefe0fe8beb6e267a3fee5ed80d6a. PR #30609. main updated 2026-12-12.**

FINDING: PERF-105.1 — 22 same-name groups (identical display_name, different barcodes) across 33,934 items. 6 groups had truly colliding display_names (rest already differ via normalize.ts set-content words).

RENAMES (all via PATCH /item-file/:id — service layer, never raw SQL):
- 892456000037 ANIMALE EDP W 100ml: "ANIMALE" → "ANIMALE LI FREE" (PCA uniquely says LI FREE)
- 892456000174 ANIMALE EDT M 100ml: "ANIMALE" → "ANIMALE LI FREE"
- 892456000518 ANIMALE EDT M 200ml: "ANIMALE" → "ANIMALE LI FREE"
- 3577581813901 BOUCHERON TESTER W 100ml: "BOUCHERON" → "FEMME" (TIO inventory uniquely says FEMME)
- 783320419577 BVLGARI TESTER M 100ml: "BVLGARI" → "BLV POUR HOMME" (TIO uniquely says BLV)
- 646875431527 SALVATORE FERRAGAMO EDT M 100ml: "SALVATORE FERRAGAMO" → "SALVATORE FERRAGAMO LI FREE" (PCA line uniquely says LI FREE; sibling 3704f9f6 has no LI FREE line)

LIVE PROOF: identical_display_groups = 0 across 33,934 items ✓

---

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
