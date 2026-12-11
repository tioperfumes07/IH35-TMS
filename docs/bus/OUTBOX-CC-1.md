## 2026-12-11 CC-1 R103.2 MERGED — ParityTable multi-sort + per-col filter + Phone assigned/rec (PR #30549, SHA 538facf81e)

**MERGED. SHA 538facf81e. PR #30549. main updated 2026-12-11.**

FINDING: PERF-103.2-D1

DONE bar:
- ✓ ParityTable.tsx: multi-column sort (click = primary, Shift+click = add level, 1/2/3 badges), per-column filter row (text-contains / picklist), both remembered per storageKey
- ✓ PerfumeContactsView.tsx Phone column: green "assigned" badge (contact has own phone) + yellow "rec" badge (company phone_card)
- ✓ PerfumeContactsPanel.tsx + PerfumeLeadsHome.tsx: country column extracted, filterable picklist
- ✓ ParityTable.multi-sort-col-filter.test.tsx: 3/3 pass (multi-sort exact order, Mexico filter, localStorage reload)
- ✓ verify-paritytable-external-sort: guard updated + PASS (selftest + live check)
- ✓ docs/audit/VERIFY-STATIC-BASELINE.json: +verify-responsive-layout.mjs (pre-existing on main, unbaselined)

LIVE PROOF: Lead to verify — Leads list sorted Country ↑ then Company ↑ filtered Country = Mexico; Emails tab Phone column ≥1 assigned + ≥1 rec.

---

_Archive: docs/bus/archive/OUTBOX-CC-1-2026-12-11.md_
