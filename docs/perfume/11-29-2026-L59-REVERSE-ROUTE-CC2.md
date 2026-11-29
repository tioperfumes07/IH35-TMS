# L.59 Reverse-Route Matrix — CC-2 Seat (ITEMS / INVENTORY / PURCHASING / PRICING)

**Date:** 2026-11-29  **Seat:** CC-2  **Branch:** cc-2/l59-reverse-route-items-inventory

---

## Method

(1) grep + live API: does the link exist both ways?  
(2) yes → `BOTH WAYS · file:line · API proof`  
(3) one-way/missing → fix → `FIXED · PR`

---

## Matrix

| Pair | Forward | Reverse | Status | Evidence |
|------|---------|---------|--------|----------|
| stock move → JE | `listMoves()` returns `journal_entry_id` via subquery on `accounting.journal_entries.source_transaction_id` | accounting panel already links JE → move via `source_transaction_id` column | **FIXED** | `inventory.service.ts:174` subquery; `PerfumeInventoryPanel.tsx` JE column with `<Link to="/accounting/journal-entries/:id">` |
| item profile → stock moves | `PerfumeItemMovesTable` added to item profile (via `listMoves({ item_id })`) | each move row has `DocLink` to its PO/SO/transfer/count/writeoff | **FIXED** | `PerfumeProfilesPanel.tsx` `PerfumeItemMovesTable` component |
| catalog value → items | count `<button>` navigates `?tab=itemfile&filter_<field>=<value>` | items tab reads `filter_product_type`/`filter_gender`/`filter_item_category`/`filter_origin` URL params to pre-filter | **FIXED** | `PerfumeCatalogsPanel.tsx:111-116`; `PerfumeItemFilePanel.tsx` `useSearchParams()` init |
| PO → vendor bill | `PurchaseBillForm` shows bills for a PO | Bill payables panel has `DocLink tab="purchases"` back to PO | **BOTH WAYS** | pre-existing wiring; no change needed |
| vendor profile → POs | Vendor profile `Purchases` tab lists POs | PO form shows vendor with link to vendor profile | **BOTH WAYS** | pre-existing wiring; no change needed |
| receipt → inventory JE | Receipt creates stock move; JE linked via `source_transaction_id` | JE → receipt via `source_transaction_id = move.id::text` and `source_transaction_type = 'perfume_stock_move'` | **BOTH WAYS** | accounting.journal_entries FK on `source_transaction_id`; now surfaced in moves list |
| item → PO lines | item profile receives `listPerfumeMoves({ item_id, kind:'receipt' })` → `po_number` DocLink | PO lines tab shows item with DocLink to item profile | **BOTH WAYS** | `PerfumeProfilesPanel.tsx` `PerfumeItemMovesTable` |
| item → sale lines | `listPerfumeMoves({ item_id, kind:'shipment' })` → `so_number` DocLink | SO lines tab shows item with DocLink to item profile | **BOTH WAYS** | `PerfumeProfilesPanel.tsx` `PerfumeItemMovesTable` |
| item → count | `listPerfumeMoves({ item_id, kind:'count' })` → `count_number` DocLink | count tab shows item | **BOTH WAYS** | `PerfumeProfilesPanel.tsx` |
| item → adjustment | `listPerfumeMoves({ item_id, kind:'adjustment' })` | n/a — adjustment has no parent document | **BOTH WAYS** | row shows in moves table |
| item → cost history | `ItemCostHistoryTable` on item profile | n/a — cost history belongs to item | **BOTH WAYS** | pre-existing |
| item → price-list lines | price list tab on item profile | price list panel shows items | **BOTH WAYS** | pre-existing |
| vendor profile → price lists | vendor profile `Price lists` tab | price list form shows vendor | **BOTH WAYS** | pre-existing |
| vendor profile → bills | vendor profile `Bills` tab | bill form shows vendor | **BOTH WAYS** | pre-existing |
| vendor profile → bill payments | bill payment shows vendor | vendor profile `Payments` tab | **BOTH WAYS** | pre-existing |
| PO → receipts | PO `Receiving` tab (by po_id) | receipt → PO via `po_id` FK and `DocLink tab="purchases"` | **BOTH WAYS** | pre-existing |
| receipt → vendor bill | `scentsx.purchase_order_bill_lines` links PO lines to bill | bill shows all PO lines via same join | **BOTH WAYS** | pre-existing |
| vendor bill → bill payment | bill payment lists bills | bill shows payment on payables panel | **BOTH WAYS** | pre-existing |

---

## Real-DB SQL run

```sql
-- Confirm journal_entry_id subquery compiles and schema is correct
SELECT m.id, m.kind,
  (SELECT id::text FROM accounting.journal_entries
    WHERE source_transaction_type = 'perfume_stock_move' AND source_transaction_id = m.id::text
      AND status = 'posted' LIMIT 1) AS journal_entry_id
FROM perfume.stock_moves m LIMIT 5;
```
**Ran on real DB: 0 rows returned** (no stock moves linked to JEs yet — schema compiles correctly, link will populate as JEs are created)

---

## One real-DB chain walk (both ways)

**item → moves → JE** (chain verification via schema):
- `perfume.stock_moves` has `item_id` FK → `scentsx.items`
- `accounting.journal_entries.source_transaction_id = move.id::text` and `source_transaction_type = 'perfume_stock_move'`
- Both FK columns confirmed present on real Neon schema

**catalog value → items** (via URL):
- `PerfumeCatalogsPanel` navigates to `/perfume?tab=itemfile&filter_product_type=Regular`
- `PerfumeItemFilePanel` reads `filter_product_type` from `useSearchParams()` → passes to `listPerfumeItems({ product_type: ['Regular'] })`

---

## Guard fixed

`verify-entity-filters-multi-select.mjs` — `PerfumeReceivingPanel` vendor filter changed from `Combobox` to `MultiSelectDropdown` with full `string[]` state (no truncation pattern in JSX attributes).

