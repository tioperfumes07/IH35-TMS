# 12-13-2026 — Lead: our-items audit and owner rules (Laredo CT)

## Owner rules (verbatim points)
- 12:16 CT: research and fix only OUR items (Nov/Dec lists: HK 11-17, HK 12-07, TIO My inventory / My offer list).
- 12:18 CT: every Excel keeps all items in one tab, grouped Men, Women, Tester Men, Tester Women, Men Set, Women Set, Body Mist Men, Body Mist Women, then the rest.
- 12:26 CT: perfumes only — not cosmetics, lashes, hair care; an item whose brand cannot be found is disregarded.
- 12:41 CT: pause only when fully done — no progress reports midway.

## Audit (live, through the app API)
- Scope: 4,813 perfume items of our 5,375. Source: our own HK lines (size in ML, gender code, barcodes).
- Forbidden Fruit (HK 33243) = COTY DESPERATE HOUSEWIVES FORBIDDEN FRUIT EDP 100 W (HK barcode 031655531083); duplicate merged.
- HK 109659 Halloween My Wish unmerged from Hugo Boss Ma Vie L'Eau into JDP Halloween My Wish 100 (code fix #30751 L.167).
- HK 68352 Halloween Man 125 tester (mis-named Hugo Boss Iced Damage 75) merged into JDP Halloween 125 tester.
- 6 duplicates merged on the same HK barcode; 19 sizes, 87 genders corrected/filled; 18 HK barcodes added as UPCs.
- Held (not proven): 86 rows — HK gender contradicting the brand, oz/gram sizes, barcodes failing the check digit or owned by another product.
