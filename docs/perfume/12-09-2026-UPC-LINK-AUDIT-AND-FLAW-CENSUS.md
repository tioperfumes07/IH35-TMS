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
