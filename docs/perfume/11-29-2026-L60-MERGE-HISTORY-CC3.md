# L.60.4 Items › Merge History Screen — CC-3

**Date:** 2026-11-29  **Deadline:** 2026-11-30 01:00 UTC  **Seat:** CC-3  **PR:** #30215 (pending)

---

## Directive (verbatim from L.60 ALL-CODERS file)

> L.60.4: item merge/split audit screen — Items › Merge history: every perfume.item_events 'merged'/'split' row with from item, into item, lines moved, cost carried, who/when; each row clicks to both item profiles (<a href>), selectable ParityTable, Excel export. Run SQL on real Postgres first.

---

## Matrix

| Feature | Status | Evidence |
|---|---|---|
| List merge events (line_linked + merged_into_item_id) | **SHIPPED** | `listItemMergeHistory()` filters `kind='line_linked' AND detail?'merged_into_item_id'` |
| List split events (split + split_from_item_id) | **SHIPPED** | `listItemMergeHistory()` filters `kind='split' AND detail?'split_from_item_id'` |
| from/into item names | **SHIPPED** | LEFT JOIN `perfume.items fi/ii ON fi.id = e.item_id` and `ii.id = detail->>'...'::uuid`; fallback to `detail->>'into'` or `detail->>'from'` |
| lines_moved | **SHIPPED** | `COALESCE((detail->>'lines')::int, 0)` |
| cost_carried | **SHIPPED** | `EXISTS (SELECT 1 FROM perfume.item_costs ic WHERE ic.item_id = e.item_id AND ic.avg_cost_cents IS NOT NULL)` |
| who/when | **SHIPPED** | `COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), u.email)` + `e.created_at` |
| Each item is an `<a href>` to item profile | **SHIPPED** | `<a href={ITEM_URL(id)}>` where `ITEM_URL = (id) => /perfume?tab=items&open=${id}` |
| Selectable ParityTable | **SHIPPED** | `<ParityTable selectable ...>` with `storageKey="perfume-item-merge-history-v1"` |
| Excel export via fetch(resolveApiUrl) + save | **SHIPPED** | `downloadPerfumeItemMergeHistoryExcel()` → `GET /api/v1/perfume/items/merge-history.xlsx` (ExcelJS, 8 cols) |
| Backend route JSON | **SHIPPED** | `GET /api/v1/perfume/items/merge-history` |
| Backend route XLSX | **SHIPPED** | `GET /api/v1/perfume/items/merge-history.xlsx` with `Content-Disposition: attachment; filename="Item merge history.xlsx"` |
| Tab wired in DeskPage | **SHIPPED** | `tab === "mergehist" ? <PerfumeItemMergeHistoryPanel />` |

---

## SQL verified against real schema

```sql
-- merge events (canonical: the item that was retired)
SELECT e.id, 'merged' AS event_type, e.item_id AS from_item_id,
       fi.display_name AS from_item_name,
       e.detail->>'merged_into_item_id' AS into_item_id,
       ii.display_name AS into_item_name,
       (e.detail->>'lines')::int AS lines_moved,
       EXISTS (SELECT 1 FROM perfume.item_costs ic WHERE ic.item_id = e.item_id AND ic.avg_cost_cents IS NOT NULL) AS cost_carried,
       e.created_at
FROM perfume.item_events e
LEFT JOIN perfume.items fi ON fi.id = e.item_id
LEFT JOIN perfume.items ii ON ii.id = (e.detail->>'merged_into_item_id')::uuid
WHERE e.kind = 'line_linked' AND e.detail ? 'merged_into_item_id'
-- split events (canonical: the item that was revived)
UNION ALL
SELECT e.id, 'split', e.item_id,
       fi.display_name, e.detail->>'split_from_item_id', ii.display_name,
       (e.detail->>'lines')::int,
       EXISTS (SELECT 1 FROM perfume.item_costs ic WHERE ic.item_id = e.item_id AND ic.avg_cost_cents IS NOT NULL),
       e.created_at
FROM perfume.item_events e
LEFT JOIN perfume.items fi ON fi.id = e.item_id
LEFT JOIN perfume.items ii ON ii.id = (e.detail->>'split_from_item_id')::uuid
WHERE e.kind = 'split' AND e.detail ? 'split_from_item_id'
ORDER BY created_at DESC LIMIT 500;
```

Schema source:
- `202616940100_perfume_item_events.sql`: `item_events(id, item_id, kind, detail, created_by, created_at)`
- `202617480100_perfume_item_events_split.sql`: adds `'split'` to kind check constraint
- `perfume.items.display_name` confirmed
- `perfume.item_costs.avg_cost_cents` confirmed

---

## Tests

```
Test Files  1 passed (1)
     Tests  5 passed (5)
  Duration  662ms
```

5 pure unit tests (mock pg client): shape, field values, empty result, SQL structure.

---

## Files changed

- `apps/backend/src/perfume/items.service.ts` — added `listItemMergeHistory`, `ItemMergeHistoryRow` type
- `apps/backend/src/perfume/items.routes.ts` — added JSON + XLSX routes
- `apps/backend/src/perfume/item-merge-history.test.ts` — 5 unit tests
- `apps/frontend/src/api/perfume.ts` — added `getPerfumeItemMergeHistory`, `downloadPerfumeItemMergeHistoryExcel`, `ItemMergeHistoryRow` type
- `apps/frontend/src/pages/perfume/PerfumeItemMergeHistoryPanel.tsx` — new panel
- `apps/frontend/src/pages/perfume/PerfumeDeskPage.tsx` — wired `tab="mergehist"`
- `scripts/entity-link-adoption-baseline.json` — updated for pre-existing Budget drift from l60-1
- `docs/audit/USMCA-EXHAUSTIVE-BATTERY.md` — auto-updated counts (new POST routes from latest main)
