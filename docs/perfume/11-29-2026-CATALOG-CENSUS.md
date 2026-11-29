# Perfume / ScentsX catalog census — 2026-11-29 01:10 CT (P1, read-only)

Owner 2026-11-28 19:28 CT: "check the entire app, all missing catalogs". Owner 19:58 CT: "i will clean up the catalogs myself" —
so this census changes nothing. It lists every list the app offers, where its values live, and what is not in the app.
Measured on production (Neon tiny-field-89581227 / br-fancy-credit-akjnd07a) and origin/main 2026-11-29. Full tables:
Excel `11-29-2026-P1-TIO-CATALOG-CENSUS.xlsx` (Desktop + Downloads), sheet "Every drop-down" = 172 drop-downs in the perfume screens.

## 1. Lists the owner edits on Catalogs (perfume.catalog_values) — 13 lists

| List | In use | Archived | Fact worth his look |
|---|---|---|---|
| customer_type | 18 | 14 | holds Duty free, Airport duty free, Border duty free, Border shop |
| product_type | 21 | 8 | holds "Sample / Vial" AND "Sample" AND "Vial" (owner 19:58: keep Sample / Vial as one) |
| segment | 13 | 0 | 6 English values + 7 Spanish slugs (cervezas, cosmeticos, depositos-de-cerveza, perfumerias, perfumes, puros-y-tabacos, vinos-y-licores) |
| origin_country | 20 | 0 | ISO codes |
| item_category | 16 | 0 | |
| source_kind | 15 | 0 | |
| olfactory_family | 12 | 0 | |
| industry | 11 | 0 | |
| review_tag | 8 | 0 | |
| shipping_method | 7 | 0 | |
| category | 6 | 0 | |
| vendor_type | 4 | 2 | Distributor, Trader, Brand direct, Exporter |
| gender | 3 | 0 | Man, Woman, Unisex |

## 2. Other catalog tables (edited on their own screens)

| Catalog | Table | Values |
|---|---|---|
| Payment terms | catalogs.payment_terms (ScentsX) | 6 — Due on Receipt, Net 7, 15, 30, 45, 60 |
| Payment methods | catalogs.payment_methods (ScentsX) | 9 — Cash, Check, ACH, Wire, Card, Zelle, Money order, Cashier's check, Business credit card |
| Tax codes | catalogs.tax_codes (ScentsX) | 2 — Exempt resale certificate, Exempt export with proof |
| Price levels | perfume.price_levels | 4 — Distributor, Export Mexico, Retail, Wholesale |
| Person titles | perfume.person_titles | 78 in 8 departments |
| Sites | perfume.locations | 12 |
| Item families | perfume.item_families | 0 |
| Salespeople | perfume.salespeople | 0 |

## 3. Fixed in code — the owner cannot add a value today

| List | Where | Values |
|---|---|---|
| Concentration | items.service.ts conc enum; PerfumeItemFilePanel CONC | EDT, EDP, PARFUM, EXTRAIT, EDC, MIST |
| Write-off reasons | inventory.service.ts WRITEOFF_REASONS | damaged, expired, stolen, counterfeit, sample, other |
| Return reasons | scentsx/returns.service.ts RETURN_REASONS | damaged, wrong_item, not_ordered, overshipped, customer_changed_mind, billing_error, other |
| Sold by | items.service.ts sold_by | piece, pack |
| Gender on the item file | PerfumeItemFilePanel.tsx line 581 | Men, Women, Unisex — the Catalogs gender list says Man, Woman, Unisex |
| Currency | Salespeople, Compliance | USD, MXN |

## 4. Not in the app

| Catalog | Today |
|---|---|
| Incoterms | no table, no field |
| Units of measure | only "sold by" piece / pack |
| Sizes | a typed number (size_ml) per item, no list |

## 5. Decisions for the owner (nothing changed)

1. Concentration, write-off reasons, return reasons: move to Catalogs so he can add values, or keep fixed?
2. Item-file gender (Men / Women / Unisex) vs Catalogs gender (Man / Woman / Unisex): one wording.
3. Incoterms, units of measure, a size list: build them or not?
