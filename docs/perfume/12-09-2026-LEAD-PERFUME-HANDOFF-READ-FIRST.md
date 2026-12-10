# 12-09-2026 — LEAD perfume handoff — READ FIRST (paste this whole file to the new agent)

Written 12-09-2026 19:55 CT (12-10 01:55 UTC). This covers everything the owner (Jorge) asked for in the last ~4 hours, what is done (with proof), what is left, the rules, the files, and how to continue.

---

## 0. Who / what
- Owner: Jorge (Laredo, TX, Central time). Business here = **TIO Perfumes** (ScentsX LLC). App: `https://app.ih35dispatch.com/perfume`, API `https://api.ih35dispatch.com/api/v1/perfume/...` (cookie auth — use the logged-in **built-in browser tab**; the owner signs in himself, never type passwords).
- Repo: `tioperfumes07/IH35-TMS` (main). Coders: CC-1 (~/IH35-TMS-clean), CC-2 (~/IH35-TMS-claude), CC-3 (~/IH35-TMS-cc3) — **never work in their directories**. Coder instructions go through `docs/bus/` files (merged PRs) + a copy in `~/Downloads/MM-DD-YYYY-<Coder>-<Name>.md`.
- Neon MCP is read-only and RLS hides perfume rows → **use the app API**, not SQL. Do not try to bypass RLS.

## 1. Standing owner rules (verbatim intent — all still in force)
1. **Perfection, no guessing, no drifting, no pausing until 100% done.** Fix the root cause; no patches. Never report done without live proof (re-export / live read).
2. **DO NOT DELETE ANY DATA.** Archive/move only. Do not delete anything from CJP. Mac deletions need permission.
3. **Never type passwords/passkeys.**
4. Keep HK company names off client-facing material; client-facing forms carry no company name (merger not disclosed).
5. Deliverable files → **both ~/Desktop and ~/Downloads**. Coder boxes → Downloads only.
6. Journal: `~/Desktop/IH35-CLAUDE-JOURNAL.md` (copy to Downloads) — update every time a fix/build/instruction happens. Laredo Central time stamps.
7. Reply shape: **what I did · proof · next.** Files in English. Update files in place (one current file per purpose).
8. Never hand the owner commands to run. Coder boxes go straight to coders through bus files, not pasted to the owner.
9. Fast-merge law for LEAD docs PRs (merge when green/mergeable).
10. No test/sample data in production.
11. **Source reliability (owner 12-09 17:13 CT):** HAZ is the LEAST reliable. **Perfume Center of America (PCA, Kanak)** and **Miami Trading Zone (MTZ)** are the MOST reliable. For **Armaf**, **Perfumes Plus (PPW)** is the most reliable. Owner 19:44 CT: "we guide with PCA list, Miami Trading Zone lists etc. and our HK list from December."
12. **Standard-size rule (owner 12-09 19:22 CT):** when a vendor line has no size, use the **standard large size** — usually 100 ml, 105, 90 ml; **3.4 oz = 100 ml**. Sets → the set with the standard large bottle.
13. **Do not invent product variants (owner 19:44 CT):** if the line does not say "18", it is NOT Perry Ellis 18. A word in the item name that is not on the vendor line (18, Glossy, Wave 2, Précieux 1…) is a wrong link unless it is just the full spelling of an abbreviation. Owner answers: "PE NEW" = Perry Ellis Man (new); "HB BOSS NEW D." = Hugo Boss Woman (new); "ARI" = Ariana Grande Ari.
14. Owner gave explicit OK (17:50 CT): import Esperanza LISTA N19; apply line fixes through the review tool (`rows/:id/confirm`, `rows/bulk`, `create_new`) and item corrections (`PATCH item-file/:id`).
15. Owner (19:49 CT) wants the work continued without stopping; this file is the hand-over because the old chat hit its memory limit.

## 2. What the owner asked for (last ~4 hours)
- 16:55 — 100% confirmation that UPCs across the app and files are correct; every item linked for Vikram/La Esperanza, Sonia, Omni, Broadway and all ~40 vendors.
- 17:13 — Everything in the repo. Fix the "probable" links, lines linked to one of two items (twins), and lines not linked to any item. PCA/MTZ most reliable, HAZ least, PPW for Armaf. Fully verify La Esperanza, Omni, Sonia, Broadway. Find every flaw in the engines/app/lists, root causes, a final permanent solution, and an app that works without errors.
- 17:36 — Fix every detail, every line; find the real root cause; no pausing.
- 17:50 — "Do what is necessary, fix it, get around it… you have my OK."
- 19:22 — Standard-size rule (above). Do not stop.
- 19:44 — PE NEW / HB BOSS NEW answers; check the same mistake did not happen elsewhere; continue in this chat; guide with PCA, MTZ, HK December list.
- 19:49 — This handoff.

## 3. DONE — with proof
### 3a. Earlier today (before 17:00)
- `12-09-2026-HK-ON-HAND-12-07-LAREDO-008-BEAUTY.xlsx` — 1,607 items, 210,859 pcs (Desktop + Downloads).
- `12-09-2026-TESTERS-PRICING-LAREDO-008.xlsx` — 643 testers; rule sold → vendor → regular×70%, 10% under Esperanza/Sonia/Broadway; Onyx 106527 = 75% ($29.50).
- PR #30411 merged (L.73 round). CC-1 merged L.73.1 HK D365 on-hand import engine (PR #30417/#30418).

### 3b. UPC & link audit of every vendor line (live pull 12-09 22:59 UTC)
- 56 current lists, **55,329 vendor lines**, 34,056 items. Verdicts: 1 UPC verified 42,436 · 2 UPC verified but item attribute wrong 1,013 · 3 verified by description 5,517 · 3b probable (line too short) 4,277 · **4 wrong/check 1,561** · 5 twin items 168 · 6 not linked 357.
- 429 items with invalid GS1 check digits; **79 items hold UPCs of different products** ("UPC poisoning"); 558 possible twin groups (1,291 items).
- Broadway: 45/45 verified correct (10 on twin items). **Omni: no list anywhere — owner must send it.**
- Workbook: `12-09-2026-UPC-AND-LINK-VERIFICATION-ALL-VENDORS.xlsx` (Desktop + Downloads) — tabs: Summary, Esperanza-Sonia-Broadway, Wrong or check (all vendors), Items with mixed products, Items with invalid UPC, Add vendor UPC to item, Item attributes to fix, Not linked, All vendor lines, Resolver, Broadway 45, Sonia 170, Esperanza LISTA N19 (parsed), Possible twin items, Flaw census.

### 3c. Root causes found in code (on main) — RC1–RC11
RC1 `desk.service.ts rememberVendorLinks` learns UPCs from name/alias links, first learner wins → UPC poisoning; RC2 same function learns vendor wording from engine links and replays it before key match (wrong links reinforce); RC3 `parseConc` collapses Le Parfum/Parfum, Elixir/Intense not types; RC4 gender-word removal cuts names (GOD IS A, LA); RC5 3.6 oz → 110 (should be 105); RC6 Sonia D./H./PZ unread; RC7 PDF two-column glue; RC8 brand prefix aliases (TOMMY→Hilfiger); RC9 export shows stored label, no id; RC10 no GS1 validation; RC11 twin items created.

### 3d. Esperanza LISTA N19 — imported and fixed line by line
- Imported list `ea04b215-1f4c-4e08-8369-9cdb5b13eab9` (replaces N5): 2,106 rows, $79,440.57, totals_match true.
- Result: 1,108 engine-correct untouched; 429 kept after review; 396 relinked; 124 new items; 49 resolved later with the standard-size rule / owner answers.
- **Final export 19:45 CT: 2,106 / 2,106 linked**, 0 review, 0 unmatched; only intended lines changed at every step.
### 3e. Sonia (list `12e08824-10de-44e3-8948-3f849e330251`, 565 lines)
- 203 untouched; 161 kept; 98 relinked; 45 new items; 58 resolved with the standard-size rule / owner answers.
- **Final export 19:45 CT: 565 / 565 linked.**
### 3f. New-item clean-up
- 76 + 44 new-item names/brands/genders/sizes corrected; 13 new items turned out to duplicate existing items → those lines moved to the existing item (Le Male Intense 125, LVEB Intensément, Uomo BIR Purple, Toy Story, Polo Sport Fresh, AdG Profondo 125, SWY Intensely, Lolita Le Parfum, NR Her, Can Can Burlesque, Most Wanted Intense, Disney Toy Story…). Nothing deleted (the orphan duplicates remain in the item file with no lines).
- Same-mistake audit (item word not on line): 323 checked; fixed Pink Sugar shower gel (was Glossy), CDN Précieux IV (was Précieux 1), Hollister Wave D. (was Wave 2); renamed One Million Royal 80 W → Lady Million Royal; PE NEW → Perry Ellis Man (UPC 844061000766); HB BOSS NEW D. → Hugo Boss Woman 2024 75 ml (UPC 3616306721760).
- Workbook: **`12-09-2026-ESPERANZA-N19-SONIA-LINE-FIXES.xlsx`** (Desktop + Downloads): Summary, Standard-size rule, Esperanza N19 (every line before → action → now), Sonia.

### 3g. Repo (all merged on main)
- PR #30414 — `docs/bus/12-09-2026-LEAD-ROUND-L.74-UPC-AND-LINK-INTEGRITY.md`
- PR #30415 — `docs/perfume/12-09-2026-UPC-LINK-AUDIT-AND-FLAW-CENSUS.md`, `docs/perfume/data/2026-12-09/` (3 workbooks, vendor-line-verdicts.csv.gz, esperanza-lista-n19-parsed.json), `tools/perfume-audit/` (hk/, offer/, upc/, README.md), `docs/bus/12-09-2026-LEAD-ROUND-L.75-PERMANENT-PERFUME-ENGINE.md`, `docs/perfume/IH35-CLAUDE-JOURNAL-perfume-copy.md`
- PR #30416 — RC1–RC11 table + `docs/bus/12-09-2026-LEAD-ROUND-L.74-L.75-ROOT-CAUSES-Updated.md`
- PR #30419 + #30420 — `docs/bus/12-09-2026-LEAD-ROUND-L.76-REVIEW-TOOL-FINDINGS.md` (F15–F20)

### 3h. Coder assignments (due UTC 12-10)
| Seat | Block | Scope | Due |
|---|---|---|---|
| CC-3 | L.74.1 | RC1 + RC2 + audited repair of the 79 poisoned items | 12:00 |
| CC-2 | L.74.2 | RC9–RC11 (export item id, GS1, twin review, integrity view) | 14:00 |
| CC-1 | L.75.1 | RC4, RC5, RC8 (brand table, label builder, attribute repair) | 18:00 |
| CC-2 | L.75.2 | RC3, RC6, RC7 + review queue | 20:00 |
| CC-2 | L.76 F15/F16/F18 | bulk link_item silent no-op on linked rows; create_new 500 `item_needs_a_name` (allow naming); 429 + slow create_new | 20:00 |
| CC-1 | L.76 F19/F20 | "ONLY" stopword merges The Only One into The One; brand words stripped from set names ("COACH · 3PC SET SET") | 18:00 |
| CC-1/CC-2 | L.76 F17 | create_new wrong identities/twins — 9 fixture pairs | per L.75 |

## 4. NOT DONE — continue here
1. **Other vendors' wrong/check lines (1,561):**
   - 910 = "UPC CONFIRMED" lines sitting on the 79 poisoned items → re-measure after CC-3 L.74.1 lands (12-10 12:00 UTC); fix what remains.
   - 345 = UPC confirmed but item attributes disagree → correct the item (size/type/gender) from PCA/MTZ/HK lines carrying that UPC (`PATCH item-file/:id`).
   - ~306 = resolver RELINK and the rest (name differs / attributes disagree / too little on line) → line-by-line review like N19, guided by PCA, MTZ, HK December list; apply the standard-size rule; never add a variant word the line doesn't have.
   - Largest by vendor: TIO · My inventory 214, Perfumes Plus 133, MTZ 79, Classic 75, HAZ 72, PCA 72, United Perfumes 60/59, MOD Textile 58, JIZAN 54, TIO offer 52, P and C 46.
2. **3b probable (4,277)** — mostly MOD Textile 845, Esperanza old lines, HK inventory 686, PPW 197, French Perfumes 171, Elegance 156/103, B&S 136 → verify by description + standard-size rule.
3. **Not linked (357)** — Sonia's 170 are done; remaining: TIO inventory 64, MOD 41, PCA 33, TIO offer 11, Darielle 9, others.
4. **Twin items (558 groups / 1,291 items)** — merge review (CC-2 L.74.2 twin review tool), no deletes.
5. **Omni** — owner must send the list.
6. After every coder PR lands: re-run `tools/perfume-audit/upc` and post before/after counts.
7. Keep `~/Desktop/IH35-CLAUDE-JOURNAL.md` + Downloads copy updated.

## 5. How to work (proven mechanics)
- Built-in browser tab on `app.ih35dispatch.com/perfume`; run `fetch` inside the page (`tab.page.evaluate`) with `credentials:'include'`.
- Read: `lists`, `lists/:id/export.xlsx` (columns Row, DESCRIPTION, UPC, SKU, PRICE, BRAND, MATCH, LINKED ITEM, ITEM BRAND — no ids), `review?list_id=&status=review|unmatched&limit=500` (row ids), `lines/search?q=<exact description>` (row_id + linked_to; current lists only), `item-file?q=&limit=500` (item ids), `item-file/:id`, `grid?view=all&limit=1000&offset=`.
- Write: `POST rows/:id/confirm {item_id}` (relinks even linked rows; moves barcode) · `{create_new:true}` (500 if no name readable; may link to an existing identity) · `PATCH item-file/:id {brand,name,size_ml,conc,gender,flags}` (400 if identity collides → move the line to that existing item instead) · `POST item-file {brand,name,size_ml,conc,gender}`. **Do NOT use `rows/bulk link_item` on linked rows (silent no-op, F15).** Keep ≤1 write/sec (429 rate limit).
- Mac file bridge: page POSTs to `http://localhost:8766/<name>` → lands in `~/Downloads/_claude-work/applists/`; `http://localhost:8767/<name>` serves that folder back to the page; move files to/from the container with device_stage_files / device_commit_files.
- Verify every batch by re-exporting the list and comparing every line to its decision; also confirm no other line changed.
- Scratch tools of the old session (container, may be gone): `parse.py verify.py merge_chk.py final.py resolver.py run_resolve.py wb.py espparse.py n19.py show.py showS.py plan.py verify_apply.py rlines.py` — the repo copies live in `tools/perfume-audit/`.

## 6. Files on the Mac (Desktop + Downloads unless noted)
- 12-09-2026-HK-ON-HAND-12-07-LAREDO-008-BEAUTY.xlsx
- 12-09-2026-TESTERS-PRICING-LAREDO-008.xlsx
- 12-09-2026-UPC-AND-LINK-VERIFICATION-ALL-VENDORS.xlsx
- 12-09-2026-ESPERANZA-N19-SONIA-LINE-FIXES.xlsx
- IH35-CLAUDE-JOURNAL.md
- Downloads only (coder boxes): 12-09-2026-CC2-CC3-ROUND-L.74-UPC-AND-LINK-INTEGRITY.md · 12-09-2026-CC1-CC2-ROUND-L.75-PERMANENT-PERFUME-ENGINE.md · 12-09-2026-CC1-CC2-CC3-ROUND-L.74-L.75-ROOT-CAUSES-Updated.md · 12-09-2026-CC1-CC2-ROUND-L.76-REVIEW-TOOL-FINDINGS.md
- Working data: ~/Downloads/_claude-work/applists/ (exports n19-export*.xlsx, sonia-export*.xlsx, review JSONs, job/result JSONs)
- This file: 12-09-2026-LEAD-PERFUME-HANDOFF-READ-FIRST.md
