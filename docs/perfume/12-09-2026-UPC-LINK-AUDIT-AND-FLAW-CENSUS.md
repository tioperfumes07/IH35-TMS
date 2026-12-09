# PERFUME APP — UPC & LINK AUDIT, FLAW CENSUS AND THE PERMANENT ENGINE — LEAD 12-09-2026 (Laredo CT)

Owner 12-09 17:13 CT: "fix the probable and linked to one of two items and not linked to any item … haz is not the most reliable, we go with perfume center of america and miami trading zone as the most reliable. for armaf, perfumes plus is the most reliable. find fix and verify all of la esperanza, omni, sonia, broadway … fully identify every flaw … the final permanent solution."

## 1. What was measured (live app, 2026-12-09 22:59 UTC)
- 56 current price lists, **55,329 vendor lines**, **34,056 items** — pulled from the app's own exports (list export per list, item-file export, full grid).
- Evidence (every line, every verdict): `docs/perfume/data/2026-12-09/12-09-2026-vendor-line-verdicts.csv.gz` and the workbook `12-09-2026-UPC-AND-LINK-VERIFICATION-ALL-VENDORS.xlsx` (same folder).

| Verdict | Lines |
|---|---|
| 1 UPC verified (UPC on item, name/size/type/tester agree) | 42,436 |
| 2 UPC verified — item attribute wrong | 1,013 |
| 3 verified by description / add vendor UPC | 5,517 |
| 3b probable — vendor line too short | 4,277 |
| 4 wrong / check | 1,561 |
| 5 points at twin items | 168 |
| 6 not linked | 357 |

## 2. Independent resolver (second opinion on every line that is not UPC-proven, plus every Esperanza/Sonia/Broadway line)
| Source | Lines | AGREE | RELINK | CURRENT IS ONE OF CANDIDATES | PARTIAL | AMBIGUOUS | NO CANDIDATE | NO BRAND |
|---|---|---|---|---|---|---|---|---|
| All other vendors (lines not UPC-verified) | 9,191 | 4,787 | 633 | 680 | 250 | 124 | 2,293 | 424 |
| Sonia | 565 | 203 | 51 | 56 | 59 | 32 | 130 | 34 |
| Broadway | 45 | 29 | 2 | 12 | 0 | 0 | 2 | 0 |
| La Esperanza Fragrances | 2,079 | 1,289 | 259 | 173 | 56 | 64 | 210 | 28 |

- AGREE = the resolver, working only from the vendor's words and the item master, lands on the same item → confirmed.
- RELINK = resolver lands on a different item. Most are twin items or flanker/type corrections; each needs the fixed matcher (L.74.1) or a click in the review queue.
- NO CANDIDATE = no item has every attribute of the line → either the item is missing (create it) or the item master attributes are wrong.

**Broadway: 45/45 verified line by line — all 45 links are the right product; 10 of them sit on twin items to merge.**
**Omni: no Omni price list exists in the app, the Mac folders or mail. Nothing can be verified until the owner sends it.**
**La Esperanza: the app holds LISTA N5 (11-05). LISTA N19 (11-19/25) was parsed: 2,106 lines, $79,440.57, ties to the PDF except one price printed with no description (page 14, $41.00). App preview of N19: totals match; 355 lines would go to review, 102 unmatched. The import was blocked by the safety check on my side — needs the owner's go-ahead.**
**Sonia: her list is her purchases file; names are cut at 20 characters. 126 owner picks from 12-01 are applied correctly; 170 lines were never decided — resolver picks are in the workbook tab "Sonia 170".**

## 3. Flaw census (every flaw found, with measured evidence)
| # | Flaw | Evidence | Fix |
|---|---|---|---|
| F1 | Matcher links across concentration / flanker (Le Parfum, Elixir, Intense, Absolu, Profumo), tester flag, size | 1,561 wrong/check lines; 28 proven-wrong Esperanza/Sonia lines (Polo Blue→Polo Red, Armani Code Le Parfum→EDP, Bad Boy Le Parfum→EDT, Halloween My Wish→Boss Ma Vie, Sonia testers→regular items) | L.74.1 |
| F2 | Name links write the vendor UPC onto the item | 79 items hold UPCs of other products (HAZ YSL L'Homme→Xerjoff Purple Accento; Loewe 001→Liz Claiborne Curve; PdM Athenais→Paco Olympea Flora; M&R: 9 products→So Candid Rouge) | L.74.1 + UPC authority (§4) |
| F3 | No GS1 check-digit validation | 429 items with an invalid UPC; HK 008: 3 barcodes (109014, 109210, 108605) | L.74.2 |
| F4 | Twin items (same product as 2–5 items) | 558 possible twin groups / 1,291 items (e.g. ANIMALE 100 EDT M ×2, TOUS MAN/MEN/TOUS, CK BE 200 ×3) | L.74.2 review queue → merge |
| F5 | Brand master: one brand under several names, wrong brands | Tommy Bahama under Tommy Hilfiger; Clean under Carolina Herrera; Fresh under Mercedes-Benz; Elizabeth Taylor under Elizabeth Arden; Alhambra under Lattafa; Le Falcone under UNDEFINED; 1,859 items with brand UNDEFINED/blank | L.75.1 |
| F6 | Item labels damaged by the label builder | "GOD IS A" (God Is A Woman), "LE" (Lolita Lempicka), "CH OZTESTER", "LUNA ROSSA V"; 274 labels contain a barcode | L.75.1 |
| F7 | Item attributes wrong while UPC proves the product | 1,013 lines (type/gender/size; e.g. Montblanc Explorer mini stored as 133 ml) | L.75.1 |
| F8 | Esperanza list stale (N5 in app, N19 exists) | see §2 | owner go-ahead |
| F9 | PDF reader glues set-contents lines to the set in the other column | 75 Esperanza N5 lines | L.75.2 (`espparse.py` shows the fix: column detection by price x-clusters, contents line belongs to the item above in the same column, wrapped price joins the line above) |
| F10 | Sonia names cut at 20 chars; 170 undecided since 12-01 | §2 | resolver picks + owner |
| F11 | Omni: no list | — | owner sends list |
| F12 | Export shows stored label, not item id | 3,237 lines with old labels; 168 on twin names | L.74.2 |
| F13 | Missing items get near-linked instead of created | e.g. POLO BLUE 6.7 EDT (no item) → Polo Red EDP | L.75.2 |
| F14 | Brand-only lines need the signature-scent rule | "BURBERRY W 3.4oz EDP" | L.75.2 |

## 4. The permanent engine (what the app must do — L.74 + L.75)
1. **Item identity key** = canonical brand + base name + concentration class (EDT / EDP / PARFUM / LE PARFUM / EXTRAIT / ELIXIR / INTENSE / ABSOLU / PROFUMO / EDC / MIST) + size (oz→ml table; 100 ≈ 105/120, never 60/30) + tester + set + refill + mini + edition year (RE 24/26, COLL 26). Two lines link to the same item only when every part of the key agrees; anything missing on the line is an assumption that is shown, never silent.
2. **UPC authority**: a UPC belongs to the item that the most reliable sources describe — PCA and MTZ first (PPW first for ARMAF), HAZ last. A UPC is written to an item only by a UPC link or by a key-exact name link on an item with no UPC. Conflicts go to review, never overwrite.
3. **GS1 validation** on every UPC (11-digit → leading 0).
4. **Brand table**: one canonical brand per house, aliases (HK codes, vendor spellings, Spanish shorthand), parent house kept separately (Alhambra → Lattafa group, Armaf → Sterling) — never the brand itself.
5. **Competitor dictionaries**: Sonia (D./H. = women/men, PZ = pieces, LEYENDA = LEGEND, 20-char truncation = prefix match), Esperanza (W/M, bare oz sizes, A.GRANDE/PACO R/S.F/V&ROLF…), MTZ "(code) - Country - NNpcs ByBox", PCA "(LI FREE)(S/R)(H/B) I00xxxxx", PPW "M-/L-/MS-/LS-" prefixes.
6. **Missing item → create**, never near-link. **Brand-only line → signature item** of that brand/gender/size/type.
7. **Review queue** in the price desk: every line the engine cannot prove shows its candidates and the reason; one click confirms; the click is stored and reused on the next list.
8. **Integrity view** (verdict classes 1–6) and nightly re-measure; counts posted to the bus.

## 5. Status of the coder rounds
- L.73 (HK on-hand engine, testers engine, UPC engine) — CC-1/2/3 working.
- L.74 (PR #30414) — CC-3 matcher strictness + UPC write rule + audited repair; CC-2 export item id, GS1, twin review, integrity view.
- L.75 (this doc) — brand table + label builder + attribute repair (CC-1 after L.73.1); PDF reader + competitor dictionaries + create-missing + signature rule (CC-2 after L.74.2).

## 6. ROOT CAUSES IN THE CODE (read from main @ a804135c18+, 12-09 17:55 CT) — the permanent fix for each

| # | Root cause (file · function) | What it does today | Measured damage | Permanent fix |
|---|---|---|---|---|
| RC1 | `desk.service.ts · rememberVendorLinks` (≈ line 708, `INSERT INTO perfume.item_upcs … FROM linked`) | After every import/rematch it LEARNS each linked line's UPC onto the line's item for every match method except `loose_key` — including `name` and `alias` links, from any vendor. `ON CONFLICT (upc) DO NOTHING` → the first (possibly wrong) learner owns the barcode forever. `matching.ts · matchLine` then links every future line with that barcode by tier 1 (`byUpc`). | 79 items hold other products' UPCs (HAZ YSL L'Homme → Xerjoff; Loewe 001 → Liz Claiborne; PdM Athenais → Olympea Flora; M&R 9 products → So Candid Rouge) | Learn a UPC only from a `upc` or owner-`confirmed` link, or a key-exact link where brand+name+size+concentration+gender+flags are ALL known on the line. Never from HAZ. Barcode disputes resolved by source reliability (PCA = MTZ > others > HAZ; ARMAF: PPW first) — the barcode goes to the item those sources describe. Audited repair of the 79. |
| RC2 | same function, `INSERT INTO perfume.item_aliases … text_key … 'import'` + `matchLine` tier 3 (`vendorText`) | Every engine link is remembered as the vendor's wording → replayed on the next list BEFORE the key tier; a wrong link teaches itself again every import (self-reinforcing). | Esperanza N19 preview: 279 lines linked by `alias`; the Esperanza wrong links (Polo Blue → Polo Red EDP, Halloween My Wish → Boss Ma Vie, Tous Man → Man Sky…) persist list after list | Auto-aliases only from `upc`/`confirmed`/key-exact links. An auto-alias is ignored when the line's own identity disagrees with the item (concentration class, size, tester/set/refill, gender). Owner-confirmed aliases stay authoritative. Purge (archive) auto-aliases that fail that check — audited. |
| RC3 | `normalize.ts · parseConc` + `matching.ts · nameMatch / sameProduct` | "LE PARFUM", "PARFUM", "PERFUME" all become PARFUM; ELIXIR / INTENSE / ABSOLU / PROFUMO are not a type at all; a missing type on either side passes the name tiers. | Armani Code Le Parfum → Armani Code EDP; Bad Boy Le Parfum → Bad Boy EDT; Goddess Parfum → Goddess EDP; Azzaro Wanted Parfum → Wanted EDP (Esperanza) | Concentration CLASS in the key: EDT, EDP, EDC, PARFUM, LE PARFUM, EXTRAIT, ELIXIR, INTENSE, ABSOLU, PROFUMO, MIST. A line without a type links by name only when that brand+name+size exists in ONE class; otherwise Review. |
| RC4 | `normalize.ts · identify` gender-word removal (≈ line 793) + `displayNameOf` | Gender words (WOMAN, MAN, MEN…) are cut from anywhere in the name and the cut name becomes the item label. | "GOD IS A" (Ariana Grande God Is A Woman), "CH OZTESTER", labels built from the line | A gender word is a gender only at the edges of the name or in (W)/(M); inside the name it stays. Labels are never built from a cut name; 274 labels with barcodes rebuilt. |
| RC5 | `normalize.ts · OZ_TO_ML` | 3.6 oz → 110 ml, 3.7 → 110. Armaf/Lattafa 3.6 oz bottles are 105 ml. | Club de Nuit Milestone/Oud, Island Bliss sized 110 vs vendors' 105 | 3.6 → 105, 3.7 → 110 (vendor-printed ml wins over oz). |
| RC6 | `normalize.ts · GENDER_WORDS` | Sonia's Spanish shorthand "D." (dama) / "H." (hombre) and "PZ/PZA" (piezas) are not read; her names are cut at 20 characters. | Sonia: 170 lines unlinked, 32 ambiguous by gender | Add D./H./PZ/PZA/PZS; a vendor flagged "truncates names" matches its last word as a prefix. |
| RC7 | PDF reader (`pdf_text` import) | Two-column pages: the set-contents line of one column is glued to the set in the other column; a price printed one pixel lower than its description shifts. | 75 Esperanza N5 lines | Column detection by price x-clusters; contents line → item above in the same column; price within ±4 px or the line below. Reference: `tools/perfume-audit/upc/espparse.py` (N19: 2,106 lines, $79,440.57, 1 orphan price). |
| RC8 | `canonicalBrand` alias table (`"TOMMY": "TOMMY HILFIGER"` and similar one-word prefixes) + brand learned from the linked item | Lines of one house file under another house. | Tommy Bahama under Tommy Hilfiger; Clean under Carolina Herrera; Fresh under Mercedes-Benz; Elizabeth Taylor under Elizabeth Arden; Alhambra under Lattafa; 1,859 items brand UNDEFINED/blank | Brand table with canonical brand + parent house; one-word prefixes only when no longer alias matches; owner review for the UNDEFINED set. |
| RC9 | `exportListWorkbook` | Shows `items.display_name` stored at link time, no item id. | 3,237 lines with old labels, 168 on twin names | Export item id + live label + item UPCs. |
| RC10 | No GS1 validation in `normalizeUpc` | Any 8–14 digit string is a UPC. | 429 items with invalid UPCs | GS1 check digit; 11-digit → leading 0; invalid → "unverified code", never a UPC. |
| RC11 | Twin creation: `confirmRow(create_new)` / `new_item` paths check only the exact identity key | A spelling variant creates a second item for the same bottle. | 558 possible twin groups / 1,291 items | Before creating, run the RC3 key + compact key + brand table; likely twins go to Review; twin merge tool with history. |
