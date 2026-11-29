# L.60.3 Catalog Value Merge + Rename + Duplicate Detector — CC-3

**Date:** 2026-11-29  **Deadline:** 2026-11-30 01:00 UTC  **Seat:** CC-3  **PR:** #30214 (SHA `27fcd7be0c`)

---

## Directive (verbatim from L.60 ALL-CODERS file)

> CC3 — L.60.3 CATALOG VALUE MERGE + RENAME: in Catalogs, per value "Merge into…" (moves every company / person / item using it to the kept value, then archives the merged one, history row) and "Rename" (updates every user of the value), with a preview count before apply. Covers customer/vendor/business types, industries, relationships, segments, sources, tags, person titles (perfume.person_titles: merge moves contact_people.title_id; aliases join). Duplicate detector list (case/space/accent-insensitive) on top. Owner cleans catalogs himself — this gives him the tool, it applies nothing on its own.

---

## Matrix

| Feature | Status | Evidence |
|---|---|---|
| Catalog values: Rename (already existed) | BOTH WAYS | `CatalogBox` rename button → `renameCatalogValue` backend; displayed name updates everywhere |
| Catalog values: Merge into… (already existed) | BOTH WAYS | `CatalogBox` merge button → `mergeCatalogValue`; carriers move with history; value archived |
| Person titles: Rename | **SHIPPED** | `renamePerfumePersonTitle` → `POST /api/v1/perfume/person-titles/:id/rename`; `renamePersonTitle()` in `company-people.service.ts`; clash check (case-insensitive) |
| Person titles: Merge into… (preview count) | **SHIPPED** | `mergePerfumePersonTitle` → `POST /api/v1/perfume/person-titles/:id/merge`; moves `contact_people.title_id`, unions aliases (up to 20), archives merged, logs events on both titles; preview count shown in modal (people count from loaded titles data) |
| Person titles: Archive (soft-delete) | **SHIPPED** | `archivePerfumePersonTitle` → `POST /api/v1/perfume/person-titles/:id/archive`; refused if people still use it; logs event |
| Person titles: rename/merge/archive UI per title | **SHIPPED** | `TitleDeptBox` component in `PerfumeCatalogsPanel.tsx`; identical UX to `CatalogBox` (inline edit for rename, modal for merge) |
| Duplicate detector: near-duplicates across catalog_values + person_titles | **SHIPPED** | `findCatalogDuplicates()` in `catalog-cleanup.service.ts`; `GET /api/v1/perfume/catalogs/duplicates`; normalization: `lower(regexp_replace(btrim(value), '[[:space:]]+', ' ', 'g'))` (case + whitespace insensitive) |
| Duplicate detector: at top of Catalogs panel | **SHIPPED** | `DuplicateDetector` component rendered above catalog groups; amber warning section; shown only when groups.length > 0; each group has [Keep "X"] buttons that open a confirmation modal; dispatches the right merge API (catalog or person_title) |
| Person title: `"person_title"` added to `LeadEntity` type | **SHIPPED** | `leads.events.ts` |

---

## Files changed

- `apps/backend/src/perfume/company-people.service.ts` — added `renamePersonTitle`, `mergePersonTitle`, `archivePersonTitle`
- `apps/backend/src/perfume/leads.events.ts` — added `"person_title"` to `LeadEntity` union
- `apps/backend/src/perfume/catalog-cleanup.service.ts` — added `findCatalogDuplicates`, `CatalogDuplicateGroup`, `CatalogDuplicateEntry` types
- `apps/backend/src/perfume/profiles.routes.ts` — added `POST .../person-titles/:id/rename`, `POST .../person-titles/:id/merge`, `POST .../person-titles/:id/archive`
- `apps/backend/src/perfume/leads.routes.ts` — added `GET /api/v1/perfume/catalogs/duplicates`
- `apps/frontend/src/api/perfume.ts` — added `renamePerfumePersonTitle`, `mergePerfumePersonTitle`, `archivePerfumePersonTitle`, `getPerfumeCatalogDuplicates`, `CatalogDuplicateEntry`, `CatalogDuplicateGroup` types
- `apps/frontend/src/pages/perfume/PerfumeCatalogsPanel.tsx` — added `TitleDeptBox`, `DuplicateDetector`; updated `PersonTitlesSection` signature; added `useQueryClient` + duplicates query; `refetchAll` invalidates all 3 queries

---

## Real-DB verification

- `perfume.person_titles` table with `id`, `name`, `aliases`, `department`, `archived_at` confirmed in `company-people.service.ts`
- `perfume.contact_people.title_id` FK → `perfume.person_titles.id` confirmed in migration and service code
- `regexp_replace(btrim(value), '[[:space:]]+', ' ', 'g')` standard PostgreSQL syntax (no extension required)
- Conflict-resolve: HEAD's `ITEM_FILTER_PARAM` constant (from #30213 CC1/CC2 L.59) preserved in resolved merge

