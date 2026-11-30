# PERFUME / SCENTSX — PENDING REGISTER — 2026-11-29 18:55 CT (00:55 UTC 11-30)

Owner 18:42 CT (verbatim): "According to them it is Hidalgo . Ok make sure you and all coders complete all pending items from the journals and repo."
Sources read: ~/Desktop/00-PERFUME-SEATS-SHARED-BOARD.md (2,074 lines), boxes L.58–L.65 in ~/Downloads, docs/perfume/*, the owner asks register
of 11-28. Every row below was MEASURED on origin/main 75fb49d04d (git grep) or on prod (Neon tiny-field-89581227 / br-fancy-credit-akjnd07a) —
not copied from a board line. Perfumes / ScentsX only; trucking frozen.

## DONE today (live proof on prod)
| Item | PR | Live proof |
|---|---|---|
| Sales tax per store (rate, state, jurisdiction, source, date) | #30245 | GET /store-sale/tax?location_code=011 → 200 taxable 8.25 % |
| Duty-free Hidalgo 005 + Laredo 011, export chosen at sale | #30252 | 011 no choice → needs_export_choice; for_export=true → 0; false → 8.25 % |
| Hidalgo 8.25 % (City of Hidalgo, owner confirmed 18:42) | #30252 | prod perfume.locations 005 = 8.2500, border_duty_free |
| Liquor carries no sales tax (item category switch) | #30252 | prod catalog_values item_category "Liquor" sales_tax_exempt = true |
| Shipper export refund fixed (was failing on Postgres; reversed income not 2100) | #30252 | real-DB test: paid sale → cash −$8.25, 2100 +$8.25 |
| Main green: entity-isolation allowlist, schema-parity baseline | #30248, #30256 | guards OK |
| Store rates El Paso, Austin, San Ysidro, Calexico, New Orleans with sources | this PR (migration 202617540100) | — |

## OPEN — assigned (measured on origin/main 75fb49d04d)
| # | Item | Measured now | Seat | Box |
|---|---|---|---|---|
| 1 | Sales window per store (tab per store, customer number/name lookup, register prompt, duty-free choice, liquor no tax) | 0 store tabs, 0 customer box in StoreSalePanel | CC1 | L.66.1 |
| 2 | Leads action bar (assign / create company / customer / vendor) + Leads "Assigned" section | phone review has an Assigned chip only; no Leads section | CC1 | L.66.2 (= L.65.1) |
| 3 | Left-aligned labels app-wide + guard | no perfume left-align guard | CC3 | L.66.3 (= L.64.3) |
| 4 | 17 KPI tiles that open nothing (Families 8, Profiles 6, Item file 2, Campaign 1) | 17 | CC3 | L.66.4 |
| 5 | Catalogs: English only, split combined values, values in the wrong list, mass "Set types", ↑↓ order, archive note | 0 reorder endpoint, 0 mass assign, 0 note | CC3 | L.66.5 (= L.63) |
| 6 | Every perfume screen fits 1024 px; tab name as page H1 | H1 not on main (P1 claimed part 1) | P1 (H1) + CC3 (fit) | L.65.2 |
| 7 | Invoice + PO entry in the CONTROL layout | invoice entry exists (CC2 returns entry); PO entry 0 | CC2 | L.66.6 (= L.62.3) |
| 8 | Sales-tax report shows shipper-export refunds (2100 reduced by credit memos) | report reads invoice headers only | LEAD | — |
| 9 | Prod schema sweep of every perfume / scentsx write | sql read/write-target guards OK on main | CC2 | L.64.2 (P1) — paste the table |

## WAITING ON THE OWNER
- ANSWERED 18:59 CT: Otay = Google address (HKG Duty Free, 2493 Roll Dr #214, San Diego 92154) → 7.75 %. "Yes remove" → Relationship retired,
  Business type folded into Customer type (migration 202617560100, LEAD). L.66.5 no longer splits "Supplier / Brand".
- Laredo 011: which of the two HKG Duty Free Laredo addresses (801 Hidalgo St / 1114 Iturbide St) is site 011.
- Suggested catalogs (Brands, payment method on profile, price-level picker, units / packaging): not started until approved.

## Owner facts 19:01–19:02 CT (verbatim)
"It is Hk global" · "All stores are Hk only scentsx dba Tio perfumes Llc , Tio perfumes 2 Llc and Tio perfumes Mexico are mine. Hk global
stores I will Manage, but in the app we all share same inc story for right now" — every store (Laredo, Hidalgo, El Paso, Otay, San Ysidro,
Calexico) is an HK Global "HKG Duty Free" store; ScentsX LLC dba TIO Perfumes LLC, TIO Perfumes 2 LLC and TIO Perfumes Mexico are the owner's.
For now the app keeps ONE shared inventory (no split by owner). Migration 202617550100: Google addresses, all duty free, Otay 7.75 %.
