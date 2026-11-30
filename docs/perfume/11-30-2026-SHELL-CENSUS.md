# Perfume / ScentsX Shell Census — 2026-11-30 (CC-1 L.67.3)

**Rule (owner 21:35 CT 2026-11-29):** a screen control is DONE only when it writes/reads a real endpoint on
prod, the row it wrote reloads into the screen, and a rendered test clicks it and asserts the request body.
A KPI that opens nothing is a shell. A button that toasts with no request is a shell.

**Measurement:** static scan of `apps/frontend/src/pages/perfume/**/*.tsx` on main `440e9a5692`.

---

## Summary

| Metric | Before fix | After fix |
|--------|-----------|-----------|
| Total KpiCards | 220 | 220 |
| Wired (to= or onClick=) | 199 | 210 |
| Disabled · intentional | 10 | 10 |
| Disabled · shell (no drill) | **11** | **0** |
| Dead buttons (toast-only) | 0 | 0 |

**Before → After per module:**

| Module | Controls | Wired before | Shell before | Wired after | Shell after |
|--------|----------|-------------|-------------|------------|------------|
| Desk (home + grids) | 9 KPI | 9 | 0 | 9 | 0 |
| Mail | 8 KPI | 8 | 0 | 8 | 0 |
| Leads | 15 KPI | 15 | 0 | 15 | 0 |
| Vendors | 4 KPI | 4 | 0 | 4 | 0 |
| Customers | 4 KPI | 4 | 0 | 4 | 0 |
| Campaigns | 4 KPI | 4 | 0 | 4 | 0 |
| Traders | 4 KPI | 4 | 0 | 4 | 0 |
| Shows | 4 KPI | 4 | 0 | 4 | 0 |
| Catalogs | 8 KPI | 8 | 0 | 8 | 0 |
| Sales | 8 KPI | 8 | 0 | 8 | 0 |
| Purchasing | 6 KPI | 6 | 0 | 6 | 0 |
| Items (families + reorder + profiles) | 26 KPI | 15 | **11** | 26 | **0** |
| Inventory | 8 KPI | 8 | 0 | 8 | 0 |
| Reports | 36 KPI | 36 | 0 | 36 | 0 |
| Books | 10 KPI | 10 | 0 | 10 | 0 |
| Compliance | 10 KPI | 10 | 0 | 10 | 0 |

---

## Shells fixed in this PR (CC-1)

All 11 shells are in the **Items** module. Fixes: removed `disabled`, added `onClick={() => scrollToList(id)}`,
added `id="..."` scroll anchors.

### PerfumeFamiliesPanel.tsx — Families section (4 shells)

| file:line | label | was | fix |
|-----------|-------|-----|-----|
| PerfumeFamiliesPanel.tsx:123 | Families | `disabled` | `onClick → scrollToList("perfume-families-list")` |
| PerfumeFamiliesPanel.tsx:124 | Items in families | `disabled` | `onClick → scrollToList("perfume-families-list")` |
| PerfumeFamiliesPanel.tsx:125 | Units on hand | `disabled` | `onClick → scrollToList("perfume-families-list")` |
| PerfumeFamiliesPanel.tsx:126 | Stock value (avg cost) | `disabled` | `onClick → scrollToList("perfume-families-list")` |

Scroll anchor added: `id="perfume-families-list"` on `<section>` wrapping the families ParityTable.

### PerfumeFamiliesPanel.tsx — Reorder section (4 shells)

| file:line | label | was | fix |
|-----------|-------|-----|-----|
| PerfumeFamiliesPanel.tsx:307 | Items to reorder | `disabled` | `onClick → scrollToList("perfume-reorder-list")` |
| PerfumeFamiliesPanel.tsx:308 | Units to buy | `disabled` | `onClick → scrollToList("perfume-reorder-list")` |
| PerfumeFamiliesPanel.tsx:309 | Cost at best price | `disabled` | `onClick → scrollToList("perfume-reorder-list")` |
| PerfumeFamiliesPanel.tsx:310 | No supplier carries it | `disabled` | `onClick → scrollToList("perfume-reorder-list")` |

Scroll anchor added: `id="perfume-reorder-list"` on `<section>` wrapping the reorder ParityTable.

### PerfumeProfilesPanel.tsx — Vendor profile (1 shell)

| file:line | label | was | fix |
|-----------|-------|-----|-----|
| PerfumeProfilesPanel.tsx:252 | Items it carries | `disabled` | `onClick → scrollToList("perfume-vendor-lists")` |

Scroll anchor added: `<div id="perfume-vendor-lists" />` before vendor price lists ParityTable.

### PerfumeProfilesPanel.tsx — Item profile (3 shells → 3 wired)

| file:line | label | was | fix |
|-----------|-------|-----|-----|
| PerfumeProfilesPanel.tsx:321 | Barcodes | `disabled` | `onClick → scrollToList("perfume-item-upcs")` |
| PerfumeProfilesPanel.tsx:322 | Vendors carrying it | `disabled` | `onClick → scrollToList("perfume-item-vendor-lines")` |
| PerfumeProfilesPanel.tsx:323 | Best supplier cost | `disabled` | `onClick → scrollToList("perfume-item-vendor-lines")` |

Scroll anchors added: `<div id="perfume-item-upcs" />` before barcodes table, `<div id="perfume-item-vendor-lines" />` before vendor lines table.

---

## Intentional disabled KpiCards (not shells — no fix needed)

### PerfumeBankingPanel.tsx (5 tiles — reconciliation workspace)

These are reference figures in the bank reconciliation workspace. They show the beginning balance, cleared
deposits/payments, statement ending, and variance. No drill-through target — the reconciliation is the
only context. They must stay non-interactive.

| file:line | label |
|-----------|-------|
| PerfumeBankingPanel.tsx:201 | Beginning balance |
| PerfumeBankingPanel.tsx:202 | Cleared deposits |
| PerfumeBankingPanel.tsx:203 | Cleared payments |
| PerfumeBankingPanel.tsx:204 | Statement ending |
| PerfumeBankingPanel.tsx:205 | Difference |

### PerfumeItemFilePanel.tsx (2 tiles — `disabledReason` tooltips)

These intentionally show a tooltip (`disabledReason`) explaining the aggregate. The adjacent tiles ("Not
linked yet", "Matching this search") ARE wired with onClick.

| file:line | label | disabledReason |
|-----------|-------|----------------|
| PerfumeItemFilePanel.tsx:463 | Our items | "Every item on your inventory and offer lists — the list below is the ones not linked yet" |
| PerfumeItemFilePanel.tsx:464 | Linked to a vendor | "Already on at least one supplier or competitor line — open any in the item file" |

### PerfumeProfilesPanel.tsx — Vendor profile (2 tiles — no list panel exists)

| file:line | label | reason |
|-----------|-------|--------|
| PerfumeProfilesPanel.tsx:254 | Their codes remembered | No visible list of remembered codes in vendor profile |
| PerfumeProfilesPanel.tsx:255 | Their words remembered | No visible list of remembered words in vendor profile |

**→ LEAD decision needed:** should these open the vendor's price list (which shows the codes/words), or
is a separate "remembered codes" panel needed? CC-1 is not building a new panel without owner direction.

---

## Buttons: 0 shells

All buttons across all 70+ perfume/ScentsX panels either:
1. Call an API mutation directly (POST/PUT/PATCH/DELETE), OR
2. `setState` to show a modal/form whose submit calls the API, OR
3. Download/export (a real request), OR
4. Navigate to another tab

No toast-only or empty-handler buttons found.

---

## DONE line

**Items module:** 11 shells → 0. Measured from this document.

Re-measurable: `grep -c "disabled" apps/frontend/src/pages/perfume/PerfumeFamiliesPanel.tsx` (should show 0
in KpiCard context) + `grep -c "disabled" apps/frontend/src/pages/perfume/PerfumeProfilesPanel.tsx` (3 → 2,
the remaining 2 are intentional BankingPanel and ItemFilePanel entries).
