# L.57.6 CC-3 — ScentsX Module / Tab Walk vs QBO Advanced + NetSuite Wholesale
**Date:** 2026-11-29  **Seat:** CC-3  **Scope:** perfume workspace only

Legend: **EXISTS** = fully wired, data flows; **PARTIAL** = page exists, notable gaps noted with file:line; **MISSING** = no tab / route exists.

---

## Module-by-module status

### Price desk (`desk`)
| Tab | Status | Notes |
|-----|--------|-------|
| deskhome | EXISTS | `PerfumePriceDeskHome.tsx` |
| buy | EXISTS | bid/buy requests |
| trade | EXISTS | trade board |
| wholesale | EXISTS | wholesale orders |
| comp | EXISTS | price comparison |
| analysis | EXISTS | price analysis |
| all | EXISTS | all items |
| lists | EXISTS | price lists |
| review | EXISTS | pricing review |
| rules | EXISTS | pricing rules |

**vs QBO/NetSuite:** QBO has no equivalent; NetSuite has Price Books. ScentsX is ahead here for perfume wholesale.

---

### Mail lists (`mail`)
| Tab | Status | Notes |
|-----|--------|-------|
| mail | EXISTS | campaign list import and segmentation |

**Gap vs NetSuite CRM:** No campaign analytics (opens/clicks), no A/B testing, no drip sequence.

---

### Leads (`leads`)
| Tab | Status | Notes |
|-----|--------|-------|
| leadshome | EXISTS | `PerfumeLeadsHome.tsx` |
| contacts | EXISTS | all companies/people |
| approval | EXISTS | lead approval workflow |
| leakedemails | EXISTS | leaked email detective |
| assigntel | EXISTS | phone contact assignment |
| assignemail | EXISTS | email assignment |
| excel | EXISTS | bulk import |

**Gap vs NetSuite CRM:** No Tasks/Activities per lead (follow-ups, calls, notes per contact).

---

### Vendors (`vendors`)
| Tab | Status | Notes |
|-----|--------|-------|
| vendorshome | EXISTS | `PerfumeVendorsHome.tsx` (landed #30196) |
| vendors | EXISTS | vendor company list |
| suppliers | EXISTS | price-list supplier profiles |
| payables | EXISTS | A/P aging |
| vendorranking | EXISTS | vendor spend ranking |

**Gap vs NetSuite:** No vendor portal (self-serve PO acknowledgment), no vendor-managed inventory.

---

### Customers (`customers`)
| Tab | Status | Notes |
|-----|--------|-------|
| customershome | EXISTS | `PerfumeCustomersHome.tsx` (landed #30196) |
| customers | EXISTS | customer list |
| accounts | EXISTS | A/R customer accounts |
| ranking | EXISTS | customer revenue ranking |
| salespeople | EXISTS | salesperson view |
| receivables | EXISTS | A/R aging |
| salesbymonth | EXISTS | monthly sales chart |
| salesbyyear | EXISTS | annual sales chart |

**Gap vs QBO Advanced:** No customer statements PDF; no credit card on file.

---

### Campaigns (`campaigns`)
| Tab | Status | Notes |
|-----|--------|-------|
| campaignshome | EXISTS | `PerfumeCampaignsHome.tsx` (landed #30196) |
| campaign | EXISTS | campaign list + create |
| sendlist | EXISTS | send list management |

**Gap:** No open/click tracking, no list segmentation by purchase history.

---

### Traders (`traders`)
| Tab | Status | Notes |
|-----|--------|-------|
| tradershome | EXISTS | `PerfumeTradersHome.tsx` (landed #30196) |
| traders | EXISTS | trade board (buy/sell matches) |

**vs QBO/NetSuite:** No direct equivalent; ScentsX-unique.

---

### Trade shows (`shows`)
| Tab | Status | Notes |
|-----|--------|-------|
| showshome | EXISTS | `PerfumeShowsHome.tsx` (landed #30196) |
| shows | EXISTS | show list + contact walk |

**Gap vs NetSuite:** No exhibitor management, no badge printing, no attendee import from event platform.

---

### Catalogs (`catalogs`)
| Tab | Status | Notes |
|-----|--------|-------|
| catalogs | PARTIAL | Catalog list exists; count per catalog shown. Gaps: (1) no duplicate-merge UI, (2) no bulk rename/reassign, (3) missing catalog types (payment terms, payment methods, return reasons, write-off reasons, UOM, concentration, sizes, incoterms) are free-text today |

`apps/frontend/src/pages/perfume/PerfumeCatalogsPage.tsx` — no bulk actions (file:~1)
`apps/backend/src/perfume/catalogs.service.ts` — no merge/rename endpoint (file:~1)

---

### Sales (`sales`)
| Tab | Status | Notes |
|-----|--------|-------|
| saleshome | EXISTS | `PerfumeSalesHome.tsx` (landed #30196) |
| quotes | EXISTS | quote list + create |
| orders | EXISTS | sales order list |
| levels | PARTIAL | price levels list exists but no assignment UI per customer — `apps/frontend/src/pages/perfume/PerfumeSalesPriceLevels.tsx:1` |
| pricelists | EXISTS | supplier price lists |

**Gap vs QBO Advanced / NetSuite:**
- No **RMA / Return Orders** tab — MISSING
- No **Shipments / Fulfillment** — MISSING
- No **Commissions** — MISSING

---

### Purchasing (`purchasing`)
| Tab | Status | Notes |
|-----|--------|-------|
| purchasinghome | EXISTS | `PerfumePurchasingHome.tsx` (landed #30196) |
| purchases | EXISTS | PO list + create |
| receiving | EXISTS | Receiving tab (landed #30196) |

**Gap vs NetSuite:** No 3-way match (PO → receipt → bill auto-link), no landed cost allocation.

---

### Items (`items`)
| Tab | Status | Notes |
|-----|--------|-------|
| itemshome | EXISTS | `PerfumeItemsHome.tsx` (landed #30196) |
| itemfile | EXISTS | per-item record |
| stocklink | EXISTS | item → stock linkage |
| linkage | EXISTS | UPC/description linkage screen |
| items | EXISTS | flat item list |
| families | EXISTS | item family grouping |
| nobrand | EXISTS | unbranded items |
| missingdata | EXISTS | items missing required fields |

**Gap vs NetSuite:** No Kits/Bundles tab, no UOM conversion table, no item substitutes.

---

### Inventory (`inventory`)
| Tab | Status | Notes |
|-----|--------|-------|
| invhome | EXISTS | inventory home with cost/margin |
| stock | EXISTS | stock by site |
| reorder | PARTIAL | reorder list exists; no auto-generate PO from reorder — `apps/backend/src/perfume/inventory.service.ts:1` |
| moves | EXISTS | inventory moves log |
| transfers | EXISTS | site-to-site transfers |
| counts | EXISTS | physical count |
| writeoffs | EXISTS | write-offs |
| valuation | EXISTS | inventory valuation |
| sites | EXISTS | warehouse/site management |

**Gap vs NetSuite:** No FEFO/lot tracking, no serialized inventory, no bin/location within site.

---

### Reports (`reports`)
| Tab | Status | Notes |
|-----|--------|-------|
| reportshub | EXISTS | grouped reports home |
| iteminquiry | EXISTS | item-level inquiry |
| salesinquiry | EXISTS | sales inquiry |
| pricebook | EXISTS | price book |
| invstatus | EXISTS | inventory status |
| famreport | EXISTS | family report |
| vendortiers | EXISTS | vendor tier report |

**Gap vs QBO Advanced / NetSuite:** No Budget vs Actual, no Commission report, no Shipping report.

---

### Books (`books`)
| Tab | Status | Notes |
|-----|--------|-------|
| bookshome | EXISTS | books home |
| books | EXISTS | chart of accounts |
| statements | EXISTS | P&L, Balance Sheet, Trial Balance |
| journal | EXISTS | journal entries |
| banking | EXISTS | bank reconciliation |
| expenses | EXISTS | expense tracking |
| salestax | EXISTS | sales tax |
| assets | PARTIAL | fixed asset list; no depreciation schedules — `apps/backend/src/perfume/books-assets.service.ts:1` |
| loans | PARTIAL | loan list; no amortization schedule — `apps/backend/src/perfume/books-loans.service.ts:1` |
| periods | EXISTS | period open/close |

---

### Compliance (`compliance`)
| Tab | Status | Notes |
|-----|--------|-------|
| compliance | EXISTS | Form 8300 / FinCEN 105, AML, OFAC, KYC |

**vs QBO / NetSuite:** ScentsX is ahead — QBO has no compliance module.

---

## MISSING vs QBO Advanced + NetSuite wholesale

| Feature | QBO Advanced | NetSuite | ScentsX today |
|---|---|---|---|
| Shipping & fulfillment (pick/pack/ship, carrier labels, packing slips) | — | ✓ | MISSING |
| RMA / Return orders | Partial (Credit memo) | ✓ | MISSING — no `/api/v1/perfume/returns` route |
| Budgets (budget entry, budget vs actual) | ✓ | ✓ | MISSING |
| Commissions (salesperson commission tracking) | — | ✓ | MISSING |
| Tasks / Activities (CRM follow-ups per company/person) | ✓ | ✓ | MISSING |
| Document cabinet (file attachments per company/transaction) | ✓ | ✓ | MISSING — KYC docs in Compliance; no general cabinet |
| Users & permissions (team user mgmt within perfume workspace) | ✓ | ✓ | MISSING |

---

## PARTIAL items with file:line

| Item | File | Line | Gap |
|---|---|---|---|
| Price levels — no customer assignment UI | `apps/frontend/src/pages/perfume/PerfumeSalesPriceLevels.tsx` | 1 | Lists levels, no "assign to customer" action |
| Catalogs — missing catalog types | `apps/backend/src/perfume/catalogs.service.ts` | 1 | payment_terms, return_reasons etc. are free-text |
| Fixed assets — no depreciation | `apps/backend/src/perfume/books-assets.service.ts` | 1 | List only; no depreciation run |
| Loans — no amortization | `apps/backend/src/perfume/books-loans.service.ts` | 1 | List only; no payment schedule |
| Inventory reorder — no auto-PO | `apps/backend/src/perfume/inventory.service.ts` | 1 | Reorder list visible; no "generate PO" action |
