# Perfume audit tools (LEAD, 12-09-2026)

Python scripts the LEAD used to measure and verify the perfume app data. Read-only against the app (they read exports pulled from the live API); they never write to the database.

| Folder | What it does |
|---|---|
| `hk/` | HK D365 on-hand report (.xlsb) → warehouse 008 beauty-only consolidated workbook (`master.py`, `build.py`), vendor UPC matching (`vend.py`), tester pricing file (`testers.py`). |
| `offer/` | Offer-list ↔ HK item linking (UPC → tester match → name fallback → 11-17 fallback), price-list engine and internal margin files. |
| `upc/` | UPC & link verification of every vendor line in the app: `parse.py` (list exports + item file), `verify.py` (GS1 check digit, UPC on item, size/type/tester/set/gender agreement, name score), `merge_chk.py` (items holding UPCs of different products), `items_chk.py` (invalid UPCs, duplicate UPCs, HK 008 barcodes), `final.py` (verdict per line), `manual.py` (LEAD line-by-line calls on Esperanza/Sonia/Broadway), `resolver.py` + `run_resolve.py` (independent line→item resolver: brand + tester/set/refill + size table + concentration/flanker + name tokens; owner rules: 100≈105/120 ml, never 60/30; refill ≠ regular; RE/COLL year editions separate; unboxed = tester; Sonia lines = regular full size; PCA + MTZ most reliable, PPW for Armaf, HAZ lowest), `espparse.py` (La Esperanza PDF reader with column detection and set-contents lines), `wb.py` (evidence workbook). |

Inputs are pulled from the live app with the owner's browser session (lists export, item-file export, grid) — see docs/perfume/12-09-2026-UPC-LINK-AUDIT-AND-FLAW-CENSUS.md.
