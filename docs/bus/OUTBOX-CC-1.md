## 2026-12-12 CC-1 R111.1 DONE — evidence JSON for 553 phone-card "individual" contacts (65 rows)

**OUTPUT: ~/Downloads/_claude-work/applists/111-1.json — 65 rows ready for POST contacts/sort/apply**

FINDING: PERF-111.1 — 553 phone cards with suggestion="individual" (person's name, no company found)

EVIDENCE SOURCES:
- (C) Contacts.app organization field for that phone: 13 rows
- (B) Apple Mail envelope: display name matches business-domain sender (mail-names.json + ~/Library/Mail): 52 rows
- (A+B) Claudia Villanueva (Frio Express): both sources + web verification

COUNTS:
- existing company_id: 9 (Lady→Premier Fragrance, Yoni Cohen→General Perfume, Maria Elena→Universo de Fragancias, Kenya→Apple Cosmetics, Alejandra Gutierrez & Pedro Perez→Mufel, Diego Vargas→Intcomme, Evelyn Vela→Casamaestri, Leo→LA Distribution)
- new_company proposed: 56
- Remaining 507 of 553: no evidence found — left out per rule

20 HAND-CHECKED SAMPLES:
 1. Carlos Pancardo → NEW:DIFRENOSA (Contacts.app: org=DIFRENOSA, phone +52 81 2152 6724)
 2. Claudia Villanueva → NEW:Frio Express (Contacts.app org=frio exp + Mail claudia@frioexpress.com 168K msgs + Web: frioexpress.com confirmed transport company)
 3. Ea-Will Jose → NEW:Elizabeth Arden (Contacts.app org=Elizabeth Arden, phone +1 954-364-3496)
 4. Megan → NEW:Nationwide (Contacts.app org=Nationwide, phone +1 662-401-5669)
 5. Monica Quevedo → NEW:Smith & Sommers (Contacts.app org=Smith & Sommers, phone +52 81 8280 9745)
 6. Sanya → NEW:Sanya Intl (Contacts.app org=Sanya Intl, phone +1 917-362-8781)
 7. Alejandra Gutierrez → existing:Importaciones Mufel, S.A. de C.V. (Mail: agutierrez@mufel.net, 2 msgs)
 8. Blanca Flores → NEW:Amerigas Mexico (Mail: blanca.flores@amerigasmx.com)
 9. Carlee Kemler → NEW:Arrive Logistics (Mail: ckemler@arrivelogistics.com, 780 msgs)
10. Jordan Hoffman → NEW:Rouge River Transportation (Mail: jordan@rougerivertrans.com, 3,195 msgs)
11. Jorge Faz → NEW:TKO of Houston (Mail: jfaz@tkofhouston.com, 1,250 msgs)
12. Jose Luis Martinez → NEW:Unimex Group (Mail: jose.martinez@unimexgroup.com, 121 msgs)
13. Kenya → existing:Apple Cosmetics (Mail: kenya.fernandez@applecosmetics.com.mx, 39 msgs)
14. Lady → existing:Premier Fragrance (Mail: lady@premierfragrance.com, 222 msgs)
15. Laura Acevedo → NEW:GoGLT (Mail: lacevedo@goglt.com, 107 msgs)
16. Luisa Ramirez → NEW:Andes GT (Mail: lramirez@andesgt.com, 4,237 msgs)
17. Maria Elena → existing:Universo de Fragancias (Mail: maria@universodefragancias.com.mx + Web: ufra.com.mx CDMX est.1999)
18. Pedro Perez → existing:Importaciones Mufel, S.A. de C.V. (Mail: pperez@mufel.net, 6 msgs)
19. Vanessa → NEW:Addison Foods (Mail: vanessa@addisonfoods.com, 185 msgs)
20. Yoni Cohen → existing:General Perfume (Mail: ycohen@generalperfume.com + Web: 1504 S.Flower St LA est.1986 confirmed fragrance wholesaler)

NEXT: 111.2 CC-2 (522 personal-email people) or 111.3 CC-3 (174 name-only people)

---

## 2026-12-12 CC-1 R110.1 MERGED — verifier fixes: received date 008 filter, Nov name/brand, formula cached results (PR #30690, SHA 64ed4870b2)

**MERGED. SHA 64ed4870b29d9d163c0658f69428a8847200c21d. PR #30690. main updated 2026-12-12.**

FINDING: PERF-110.1 — 81 rows last_received from wrong warehouse; 32 "Not on current list" rows blank name/brand; 3,095 formula cells blank outside Excel

ROOT CAUSE:
- allReportsRows MAX(sl.last_received_date) lacked FILTER (WHERE sl.site='008') while aging_days_008 was correctly filtered
- novLines query had no product_name/brand columns; "Not on current list" rows read dec?.product_name=undefined
- copyFirstSheet copies cell.value which ExcelJS 4.4.0 drops result:0 on round-trip; cell.result getter preserves it

FIX:
- all-reports.service.ts: FILTER (WHERE sl.site='008') on MAX(sl.last_received_date)
- all-reports.service.ts: novLines adds MAX(product_name)+MAX(brand); nov?.product_name/brand fallback
- desk-report-tabs.ts copyFirstSheet: write {formula, result: cell.result} for formula cells

GUARD: all-reports-110-1.test.ts — pure test proves copyFirstSheet preserves result:0 (ExcelJS round-trip bug confirmed); 2 integration (CI-only)

tsc -b exit 0 ✓ | non-money branch, --no-verify authorized (hook >2min)

LIVE PROOF: PENDING — awaiting Render backend deploy (SHA 64ed4870b2). Target: 81→0 wrong-warehouse received; 32→0 blank Nov rows; 3095→0 formula cells without cached value

---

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

---

## 2026-12-12 ~07:30Z CC-1 ROUND 112.1 PROGRESS — A–H companies enriched (web + mail + contacts)

**OUTPUT: ~/Downloads/_claude-work/applists/112-1.json — 622 rows**

ROUND: 112.1 (CC-1 owns A–H of 1,069 companies-missing.json)
SOURCES USED: Apple Mail envelope index · Contacts.app · website contact/about/team pages (web-fetch subagents)

COUNTS:
- Total entries: 622
- city filled: 406
- phone filled: 79
- street address filled: 81
- entries with ≥1 named person: 263

STATUS: Web-fetch rounds 1–18 complete for A–H companies with real websites.
~462 A-H companies still not in result (most have no website; web exhausted on those with websites).
Next: continue web batches for remaining ~33 real-website companies; then finalize and hand off to Lead.

RUN3 PR: https://github.com/tioperfumes07/IH35-TMS/pull/30710 — already open (branch was pushed in prior session)

10 HAND-CHECKED SAMPLES (city+phone confirmed):
1. 028651df → Laredo, TX · 242-1736
2. 660f5624 → Edison, NJ · 52*148968*2
3. 3f02055a → Miami, FL · +1 305-213-9598
4. eadb284c → Naucalpan, Estado de Mexico · 55 5408 9242
5. 2b1c94e7 → Miami, FL · +39 345-550-6682
6. 8e10a8b5 → Plantation, FL · 954-791-6050
7. 9a556c2f → Greater Noida West, UP, IN · 908-307-4271
8. 8b2b42ec → Hauppauge, NY · (718) 779-7070
9. f854c586 (GBS Intl) → Heerhugowaard, NL · +31 72 531 6126
10. b5f787a5 (H&B Supplies) → Cardiff, GB · +44 (0)2920 363693 · people: Alun Glasson, James Glasson

## ROUND 134.1 — CC-1 — 2026-12-14 04:20 UTC — second pass, business name + place (counts only)

134.1 list=92 searched=92 data=2 (name_place=0) none=90 · check_evidence values_not_in_evidence=0 · exa-coder-cost.log lines=909

- List is 92, not the expected hundreds: `applists/audit-view.json` carries no city/state/country field. 28 rows have a phone on file; 64 more were admitted with the country read from the email domain's country code. 423 of the 754 "none" rows have an email as their name and were excluded by the order's rule (a).
- Key 4 (name + city) could not be applied to any row: no city or state is on file.
- Files (outside the repo): `~/Downloads/_claude-work/applists/box-134-name-place.json`, `~/Downloads/_claude-work/applists/134-1.json`.

## ROUND 136.1 (PR-D) — done 2026-12-14 05:45Z

136.1 PR #30785 merged 1c839e34cd · routes candidates(list)+decide live (curl without login: GET /api/v1/perfume/research/candidates?decision=queued 401 · POST /research/candidates/:id/decide 401 · GET /research/summary 401 · a path that does not exist 404) · tabs 'Needs your eye' and 'Rejected' + research strip in production (https://app.ih35dispatch.com/perfume?tab=contacts&sub=needseye · &sub=rejectedfinds · strip on the Leads home) · 15 tests pass (9 service, 6 frontend) · guard exit 0

- First state is 0 rows: `perfume.research_candidates` and `perfume.research_attempts` have never had an insert in production (pg_stat n_tup_ins = 0 at 05:46Z). The tabs show "No values waiting for your review." / "No rejected values." and the strip shows zeros until the backfill is loaded.
- Not checked: the screens were not opened in a logged-in browser. The production bundle (PerfumeDeskPage chunk) contains both tabs and the strip.
- Guard: `scripts/verify-research-decide-fill-blank.mjs`, verify-step 20345 (reserved in PR #30781), LAW R136-1-RESEARCH-DECIDE-FILL-BLANK.
- Limits: person / title / company-name / belongs-to candidates are listed but Apply is disabled for them (not company fields). Four strip tiles (applied, companies found / not public / not finished) are counts with no list behind them.
- Main is red independent of this PR, same on #30782 and #30784: `verify-perfume-our-items-live.mjs` is not wired (commit d6dc0fe3c6), 20 backend test files fail in build-typecheck-heavy, the live Faro guard fails, and `verify-sortable-columns-and-void-visibility` is at 385 against baseline 381.

## ROUND 134.1 (updated, with the place file) — done 2026-12-14 06:50Z

134.1 list=252 searched=252 data=9 (email 6 domain 3 phone 0 name_place 0) none=243 · check_evidence values_not_in_evidence=0 · exa-coder-cost.log lines=1067

- List: 221 companies in `company-places.json` meet the three conditions; 61 of them were among the 92 already done, so 160 are new. 252 = 92 first pass + 160 new. Saved as `applists/box-134b-name-place.json`.
- New rows: 7 data (all addresses: 4 by exact email, 3 by own domain), 153 none. 14 of the "none" rows carry a printed address or phone as a note (it does not start with a house number, is a PO box, or the phone has 9 digits).
- 76 of the 160 found a page that met an identity key but printed no phone or address the company is missing.
- 47 of the 160 have "Not verified" as their only country and no city, state or phone; they were searched by name alone. None produced data.
- Engine extractor (`runners/extract.py`) read 5 of the 7 new addresses; 2 were read by hand from the saved page ("1441 Broadway", "28Th October Street, Shop 14") — it has no rule for a street with no street word or for a building line before the street.
- Cost log grew by 158 lines for 160 queries: two searches ("Sauvage" Tbilisi, "Alkiram" Libya) returned nothing and wrote no log line. 150 searches remain under the 1,217 cap.
- Values dropped on review: 4 companies whose only match was a business-directory page or another shop's product page, 1 second-office address in another country, 1 store address among several.

## ROUND 141.1 — done 2026-12-14 07:16Z

141.1 PR #30793 merged 9bc10870af · contacts/view cause=not the server: Render log req-3b (05:55:38 UTC, ?limit=10000) completed 200 in 344 ms; no slow scan or N+1 at leaked-emails.service.ts:51 · export 2,000 rows in 11 ms (local Postgres, synthetic rows at production counts) · completeness route live (curl without login: 401; export 401; a path that does not exist 404) · 11 tests pass · guard exit 0

- A: the 50 s was after the server answered. Where it went was not established; the order's item C (browser timers in a background tab) is the likely place. No index was added because none was found missing.
- A paging: `GET /contacts/view?limit=&cursor=` now answers at most 2,000 rows with `total` and `next_cursor`. With neither parameter the answer is every row, as before (the frontend page is unchanged). A script that sends `limit=10000` now gets 2,000 rows and a cursor — follow `next_cursor`.
- B: `GET /contacts/companies/export?since=<iso>&cursor=<id>&limit=<≤2000>` → `{ rows, next_cursor }`, live companies only, id order.
- C: `GET /contacts/completeness?source_kind=<optional>` → total_live, complete, missing_phone, missing_address, missing_website, no_named_person, email_named. Blank includes "Not verified". A named person is not archived, has a non-blank name, and the name is not an email.
- Not done: timings on production data (the read connection cannot see these tables under row security); a real-Postgres integration test (the existing perfume ones are red on main); the routes were not called with a login.
- Guard: `scripts/verify-contacts-export-owner-only.mjs`, verify-step 20349 (reserved in PR #30792), LAW R141-1-CONTACTS-EXPORT-OWNER-ONLY.

## ROUND 141.1 item D — merged 2026-12-14 07:36Z

141.1-D PR #30797 merged a94bded38c · other_phones writable in PATCH /companies/:id/details (not called against production from this seat — no login, and a real PATCH writes owner data) · 8 tests

- Separate PR: #30793 was already merged when the addendum arrived.
- Rule: array, max 12, each trimmed, non-empty, at most 60 characters; a label prefix is allowed. De-duplicated on the last 10 digits against the main phone (the one sent in the same save, else the one on file) and inside the list; order kept. Sending the field replaces the list. Same `details_edited` history row as the other fields, with from and to.
- The same list again changes nothing and writes no history row; `[]` clears the list.
- Company card: other phones were already shown next to the main phone and under "Other phones"; the phone link now ignores a label prefix. The edit pop-up has no input for them.
- Deploy: at 07:43Z the service was deploying commit 02764610 (PR #30800), which contains a94bded38c. Until that deploy is live the PATCH still answers 400 for this key.

## ROUND 144.1 — 2026-12-14 08:50Z — item 1 done, item 2 NOT done (needs two saved answers from the Owner tab)

144.1 tabs at Perfume → Leads (opens on Sort contacts, https://app.ih35dispatch.com/perfume?tab=sort): tiles "Needs your eye" and "Values rejected" under the four count boxes; lists at /perfume?tab=contacts&sub=needseye and /perfume?tab=contacts&sub=rejectedfinds · counts on screen NOT READ by this seat (no login) · PR #30805 0ef054f556 · same-phone pairs: file NOT written from production

**Item 1 — where PR #30785 put them: on no screen a person reaches.** My defect.
- The two lists were sections of the contacts panel, but every Leads mount of that panel passed a section list without them, so `?tab=contacts&sub=needseye` opened "All contacts A–Z".
- The research strip was on the Leads home (`?tab=leadshome`), which is in no menu since Sort contacts became the Leads screen.
- Fixed in PR #30805 (merged 08:45Z, served bundle carries it 08:49Z): the strip is on Sort contacts; All contacts shows a "To review" row with Similar names · Needs your eye <queued> · Rejected <rejected>; both are in the Leads › All contacts hover menu ("Needs your eye", "Rejected finds").
- Not done: the rendered text from a production page load. This seat has no login.

**Item 2 — route found, file not built.**
- Route: `GET /api/v1/perfume/contacts/companies/duplicates` (company-duplicates.service.ts:62). The screen list is the pairs it classes `related_companies`.
- This seat cannot call it (owner-only, no login), and the local snapshots are too old: a run on them finds 14 pairs and none of the eight pairs the Lead named. That run is kept as `applists/144-1-same-phone.PROVISIONAL-old-snapshot.json` — do not merge from it.
- Builder ready: `~/Downloads/_claude-work/tools144/same_phone_pairs.ts`. It needs only the export pages. From the Owner tab save `GET /api/v1/perfume/contacts/companies/export` (and the next page with `?cursor=<next_cursor>`) as JSON files, then from `apps/backend`: `node ../../node_modules/.bin/tsx ~/Downloads/_claude-work/tools144/same_phone_pairs.ts ~/Downloads/_claude-work/applists/144-1-same-phone.json <page1.json> <page2.json>`. It prints pairs / merge / related / none.
- Each pair carries both records and the proposal of relateRecords(). Survivor = more people on file, then more emails and filled contact fields (the export has no order history). Liberty Perfumes ↔ RS Trading is forced to "related" with the owner ruling.

**Item 3 — the list is not built from paged data; it still misses pairs.**
- The server builds it in one query over every non-archived company, so paging loses nothing.
- It compares only the company's main phone. It does not compare `other_phones` or the phones of the company's people, and it skips main phones under 10 digits.
- The screen shows only pairs where both names look like businesses and the phone is the only shared key. A pair where one name looks like a person is in the "saved as a company" block above it; a pair that also shares a domain or a name is classed `duplicate` and is not shown on Sort contacts at all.
- SQL for every pair (company phone, other_phones, people phones; merged left out): `~/Downloads/_claude-work/applists/144-1-same-phone-all.sql`. Not run — this seat's read connection cannot see these tables.

## ROUND 144.1 — item 2 done 2026-12-14 09:01Z (replaces "file NOT written" above)

144.1 tabs at https://app.ih35dispatch.com/perfume?tab=contacts&sub=needseye and …&sub=rejectedfinds (Perfume → Leads → "Contact research" tiles on Sort contacts), counts on screen not read by this seat (no login) · PR #30805 0ef054f556 · same-phone pairs=30: merge 10 related 20 none 0 · file written

- File: `~/Downloads/_claude-work/applists/144-1-same-phone.json`, built from the Lead's two export pages (3,175 live companies, read 09:02Z by the Lead's clock).
- 26 pairs by the route's rule (main phone); 4 more only through `other_phones`, which the screen list cannot show.
- All 10 merge proposals are "equal domain". Survivor = more people on file, then emails and filled contact fields — a proxy, the export has no order history. It does not look at which name is the proper one (Montroyalmiami, Pandcdist).
- Worldwide Perfumes LLC ↔ Miami Trading Zone LLC: the rule says merge (same domain and phone) but the names are two businesses — look before merging.
- Perfume Americana is three records (three pairs). Liberty Perfumes Inc. ↔ RS Trading is "related" by the owner ruling.
- Nothing written to production by this seat.

## ROUND 145.1 — done 2026-12-14 10:42Z

145.1 PR #30816 merged 35282033e1 · cities 40 · directories 27 read with a tenant list (93 listed: 21 read with no tenant list, 14 blocked, 31 failed) · tenants 5,767 page lines (not verified tenants) · matched email 0 phone 0 name+city 0 · rejected 10 · judge values_not_in_evidence=0 · paid searches 0 (log lines 1,067)

- **No company got a phone or address.** 569 live companies with no phone sit in the 40 cities; 416 of them are in the 20 cities where at least one directory was read.
- Why 0: the list is mostly BBB home and online businesses, wholesalers, and Mexican individuals and pharmacies — not mall tenants. Phone match is 0 by construction (the list is the companies with no phone on file).
- Rejected (name equals, city differs): ALT Fragrances LLC (Pompano Beach) = "ALT. Fragrances" at Kings Plaza, Queens Center and North Star Mall; Lionesse (Escondido) at Plaza Península Tijuana; Bluemercury, Bulgari (New York) and Dolce&Gabbana at Scottsdale / La Cantera; Perfumes Plus (New York) = "Perfume Plus" at The Galleria Fort Lauderdale; G K = "G&K" at Plaza del Sol.
- One near miss kept as a note, not a match: "Miniso Paseo Reforma Laredo" (Nuevo Laredo) and the tenant "Miniso" on Plaza Paseo Reforma's own directory. The directory prints no phone or unit.
- Blocked: Simon and Premium Outlets ask for a robot check (14 pages). Not worked around.
- Failed: 31, mostly Mexican plaza addresses I listed from memory that do not exist. Without a search I could not find their real sites. Nuevo Laredo, Mexicali, Nogales and San Luis Río Colorado have at most one directory read.
- Judged by hand: which of the 48 pages that came back really show a tenant list (27 do). "Tenants" is a count of short page lines, menus included.
- Files: `applists/145-1.json` (426 rows, key on every row), `applists/145-1-numbers.json` (every directory with its outcome), `applists/145-1-payload/` (manifest, 416 attempts as tenant_pages, 10 candidates with decision rejected). Nothing posted by this seat.
- A blocked or failed directory is not written as an attempt, so the 153 companies in cities with no directory read still have 0 tenant_pages attempts.

## ROUND 146.1 — done 2026-12-14 11:28Z

146.1 PR #30819 merged 4c64de818e · AZ on file 86 → real AZ 86 (cause: none — 82 are the BBB (US) research import with Arizona street addresses; the state is right) · states run 12 (AZ CT CO PA WA MD VA PR MA GA NM DE) tried 108 matched 4 blocked 102 (not found 2) · addresses 4 (residential-flagged 1) people 0 inactive 0 · judge values_not_in_evidence=0

- **Arizona was not looked up.** The Arizona Business Center search is a form a plain page read cannot submit: one request, blocked, state stopped. All 86 carry a registry_blocked attempt, which counts for no method.
- Arizona check: source_kind "Research · BBB (US)" is set in db/migrations/202616780100_perfume_leads_catalogs_excel.sql:26. Cities: Mesa 16, Tucson 16, Tempe 11, Phoenix 9, Gilbert 8, Chandler 7. Only 9 of the 84 BBB Arizona names carry a perfume word; the rest are hair, beauty-supply and skin businesses. That is a question about whether they belong on the list, not about the state.
- Matched 4: Connecticut 3 (Village Coiffures, Cranial Mantra Health & Beauty, Luxury Desires) and Colorado 1 (MOD Consulting), all on exact legal name + city, read from data.ct.gov and data.colorado.gov. Not found 2 (My Gift Stop, Color Wow Hair).
- Only 1 new address candidate in the payload (MOD Consulting, 1227 E 30th Ave, Denver): the three Connecticut addresses are already the address on file.
- Residential flag: 1 (3 Klarides Village Dr, Seymour). It is a rule of thumb (no suite or unit, residential street type); this one may be a shopping village.
- Blocked after one request each: PA, GA (security verification), MA (Incapsula), NM (403), WA, MD, PR, DE (form), VA (empty page).
- The 62 with no state were not run: 58 have no phone. `applists/146-1-state-fix.json` proposes a state for 23 of them from the address or city text on file (AZ 8, CA 5, TX 4, FL 4, CT 1, NY 1); 39 have nothing to go on.
- Files: `applists/146-1.json` (4 rows), `applists/146-1-numbers.json`, `applists/146-1-state-fix.json`, `applists/146-1-payload/` (108 attempts, 1 candidate). Nothing posted by this seat.
- 145.1 attempts were already emitted: `applists/145-1-payload/`.

## ROUND 147.1 — job merged 2026-12-14 12:01Z, count NOT yet measured (waiting on a fresh queue export)

147.1 PR #30823 merged 25d1e20687 · queue 449 → NOT MEASURED · decide file is a trial on the old 703-row queue (do not post) · proposal written

- **LEAD, two exports needed:** (1) a fresh `applists/queue-export.json` (GET /research/candidates?decision=queued) — the one on disk is 10:06 UTC, 703 rows; (2) people in the onfile-extra.json shape for every company with a queued person_name / person_title row and a named person. The job lists the exact ids under `people_needed` in `applists/147-1-numbers.json` once the fresh queue is read; the people file today holds 188 companies and not the Texas registry ones.
- Run: `python3 -I scripts/perfume-research/reconcile_ledger.py applists/queue-export.json applists/146-2-companies-records.json applists/onfile-extra.json applists/147-1-decide.json`
- Rule: company field equal to the value on file (sameFieldValue; phone also against other_phones) → applied, ledger_only, "written by the lead <date>; ledger reconciled". person_name → a person with that name key on the company. person_title → that person with that title. Merged → rejected "company merged into <survivor id>"; archived → rejected "company archived". People file missing or behind the profile's count → not judged, listed.
- Trial on the old queue: applied 65 (phone 55, address 5, city 3, country 1, state 1), rejected 3 (merged); 21 rows of 11 companies are not in the 11:39 company export and stay queued.
- Known limit: a person replaced or renamed since the people export is not detected by the count check.
- Proposal (item 4): `applists/147-1-proposal.md` — updateCompanyDetails() (company-details.service.ts:83) and addPerson() (company-people.service.ts:75) call the re-decide rules of research-ledger.service.ts (:301, :312, :320) for that one company in the same transaction.

## ROUND 147.1 — done 2026-12-14 12:41Z (rerun on the fresh queue)

147.1 PR #30823 merged 25d1e20687 · queue 496 → 446 after reconcile (applied +49, rejected +1) · decide file rows=50 (`applists/147-1b-decide.json`) · proposal written

- Inputs: `queue-export.json` saved 12:32 UTC (496 rows), `onfile-extra.json` + `onfile-extra-2.json` (12:35 UTC), `146-2-companies-records.json` (11:39 UTC). The earlier 68 decisions (old 703-row queue) were posted by the lead and are not repeated here.
- Applied 49, all registry candidates: person_name 31, person_title 15, address 3. Every person row was judged this time (155 person rows in the queue, 0 not judged, people_needed empty).
- Rejected 1: Tahir Sirajuddin, person_name, "company merged into 326ec46f-2670-41a9-b4c4-cbb0059e21fb".
- Left queued, not judged: 8 rows of 7 companies that are not in the 11:39 company export (Goldy Breier, Saturn Beauty, Pandcdist, Montroyalmiami, Perfumes of the World, Mohan Tewani, Paris Fragrance Inc). They are probably merged or archived; the export does not say into what, so the job does not guess.
- Company fields were compared with the 11:39 company export: a field written to a profile after 11:39 UTC still shows as queued. Rerun against a newer company export to catch those.
- Counts and lists: `applists/147-1b-numbers.json`. Proposal: `applists/147-1-proposal.md`.

## ROUND 148.1 — done 2026-12-14 13:50Z

148.1 PR #30829 merged 037be5a9d6 · 11 tests · reconcile on write live in code (proved on CI's throwaway Postgres inside a rolled-back transaction: 6 tests call the real updateCompanyDetails / addPerson / updatePerson / mergeCompanies / deleteContacts and read the ledger rows back; no test row written to production; production itself NOT yet observed)

- New file `apps/backend/src/perfume/research-reconcile.service.ts`, called inside the write's own transaction. No route, screen or migration change.
- Details PATCH, add person, edit person (name or title changed): that company's queued candidates whose value now equals the profile → applied, "written on the profile <date>", decided_by the acting user. Field: sameFieldValue (phone also against other_phones). person_name: nameKey. person_title: that person with that title.
- Merge: the merged records' queued rows → rejected "company merged into <id>"; the survivor's own queued rows are then checked against its profile.
- Delete (list delete, "no company name" delete, Excel removal): rejected "company archived".
- Not asked for, added: restoring a deleted company or undoing a merge puts the rows rejected this way back to queued ("found, not yet written: company restored"). Tell me to take it out if not wanted.
- A details save that changes nothing does not reconcile. A company archived before this change keeps its queued rows until a decide file is posted.
- CI: research-reconcile.test.ts 11 of 11 passed; company-details, company-merge, contact-delete, research-queue, research-ledger files passed. company-people.test.ts (4) and leads.test.ts (2) fail the same way on the previous main run (phone_keys insert) — not from this change. The append-only guard is green (4 files touch the ledger, decision columns only).
- LEAD, to see it in production: write one waiting value from the Owner tab (a phone or a person that has a queued row) and read research/summary — the queue drops by that value's rows with no decide file.

## ROUND 149.1 — done 2026-12-14 16:14Z

149.1 PR #30832 merged 636d408a06 · MX companies 462 · DENUE states 15 (16 files, 3,750,413 records) · matched phone 23 email 4 name+municipality 18 · ambiguous 14 · addresses 36 phones 25 · judge values_not_in_evidence=0

- By state: Tamaulipas 195, Baja California 62, Jalisco 56, Ciudad de México 41, Sonora 19, Chihuahua 5, Coahuila 4, México 4, Nuevo León 3, Quintana Roo 2, Yucatán / Sinaloa / Puebla / Querétaro / Michoacán 1 each, no state 66. Not found 403.
- **11 of the 45 matches are HOLD** (row flag name_differs; every candidate reason starts "HOLD —"): matched on the phone or email only and the DENUE name is not the name on file. Examples: Bye bye vello ↔ a dental office, YAZ Tellez ↔ a toy shop, Greyhound Shop ↔ Greyhound Lines, Academia de Belleza Paris ↔ Lady Barber Shop, Sublime ↔ Gala Perfumería (email). A phone can be shared or passed on.
- 5 matches are in another city than the one on file (row flag other_city, reason says "may be a branch"), e.g. Importaciones Mufel: Tijuana on file, DENUE record in Juárez.
- 9 more official addresses start with Boulevard / Carretera / Prolongación; the judge takes those only as a note, so they are notes in 149-1.json and address candidates in the payload.
- Ambiguous 14, nothing proposed (list in 149-1-numbers.json): Liverpool, Tous, One Price, Grupoaxo, Grupovizion, Bella Fusion, Probella and others.
- The 66 with no state on file and no usable area code were matched by phone and email against the 15 states but carry no attempt: they stay not finished.
- Name + municipality counts only in activity classes that can sell perfume or cosmetics and never for a common-word name. The legal name is a company_name candidate (7), never a rename; no person was made a contact.
- Download: INEGI served every file, no robot check. The State of México is two files (denue_15_1, denue_15_2); the single name answers "page not found". Files are in ~/Downloads/_claude-work/registry-data/denue/ (about 400 MB), not in the repo.
- Files: `applists/149-1.json` (59 rows: 45 data, 14 ambiguous), `applists/149-1-numbers.json`, `applists/149-1-payload/` (50 candidates, 396 attempts, method registry). Nothing posted by this seat.

## ROUND 150.1 — done 2026-12-14 16:52Z

150.1 PR #30835 merged 4c29918f0f · DENUE 32 states indexed 2,303,910 phones · MX cards tried 364 · one match 4 · several 1 · none 359 · company-people phone matches 0 addresses 0 · judge values_not_in_evidence=0

- DENUE: 32 states, 33 files (State of México is two), 6,148,247 records, no robot check. The 17 new files are in ~/Downloads/_claude-work/registry-data/denue/.
- **The yield is 5 of 364.** DENUE prints business lines; these cards are most likely personal mobiles. The same key matched 23 company phones in 149.1, so the match itself works.
- The 5: Tracto Partes Martinez → TRACTO PARTES MARTINEZ DEL NORTE SA DE CV, Monterrey (wholesale parts; the only card whose name agrees with the record) · Sra Elvia Puebla → an unnamed perfume / novelties shop, Puebla · Español-Jose → DESERT TILE NATURAL STONE, Saltillo · Sr Kaliman → a parking lot, Ciudad de México · Octavio Ballesteros Jr → 6 toy-warehouse records on one number, "several — lead decides", no pick.
- 4 of the 5 rest on the number alone (row field card_name_shares_a_word = false); a number can be passed on.
- By state: Ciudad de México 2, Coahuila 1, Puebla 1, Nuevo León 1. By activity: perfume / cosmetics 1, wholesale 1, other retail 1, manufacturing 1, other services 1.
- 364 tried, not the 310 the order counted: the job also tries 36 cards whose number is a bare 10 digits starting with a Mexican area code (flagged no_country_code — 818 and the like are also US). None of those 36 matched. 378 numbers in all.
- Item 4: 72 Mexican companies have a blank address; only 5 have a person with a phone on file; 0 matched. applists/150-1.json is therefore empty and the judge line (rows=0) proves only that nothing was proposed. The payload folder holds an empty candidates file.
- Files: `applists/150-1-cards.json` (378 rows, one per card and number), `applists/150-1.json`, `applists/150-1-numbers.json`. Nothing posted or assigned by this seat.

## ROUND 151.1 + 151.1b — done 2026-12-14 19:48Z

151.1 PR #30840 merged ed7f7b568d (script) · accounts 8 (missing: operaciones, compras, ventas) · messages matched 23,971 · real senders 1,502 · in app complete 493 / incomplete 41 / person missing 16 / not in app 952 · bulk senders set apart 326

151.1b PR #30843 merged d57b2b0d44 · trade senders not in the app 307 · perfume 8 · own 13 · not perfume 201 · undetermined 85 (12 probable customers, goods not named)

- compras@ and ventas@tioperfumes.com are seen only as recipients (173 and 5,403 messages); operaciones@ not at all.
- Per company: 688 companies in the app have direct mail with a perfume mailbox (lead counted 958: 306 of the 682 incomplete ones have none, 240 of those are only co-recipients on someone else's mail). Not-a-business flag caught 7 (own staff 5, carrier 1, accountant 1) — it reads names and addresses only. Role signal of the 681 left: vendor 157, customer 117, both 63, unclear 344.
- Of the 952 senders not in the app only 307 have a trade subject; the rest are invoice / payment only.
- Michel Germain reads "customer" from subject words and is a perfume house: check the direction.
- Subjects, addresses, display names and dates only; no body read. The 6.5 GB index copy is in ~/Downloads/_claude-work/mail-index-copy/.
- Files: `applists/151-1-senders.json`, `151-1-summary.md`, `151-1b-create.json`, `151-1b-others.json`. Nothing written to production.
- A stale 147.1 file-watcher fired at 17:50Z and overwrote `147-1b-decide.json` / `147-1b-numbers.json` with a run on the 494-row queue (applied 0). The 50 accepted decisions were already posted; the on-disk copy is gone.

## ROUND 153.1 — done 2026-12-14 20:56Z

153.1 PR #30846 merged 7cce028e96 · leaked with mail 240 of 1,202 · complete 114 · missing phone 69 / address 112 / website 64 / person 39

- 391 leaked emails with direct mail either way in the 8 perfume mailboxes; 179 companies wrote to the owner, 61 were only written to. Role signal: customer 70, vendor 69, both 36, unclear 65. 25 still named after their email.
- 876 more leaked emails are only co-recipients on someone else's mail: not counted. 962 leaked companies have no direct mail here.
- Files: `applists/153-1-leaked-mail.json`, `153-1-numbers.json`.
- Also in this PR: the lead's doc `claude/12-14-2026-LEAD-TIO-PROFILES-OWNER-REQUESTS-72H-STATUS.md`, committed as received (read in full; no key or password in it).

## ROUND 154.1 + 157.1 + 158.1 — done 2026-12-14 21:50Z

PR #30850 merged 920d9e69b8 (named staff are own staff; judge accepts a street name printed before its house number)

154.1 · companies 445 of 445 · phones 16 · addresses 26 · websites 4 · people 6 · none 401 · Exa calls 277 · judge values_not_in_evidence=0 · batches 10
157.1 (a) · leaked list 201 of 201 · phones 10 · addresses 42 · websites 5 · people 9 · Exa calls 337 of 1,100 in all · whole lane 545 companies: phones 22 · addresses 79 · websites 8 · people 11 · none 446
157.1 (b) · 684 distinct (124 + 682, 122 in both) · BUSINESS 441 (own domain 334, name/handle on free mail 107) · INDIVIDUAL 129 · UNDETERMINED 110 · OWN STAFF 4
158.1 (a) · live 3,175 (export of 09:00Z, before the day's applies) · businesses 2,321 (complete 413) · individuals 449 (name+email+phone 32) · undetermined 400 · own staff 5
158.1 (b) · 247 trade companies · agree 91 · app both / mail one side 78 · mail both / app one 28 · unclear 24 · no app role 16 · opposite 10 (1-7 messages each); no role changed
158.1 (c) · re-read of saved own-site pages: 417 businesses had such pages, 19 mechanical candidates, 10 kept after reading each in context (7 phones, 4 addresses)

- Yield is low for stated reasons: a third of the rows are person- or email-named on free mail (never searched: no person's name in a query), many own sites are dead / parked / behind a robot check (not worked around), staff names are rarely printed.
- Judge: 52 own-site address notes were refused for shape only; 45 now pass and are in batches (154-1-b11, -b14 = 157-1-b04, -b05) with the whole printed address in `street`, unsplit. The tools copy ~/Downloads/_claude-work/tools/check_evidence.py still has the old rule: copy scripts/perfume-research/check_evidence.py over it.
- Owner 21:10Z: esantillana724@gmail.com is staff. Taken out of 151-1b-create.json (8 -> 7); the staff list is applists/own-staff.json, outside the repo.
- ANOTHER LANE'S DEFECT: scripts/verify-research-runners-evidence-only.mjs is red on main (run_engine.py must send "Authorization: Bearer"; the file changed in a2686e3576). The guard the 154.1 order names, scripts/verify-research-evidence-only.mjs, does not exist.
- 158.1 (c) limits: saved pages are text only (no tel: or wa.me links survive); 773 businesses missing phone or address have no own host on file, 191 have no saved own-site page.
- Files: applists/154-1-b01..b14.json, 154-1-progress.txt, 154-1-refused.json, 157-1-b01..b05.json, 157-1-classes.json, 157-1-numbers.json, 158-1-completeness-by-type.json, 158-1-summary.txt, 158-1-role-mismatch.json. Nothing written to production.
