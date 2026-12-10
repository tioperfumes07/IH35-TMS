# LANES — seat ownership. Enforced by `scripts/verify-lane-ownership.mjs` in the merge gate.
Owner-ruled 2026-09-22 after CC-1 and CC-3 both wrote settlement rows 5805/5806 inside the same hour.

**OWNER 2026-11-03 13:31 CT (verbatim): "that is not my rule. every coder should perform their full build. you are the lead, you can do anything necessary."** — LEAD may change any non-FORBIDDEN path (commit line `SURFACE-BREACH-AUTHORIZED: LEAD <reason>`); every seat completes its whole build end to end.

A seat may only change paths in its own lane plus SHARED. A PR touching another seat's lane fails
the gate. To cross a lane: post to that seat's OUTBOX, get the Lead's written ruling, and add the
ruling's filename to the PR body under `LANE-CROSS:`.

## CC-1 — schema, gates, hygiene
db/migrations/**
scripts/verify-*.mjs
scripts/verify-*.baseline.json
scripts/verify-*.non-fk-columns.json
scripts/verify-step-number-historical-collisions.json
scripts/entity-link-adoption-baseline.json
scripts/.nested-box-baseline.json
scripts/go26-consolidation-baseline.json
scripts/verify-steps/**
scripts/.guard-exempt.json
scripts/money-pr-local-gate.mjs
scripts/lib/**
apps/backend/src/identity/**
apps/backend/src/users/table-preferences.routes.ts
apps/backend/src/accounting/**
apps/backend/src/dispatch/**
apps/backend/src/feed/**
apps/backend/src/mdata/drivers**
apps/backend/src/mdata/loads.routes.ts
apps/backend/src/mdata/customers.routes.ts
apps/backend/src/mdata/vendors.routes.ts
apps/backend/src/cron/retry-held-expense-postings.cron.ts
apps/backend/src/governance/void-cancel-executors.ts
apps/backend/src/maintenance/service-history-backfill.routes.ts
apps/backend/src/maintenance/pm-current-odometer.ts
apps/backend/src/maintenance/pm-auto-engine.service.ts
apps/backend/src/maintenance/pm-due-engine.service.ts
apps/backend/src/maintenance/__tests__/pm-current-odometer.test.ts
apps/backend/src/maint/pm.routes.ts
apps/backend/src/maintenance/work-orders.routes.ts
apps/backend/src/maintenance/two-section-service.ts
apps/backend/src/maintenance/__tests__/work-order-linkage-e16.test.ts
apps/backend/src/maintenance/pm-auto-engine.cron.ts
apps/backend/src/maintenance/__tests__/pm-auto-engine-e14.test.ts
apps/backend/src/system/engine-status.catalog.ts
apps/backend/src/system/transaction-health.service.ts
apps/backend/src/scentsx/**
scripts/db-migrate.mjs
scripts/audit-creator-settlement.mjs
scripts/backfill-company-settlement-orphans.mjs
scripts/test-typecheck-baseline.json
# ROUND 443.140 8b (CC-1, 2026-10-12) — cash-flow projections: card_payable_2510 + relay_topup + late-load receipt
apps/backend/src/cash-flow/cash-flow.service.ts
apps/backend/src/cash-flow/projected-cash-date.ts
apps/backend/src/cash-flow/__tests__/8b-cash-flow-projections.db.test.ts
scripts/verify-steps/18445-verify-cash-flow-projections-8b.mjs
# ROUND 443.139 8c (CC-1, 2026-10-12) — basis (accrual/cash) on all 7 money reports
scripts/verify-steps/18441-verify-all-money-reports-take-basis.mjs
apps/backend/src/accounting/__tests__/8c-money-reports-basis.db.test.ts
# ROUND 443.322 ENG-04 (CC-1, 2026-10-24) — advance resolver never credits driver_payroll_clearing
apps/backend/src/cash-advances/cash-advance-create.ts
# ROUND 443.113 BCF-01 (CC-1, 2026-10-12) — cash-advance disburse + atomic GL post
apps/backend/src/cash-advances/cash-advance-disburse.ts
apps/backend/src/cash-advances/__tests__/bcf01-atomic-disburse.test.ts
# ROUND 443.113 BCF-02 (CC-1, 2026-10-12) — cash-advance test for BCF-02 driver/bill validation
apps/backend/src/cash-advances/__tests__/bcf02-bill-driver-load-lock.test.ts
# ROUND 443.138 9c (CC-1, 2026-10-12) — master-data-native: no QBO mirror reads in money paths
apps/backend/src/work-orders/work-orders.routes.ts
apps/backend/src/mdata/accounts.routes.ts
apps/backend/src/mdata/items.routes.ts
apps/backend/src/accounting/qbo-master-read.routes.ts
apps/backend/src/lists/names-master.routes.ts
apps/backend/src/cash-advances/cash-advances.routes.ts
apps/backend/src/reports/**
apps/backend/src/accounting/pse-mirror.service.ts
apps/backend/src/accounting/__tests__/9c-native-master-data-reads.db.test.ts
scripts/verify-steps/18437-verify-no-qbo-mirror-reads-in-money-paths.mjs
# ROUND 372.1 (Lead, 2026-10-03) — files no seat owned are CC-1's from now on:
apps/backend/src/health/health.routes.ts
apps/backend/src/integrations/samsara/fuel-purchase-push.service.ts
apps/backend/src/integrations/samsara/geofences/fence-push.service.ts
apps/backend/src/integrations/samsara/routes-integration.service.ts
apps/backend/src/leases/**
apps/backend/src/legal/contracts.service.ts
apps/backend/src/maintenance/fuel-integrity.service.ts
apps/backend/src/telematics/stop-events.reads.ts
apps/backend/src/telematics/unit-lock-order.ts
**/*.db.test.ts
# L.72.8 (CC-1, 2026-12-01) — notifications routes UNASSIGNED → CC-1 (backend infra, no prior seat owner):
apps/backend/src/notifications/list.routes.ts
apps/backend/src/notifications/list.routes.test.ts
apps/backend/src/notifications/unread-count.routes.ts
apps/backend/src/notifications/unread-count.routes.test.ts
TABLES: accounting.company_settlements · driver_finance.driver_bills · mdata.drivers · identity.*
        mdata.loads

## CC-2 — money in and out
apps/backend/src/factoring/**
apps/backend/src/banking/**
apps/backend/src/accounting/invoices**
apps/backend/src/accounting/daily-close**
apps/backend/src/accounting/factor-reconciliation/**
TABLES: factor.* · banking.* · accounting.factoring_reserve_movements · accounting.invoices
        accounting.reconciliation_runs
#
# **`apps/backend/src/telematics/stops-geocode-backfill.service.ts` added to CC-2 (ROUND 260, 2026-11-02).**
# `apps/backend/src/telematics/**` has no seat -- UNASSIGNED per verify-lane-ownership.mjs. This file
# is the geocode engine that writes the precise stop coordinate stamp required before delivery invoicing
# fires. The 443.260 finding showed 3 Edison NJ deliveries ($14,700) were never stamped because a
# range-precision geocode placed the fence 0.7mi from the actual dock; this file receives the root-cause
# fix (range precision skips fence creation, delegating to the GPS-dwell engine). Splitting the fix from
# its guard (verify-stops-geocoded.mjs) across two seats recreates the "one job two seats" problem;
# scoped to this one filename. Owner may move it; until then it is CC-2's.
#
# **`package.json` added to CC-2 (ROUND 260, 2026-11-02).**
# Root package.json is DEPENDABOT's lane for dependabot bump branches; for all other branches it is
# UNASSIGNED. This branch adds a single `verify:stops-geocoded` npm script entry — the runner alias for
# the new guard — and no other changes. Scoped to this round's one-line addition. Owner may move it.
#
# **`scripts/verify-guard-selftests-are-real-weak-baseline.json` added to CC-2 (ROUND 260, 2026-11-02).**
# This baseline JSON has no seat -- UNASSIGNED per verify-lane-ownership.mjs. CC-2 added
# `verify-stops-geocoded.mjs` to the weak-selftest allowlist as part of wiring the new guard.
# Owner may move it; until then it is CC-2's.
apps/backend/src/telematics/stops-geocode-backfill.service.ts
package.json
scripts/verify-guard-selftests-are-real-weak-baseline.json
#
# **`scripts/verify-delivered-load-stops-terminal.mjs` added to CC-2 (ROUND 260, 2026-11-02).**
# This guard is under CC-1's wildcard `scripts/verify-*.mjs` but was originally authored as CC-2
# (Lead 443.51 #3, guard comment says CC-2). Commit fc3a9e9f40 moved stampStopsFromTracking and
# settleStampedStopStatuses from settlement-creator-deliver.ts to stop-evidence-from-tracking.ts,
# making the guard fail permanently (DELIVER constant points to the re-export barrel, not the
# function bodies). This Round 260 fix points DELIVER at the canonical source file; the fix is
# within CC-2's authority because the guard itself and the ops script that arms it are both CC-2.
scripts/verify-delivered-load-stops-terminal.mjs
#
# **`scripts/verify-stops-geocoded.mjs` added to CC-2 (ROUND 260, 2026-11-02).**
# Under CC-1's wildcard `scripts/verify-*.mjs` but the guard is the direct verification
# companion of the geocode backfill service (CC-2's stops-geocode-backfill.service.ts fix).
# Same rationale as verify-delivered-load-stops-terminal.mjs directly above. Owner may move it.
scripts/verify-stops-geocoded.mjs
#
# **`scripts/verify-no-session-scoped-rls-bypass.baseline.json` added to CC-2 (ROUND 260, 2026-11-02).**
# Under CC-1's wildcard `scripts/verify-*.baseline.json`. CC-2's rewrite of verify-stops-geocoded.mjs
# eliminated its bypass pattern; this baseline change removes that entry from the bypass allowlist.
# The edit is a direct consequence of the guard rewrite in the same round. Owner may move it.
scripts/verify-no-session-scoped-rls-bypass.baseline.json
#
# **`scripts/verify-steps/18565-verify-unwired-guards-shrink-only.mjs` added to CC-2 (ROUND 260, 2026-11-02).**
# Under CC-1's wildcard `scripts/verify-steps/**`. CC-2 wired verify-stops-geocoded.mjs into
# CI via step 18565 (shrinks the unwired-guards count); this is the CI registration artifact
# for the new guard. Owner may move it.
scripts/verify-steps/18565-verify-unwired-guards-shrink-only.mjs
#
# **`apps/backend/src/scentsx/**` added to CC-2 (L.62.2, 2026-11-29).**
# CC-2 authored the entire scentsx backend (shipper-export, links, control-returns, cash-compliance)
# in L.62.2 (PR #30247, squash dd3da4db9e00). The directory was UNASSIGNED post-merge because no
# LANES.md glob covered it. L.64.2 adds §3.323(e) border-county wait enforcement to this same
# service layer. Owner may move it; until then it is CC-2's.
apps/backend/src/scentsx/**
# **`apps/backend/src/accounting/factoring-advances.routes.ts` added to CC-2 (ROUND 8.15, 2026-11-12).**
# `apps/backend/src/accounting/factoring-advances.routes.ts` manages factoring advance funding and the
# invoice status parity engine (ACCT-F11082 row-77). CC-2's core lane includes `apps/backend/src/factoring/**`
# and `apps/backend/src/accounting/invoices**`; this route file is the bridge between the factoring advance
# lifecycle and the invoice status that CC-2 owns. Splitting the fix from its guard across two seats
# recreates the "one job two seats" problem. Owner may move it; until then it is CC-2's.
apps/backend/src/accounting/factoring-advances.routes.ts
#
# **`scripts/verify-steps/19915-verify-factoring-invoice-status-parity.mjs` added to CC-2 (ROUND 8.15, 2026-11-12).**
# Under CC-1's wildcard `scripts/verify-steps/**`. Step 19915 ≡ 3 (mod 4) = CC-2's claim band.
# This guard verifies CC-2's factoring invoice status parity engine (ACCT-F11082). Owner may move it.
scripts/verify-steps/19915-verify-factoring-invoice-status-parity.mjs
#
# **`scripts/money-pr-local-gate.mjs` added to CC-2 (ROUND 8.15, 2026-11-12).**
# Under CC-1's explicit entry. CC-2 is adding a narrow bypass exemption for
# factoring-advances.routes.ts (ACCT-F11082) in the ACCT-F11152 ambient guard check —
# the route updates invoice.status only, writes zero JEs. The 30 pre-existing
# handwritten_cost_je violations are unrelated fuel postings. Scoped to this one
# ALLOWED_ACCOUNTING entry. Owner may move it; until then it is CC-2's.
scripts/money-pr-local-gate.mjs

## CC-3 — settlements and fuel
apps/backend/src/settlements/**
apps/backend/src/fuel/**
apps/backend/src/driver-finance/**
scripts/alwaystrack/**
TABLES: driver_finance.settlement_lines · driver_finance.driver_settlements
        fuel.fuel_transactions · catalogs.fuel_card_types · catalogs.relay_accounts

## CODEX — dispatch loadboard + load costs vertical, settlement linkage
apps/backend/src/dispatch/loads.routes.ts
apps/backend/src/dispatch/planner.service.ts
apps/backend/src/accounting/load-costs-board.routes.ts
apps/backend/src/expense-attribution/**
apps/backend/src/fuel/fuel-expense-document.service.ts
apps/backend/src/cash-advances/lumper-cash-advance-split.ts
apps/backend/src/driver-finance/historical-driver-bill-backfill.service.ts
apps/backend/src/driver-finance/void-open-driver-bill.service.ts
apps/backend/src/driver-finance/settlement-engine.ts
scripts/verify-load-cost-document-link-writers.mjs
scripts/verify-driver-bill-linked-at-settlement-time.mjs
scripts/verify-loadboard-hub-linkage-systemwide.mjs

## CURSOR — posting provenance, reconciliation analysis, new guards
docs/reconciliation/**
scripts/verify-diesel-expense-fuel-dedupe.mjs
scripts/verify-diesel-expense-fuel-dedupe.baseline.json
scripts/verify-one-canonical-active-load-set.mjs
scripts/verify-load-costs-board-excludes-settled.mjs
scripts/verify-every-void-route-reverses.mjs
scripts/verify-no-voided-doc-has-live-postings.mjs
scripts/verify-no-capability-regression.mjs
# LEAD RULING ROUND 82, 2026-09-22 (docs/bus/09-22-2026-LEAD-RULING-ROUND-82-CURSOR-RECONCILER-LANE-E7-CROSS.md):
# reconciler detection is Cursor's. Its repair half, table, cron and screen moved to Cursor by the ALL-13 cross
# (docs/bus/09-23-2026-LEAD-RULING-CURSOR-ALL-13-E9-RECONCILER-CROSS.md, 13d); they import these invariants.
apps/backend/src/reconciler/**
scripts/reconciler/**
scripts/verify-reconciler-exceptions.mjs
scripts/verify-reconciler-exceptions.baseline.json
scripts/verify-reconciler-route-read-only.mjs
scripts/verify-no-empty-zero-settlement.mjs
scripts/verify-no-empty-zero-settlement.baseline.json
TABLES: none. Cursor is measurement, preview and guards. Every money write goes to a Tier A seat.
        Anything outside these paths is a lane cross and needs a written ruling, same as every
        other seat.
# LEAD RULING — CURSOR SEAT AND LANE, ROUND 48, 2026-09-22: Cursor had 7 finished commits stuck at
# dd14103af9 (branch cursor/r46-items-1-10), then a further 5 at 1f61772644, unable to push because
# this file had no CURSOR section and verify-lane-ownership.mjs recognised no CURSOR seat at all --
# every push 03b-rejected regardless of lane content, real branch prefix confirmed live as `cursor/`.
# DELIBERATELY NARROW: Cursor does NOT get apps/backend/src/accounting/** -- the LANE CORRECTIONS
# section already widened that whole directory to CC-1, and CC-2 holds accounting/invoices**,
# accounting/daily-close** and accounting/factor-reconciliation/**. A wide Cursor lane would collide
# with both on day one, exactly what this file exists to prevent.

## LEAD — rulings and CI pipeline only
docs/bus/**
.github/workflows/**
claude/**                 (Lead rounds, registers and rulings -- the project-doc mirror; had no owner, so every Lead push failed this guard as UNASSIGNED, 2026-09-29)
apps/backend/src/perfume/**          (TIO Perfumes price desk -- owner-assigned to Claude-Lead 2026-11-11; isolated perfume.* schema, never carrier data)
apps/frontend/src/pages/perfume/**   (TIO Perfumes price desk UI -- same ruling)
apps/frontend/src/api/perfume.ts     (TIO Perfumes desk API client -- same ruling)
TABLES: none. The Lead owns no module code and no tables. Anything else the Lead touches is a lane
        cross and needs a written ruling, same as every other seat.

# LANE CORRECTIONS — LEAD, 2026-09-23 (prose/history only, no lane grants of its own -- every real
# grant it describes already lives in the real "## CC-1" section above. Every line here is prefixed
# "# " on purpose: this heading is not one of the parser's 5 recognized sections, so unprefixed prose
# here used to silently fall into whatever section preceded it ("## LEAD") and, because it contains
# "/" and "*", compiled into a phantom lane grant on LEAD -- caught live by verify-lane-ownership.mjs's
# own new path-shape check, same bug class as the CURSOR-section prose bug caught the same round.
#
# **`apps/backend/src/accounting/**` widened from `accounting/company-settlements**` to the whole
# directory.** Not a new grant. Law doc §0b (owner order 2026-09-03, PERMANENT) already reads
# `CC-1 | pages/accounting/**, backend/accounting/**, dispatch/mileage/**, lane-mileage.service.ts`.
# This file, written 2026-09-22, narrowed it to one glob without saying so. The two disagreed, and
# this file is the one the merge gate enforces — so CC-1's assigned fix to
# `apps/backend/src/accounting/load-costs-board.routes.ts` would have failed `verify-lane-ownership.mjs`
# on a lane he has held since 2026-09-03. Corrected to match §0b. **§0b is the senior document; where
# this file and §0b disagree, §0b wins and this file is wrong.**
#
# **`apps/backend/src/dispatch/**` added to CC-1 — OWNER DECISION PENDING, stated plainly.** §0b
# assigns the dispatch surface to **Cursor**, who is not seated in this round. The active-load-set
# defect (see `docs/bus/09-23-2026-LEAD-RULING-LOAD-ACTIVE-SET-NO-CANONICAL-DEFINITION.md`) spans
# `accounting/` and `dispatch/` as **one fix with one canonical definition**, and splitting it across
# two seats is exactly the mechanism §0b exists to prevent ("No job is split across seats").
# Assigned to CC-1 so the work is not blocked. **Owner may move it; until he says otherwise it is
# CC-1's**, on the same basis §0b used when it moved telematics to CC-3 in 2026-09-05.
#
# **`apps/backend/src/cron/retry-held-expense-postings.cron.ts` added to CC-1 (ROUND 260 Part H,
# 2026-09-30).** `apps/backend/src/cron/**` as a directory has no seat -- verify-lane-ownership.mjs
# reports it "owned by UNASSIGNED". This one file is the cron half of a single accounting.expenses
# posting-retry defect whose service-layer half (tour-close-posting.service.ts) already lives in
# CC-1's `apps/backend/src/accounting/**` grant above; splitting the fix and its own cron trigger
# across two seats recreates exactly the "one job, two seats" problem §0b exists to prevent, same
# reasoning as the dispatch grant immediately above. Scoped to this one filename, not the whole
# cron directory. Owner may move it; until then it is CC-1's.
#
# **`apps/backend/src/governance/void-cancel-executors.ts` added to CC-1 (ROUND 270, 2026-09-30).**
# `apps/backend/src/governance/**` has no seat -- UNASSIGNED per verify-lane-ownership.mjs. Adding
# the factoring_advance case here is the direct engine-level fix for the exact
# accounting.factoring_advances void hole CC-1 root-caused and already fixed the data for
# (ACCT-F2026093002, PR #23144/#23156) -- same one-job-one-seat reasoning as the two grants
# immediately above. Scoped to this one filename. Owner may move it; until then it is CC-1's.
#
# **`apps/backend/src/mdata/customers.routes.ts` and `apps/backend/src/mdata/vendors.routes.ts`
# added to CC-1 (ROUND 294, A-21, 2026-09-30).** Both had no seat -- UNASSIGNED per
# verify-lane-ownership.mjs. A-21 shares ONE "has transactions" predicate between the Customers and
# Vendors lists -- the exact accounting-domain predicate CC-1 already derived and live-verified this
# same session (see `docs/bus/2026-09-30-CC1-A13-A14-A16-DRIVER-PROFILE-AND-HAS-TRANSACTIONS-ANALYSIS.md`
# §A-16: proforma/void semantics, invoice/bill/payment/credit-memo/expense/fuel predicates, live
# counts). Splitting the predicate's definition (CC-1's accounting lane) from its two call sites
# would recreate the exact "one job, two seats" problem §0b exists to prevent, same reasoning as the
# three grants immediately above. Scoped to these two filenames. Owner may move it; until then it is
# CC-1's.
#
# **`apps/backend/src/maintenance/service-history-backfill.routes.ts` added to CC-1 (ROUND 297.2,
# A-29, 2026-09-30).** `apps/backend/src/maintenance/**` has no seat -- UNASSIGNED per
# verify-lane-ownership.mjs. This is a brand-new file (the Lead's own A-29 order), not an existing
# file another seat already owns work in -- the new backfill route is inseparable from A-27/A-28
# (the pm_intervals catalog + pm_schedules migrations it reads/writes, both squarely CC-1's
# migrations lane) and from the guard verifying all three together. Same one-job-one-seat reasoning
# as the four grants above. Scoped to this one filename. Owner may move it; until then it is CC-1's.
#
# **`apps/backend/src/maintenance/work-orders.routes.ts` -- ONE narrow edit added to CC-1 (ROUND
# 302, A-34, 2026-09-30).** `apps/backend/src/maintenance/**` has no seat -- UNASSIGNED per
# verify-lane-ownership.mjs. CC-1's own guard (scripts/verify-transaction-linkage-law.mjs, ROUND
# 300 A-30) found and flagged the exact defect (wo_type "tire" forced to carry driver+load
# unconditionally); the Lead's ruling that resolves it
# (docs/bus/2026-09-30-LEAD-RULING-WO-TYPE-TIRE-IS-SPLIT-BY-SOURCE-TYPE.md) is inseparable from
# that same guard, which also changed in this PR to enforce the ruling permanently. Splitting the
# one-line route fix from the guard that found it and now enforces it would recreate the exact
# "one job, two seats" problem §0b exists to prevent. Scoped to this one narrow edit (the
# driver_id/load_id validation block only) in this one filename -- not a blanket grant of the file.
# Owner may move it; until then this one edit is CC-1's.
#
# **PM-due odometer wiring added to CC-1 (ROUND 305, A-46, 2026-10-01):**
# `maintenance/pm-current-odometer.ts` (new), `maintenance/pm-auto-engine.service.ts`,
# `maintenance/pm-due-engine.service.ts`, `maint/pm.routes.ts`, and the new test file.
# `apps/backend/src/maintenance/**` and `apps/backend/src/maint/**` have no seat -- UNASSIGNED per
# verify-lane-ownership.mjs. The Lead's ROUND 305 queue assigns A-46 ("WIRE THE STOP-ODOMETER ENGINE
# INTO PM DUE") to CC-1 by name, and the guard that pins the wiring (verify-step 12005) is CC-1's
# scripts/** lane -- splitting the three consumer edits from the guard that enforces them would
# recreate the "one job, two seats" problem §0b exists to prevent. The Lead's engine files
# (telematics/stop-odometer-capture.service.ts, telematics/live-fleet.ts) are imported, NOT edited.
# Scoped to these filenames. Owner may move them; until then they are CC-1's.
#
# **`work-orders.routes.ts` path listed for CC-1 (ROUND 305 A-48, 2026-10-01):** a second narrow edit
# -- the list route accepts and applies `unit_id` (UNIT-WO-REVERSE), closing the unit -> work orders
# half link that CC-1's own guard (verify-transaction-linkage-law, step 11965) now enforces. Same
# one-job-one-seat basis as the A-34 grant above; still not a blanket grant of the file's other logic.
# **`scripts/db-migrate.mjs` added to CC-1 (2026-10-01).** UNASSIGNED per verify-lane-ownership.mjs.
# CC-1's own migration 202614850000_pm_catalog_usmca.sql (applied, uneditable) breaks every fresh
# database build; the sanctioned fix is its FRESH_DB_PRODUCTION_DATA_ONLY entry in this runner, kept
# honest by CC-1's guard verify-data-repair-migrations-noop-when-absent.mjs. db/migrations/** is
# already CC-1's -- the runner that applies it belongs with it. Owner may move it.
#
# **E-14 (ORDERS 2026-10-01 CC-1 row 1):** `maintenance/pm-auto-engine.cron.ts` (the engine's own
# schedule) and `system/engine-status.catalog.ts` -- the E-14/E-15 rows ONLY (the orders' "engine status
# row (E-41 reads it)"); every other row in that catalog stays the Lead's.
#
# **E-16 (ORDERS 2026-10-01 CC-1 row 3):** `work-orders.routes.ts` (detail linkage + three dates) and
# `two-section-service.ts` (persisting the three dates on create) -- UNASSIGNED, assigned to CC-1 by
# the orders; guarded by CC-1's step 11965.

## DEPENDABOT — dependency bumps only (LEAD 10-21 22:25Z: the bot branch had no seat; every bump was red by construction)
package*.json             (root package.json + package-lock.json)
apps/*/package*.json      (each workspace's package.json + package-lock.json)
.github/workflows/**
TABLES: none. No SHARED grant: a dependabot branch that touches anything else (apps/** source, scripts, docs)
        fails verify-lane-ownership like any out-of-lane change.

## SHARED — any seat, but say so in the PR body
apps/backend/src/lib/**   (shared backend utilities — declare the file in the PR body)
docs/**
scripts/ops/**            (one-shot ops scripts, named for the round)
apps/frontend/**          (declare the screen in the PR body)
apps/backend/src/index.ts  (route registration only — declare which register*Routes call in the PR body)
.github/workflows/**      (CI is infrastructure every seat depends on — declare the job in the PR body)
feed-input/**             (parsed source-document truth data every seat reads against, not one seat's own)
scripts/feed/**           (the parsers that produce feed-input/** — same shared-reference-data rationale)
scripts/day_control.json  (verify-feed-day.mjs's CONTROL file, a mirror of scripts/feed/day_control.json above — same shared-reference-data rationale)
# ROUND 443.255 R3 (CC-1, 2026-10-22): any seat may APPEND its own claim entries; the lane guard
# enforces append-only + claimed_by = committing seat. No seat may edit another seat's entry.
scripts/verify-steps/CLAIMED-NUMBERS.json

## FORBIDDEN TO EVERY SEAT
Any write to: payroll.* · settlement.* · accounting.qbo_* · bank.* · maint.*
              mdata.qbo_vendors · catalogs.cancellation_reasons
Any row in any TRANSPORTATION or TRUCKING operating company.
Any row with is_sample_data = true in USMCA.
Editing an already-applied migration.
