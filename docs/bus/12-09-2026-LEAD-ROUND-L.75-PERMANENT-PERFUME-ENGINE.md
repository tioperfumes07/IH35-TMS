# ROUND L.75 — PERMANENT PERFUME ENGINE (identity key, brand table, readers, review queue) — LEAD 12-09-2026 17:35 CT (23:35 UTC)

Owner 12-09 17:13 CT: "haz is not the most reliable, we go with perfume center of america and miami trading zone as the most reliable. for armaf, perfumes plus is the most reliable … fully identify every flaw … the final permanent solution … a final and perfect app fully functioning without errors."

Full evidence + flaw census F1–F14: `docs/perfume/12-09-2026-UPC-LINK-AUDIT-AND-FLAW-CENSUS.md`. Line-level data: `docs/perfume/data/2026-12-09/`. Reference implementation (Python, read-only): `tools/perfume-audit/upc/resolver.py`, `espparse.py`.

## RULES ADDED BY THIS ROUND (owner-stated, all binding)
- Source reliability for UPC/description disputes: PCA = MTZ (highest) > all others > HAZ (lowest). For brand ARMAF: PPW highest.
- 100 ml ≈ 105/120 ml; never 60/30. Refill ≠ regular. RE/COLL/year editions are separate items. Unboxed = tester. Sonia lines = regular full size when no size. Testers/samples/gifts carry no UPC.

## BLOCK L.75.1 — CC-1 (after L.73.1) — DEADLINE 2026-12-10 18:00 UTC, else CC-3
1. Brand table: one canonical brand per house + aliases (HK codes CAROH/GIORA/…, vendor spellings, Spanish shorthand) + parent house field. Fix measured wrong brands: Tommy Bahama ≠ Tommy Hilfiger, Clean ≠ Carolina Herrera, Fresh ≠ Mercedes-Benz, Elizabeth Taylor ≠ Elizabeth Arden, Alhambra ≠ Lattafa (parent only), Le Falcone ≠ UNDEFINED. Measure the 1,859 UNDEFINED/blank-brand items before/after.
2. Label builder: never drop words that are part of the name (GOD IS A WOMAN, LOLITA LEMPICKA), never put a barcode in a label (274 now). Guard test with those cases.
3. Attribute repair from UPC-proven evidence (workbook tab "Item attributes to fix", 1,013 lines): set the item's type/gender/size to what the PCA/MTZ lines say; audited, no deletes.

## BLOCK L.75.2 — CC-2 (after L.74.2) — DEADLINE 2026-12-10 20:00 UTC, else CC-3
1. PDF reader: column detection by price x-clusters; a contents line ("3.4EDP+10ML…") belongs to the item ABOVE in the SAME column; a price on the line below joins the description above (75 Esperanza lines glued wrong today). Port `espparse.py`; guard test on LISTA N19 = 2,106 lines, $79,440.57.
2. Competitor dictionaries (Sonia D./H./PZ/LEYENDA + 20-char prefix match; Esperanza W/M/bare oz; MTZ "(code) - Country - NNpcs ByBox"; PCA "(LI FREE)(S/R)(H/B) I00xxxxx"; PPW "M-/L-/MS-/LS-").
3. Identity key + resolver in the matcher (port `resolver.py`): brand-only line → signature item; missing product → CREATE item (never near-link); every assumption shown on the line.
4. Review queue in the price desk: each unproven line shows candidates + reason; one click confirms; the decision is stored and reused on the next list of that vendor.

## DONE = re-measured
After both blocks deploy, LEAD re-pulls every list and re-runs `tools/perfume-audit/upc/*` — verdict 4 and resolver RELINK/NO CANDIDATE counts must fall to the owner-decision residue; the numbers go in OUTBOX with before/after.
Lane: perfume only. No deletes. Fast-merge law.
