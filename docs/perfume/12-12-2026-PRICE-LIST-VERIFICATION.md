# 12-12-2026 — Price list (cash & credit) re-verification

Owner 11:04 / 11:50 CT: the 12-07 cash & credit list was priced from a comparison made before the engines were fixed;
verify every item is linked correctly (our list, costs, La Esperanza, Broadway, Sonia, vendors) and apply the same logic:
match the lowest Laredo competitor for the same item; keep ours when ours is lower.

## Method (tools/perfume-audit/price-list-12-12)
- step1: app exports (my offer list v3, La Esperanza N19, Sonia, Broadway, HK inventory 12-07) joined by app item id; every
  competitor line on the same item re-checked by text (textcheck.py: size, tester, set, EDT/EDP, gender, variant/name words).
- step4b: competitor lines on a DUPLICATE item with the same normalized name/size/conc/gender (10 found) counted.
- step2: rules — regular: lowest verified Laredo price if lower, never below avg cost (rounded up to $0.25); testers 10% under;
  credit = cash + $0.50 (<$20) / $0.75 ($20–39.99) / $1.00 ($40+) only where cash < lowest Laredo; lowered items credit = cash.
- step3: rebuilds the workbook (Corrections, To check, Vendor links to fix tabs; yellow = changed).
- Vendor links from POST /review/match-audit (L.134) on the owner's items: 9 wrong (none set a price).

## Result
- 1,056 items. Cash changed 15, credit changed 71 (docs/perfume/data/2026-12-12/corrections.csv).
- Real error: GUESS BELLA VITA EDP 100 lowered to $6.50 through the 250 ml mist barcode → $21.25.
- To check (owner): 72 items with cash below avg cost; ~10 Laredo prices used on 12-07 not on the current lists; Ferragamo EDT / Emporio She.
- App: 15 cash prices updated on My offer list (PUT /mine/price, 200). Campaign draft 1b817475 (451 approved customers) NOT sent — owner reviews prices first.
