import { driverBillHasActiveSettlement, liveDriverBill, liveExpense, liveSettlement, notVoided } from "./live-document-predicates.sql.js";
import { loadServiceTrailerLateralSql, loadServiceTrailerNumberSql } from "../dispatch/load-service.js";
import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import { z } from "zod";
import { countUncategorizedTransactions } from "../banking/pending-categorization.js";
import { companyQuerySchema, currentAuthUser, validationError, withCompanyScope } from "./shared.js";
import { canonicalLoadCostsOpenClause } from "../dispatch/canonical-active-load-set.js";
import { LOAD_COST_DOCUMENTS_CTE } from "./load-costs-live-documents.sql.js";
import { loadCostRollupLateral } from "./load-cost-rollup.sql.js";
import { wizardChargesLeftJoin } from "./load-wizard-charges.sql.js";
import { LEDGER_POSTING_COUNTS_SQL } from "./ledger-membership.js";

import { queryBoolean } from "../lib/query-boolean.js";
/** TAB-COMPLETION-STANDARD A — twelve hubs, both-way or explicit N/A. Silence is a defect. */
export const LOAD_COSTS_HUB_LINKAGE = {
  1: { hub: "org.companies", via: "operating_company_id on loads, expenses, bills, driver_bills", reverse: "company-scoped lists" },
  2: { hub: "identity.users", via: "created_by / actor on expense and bill rows when present", reverse: "user activity / audit" },
  3: { hub: "mdata.drivers", via: "load.assigned_primary_driver_id; expense.driver_uuid; bill.driver_id", reverse: "driver profile costs / bills" },
  4: { hub: "mdata.units", via: "load.assigned_unit_id", reverse: "unit profile loads" },
  5: { hub: "mdata.loads", via: "load_id on expenses, bill_lines, driver_bills — the board key", reverse: "this board and load Costs tab" },
  6: { hub: "catalogs.accounts", via: "expense and bill line GL account when coded", reverse: "GL / account register" },
  7: { hub: "mdata.customers", via: "load.customer_id", reverse: "customer loads" },
  8: { hub: "maintenance.work_orders", via: "same-load linked_work_order_uuid on the expense or bill; only direct trip repairs enter R&M", reverse: "work order financial links and load Costs board" },
  9: { hub: "mdata.vendors", via: "expense.vendor_id and bills.vendor_id", reverse: "vendor bills / expenses" },
  10: { hub: "accounting.journal_entries", via: "posting on the expense or bill, never a parallel ledger", reverse: "JE source links" },
  11: { hub: "docs.files", via: "receipts / attachments on the expense or bill", reverse: "Docs module by source id" },
  12: { hub: "mdata.equipment", via: "dispatch.load_assignment_history.new_trailer_id, most recent row (mdata.loads has no trailer_id column)", reverse: "equipment / trailer loads" },
} as const;

/**
 * The board's one statement, exported so the SQL can be EXPLAINed / unit-tested verbatim. $1 = operating_company_id.
 * `showVoided` is the request's show_voided; the shared canonicalLoadCostsOpenClause is mounted inside the statement.
 *
 * ACCT-F11062: `board_loads` applies that predicate FIRST (MATERIALIZED), so every per-load lateral below (revenue
 * rollup, wizard charges, trailer, stops) runs for the loads the board actually shows -- measured 11-03: 13 rows --
 * instead of all 194 live USMCA loads that the anti-joins used to discard only after the laterals had run.
 */
export function buildLoadCostsBoardSql(sortSql: string, showVoided: boolean): string {
  return `WITH ${LOAD_COST_DOCUMENTS_CTE},
         board_loads AS MATERIALIZED (
           SELECT l.* FROM mdata.loads l
            WHERE l.operating_company_id=$1::uuid
              AND ${canonicalLoadCostsOpenClause("l", showVoided)}
         ),
         -- 443.257-C: set-based driver gross pay (replaces per-row subquery inside lateral)
         driver_gross_pay AS (
           SELECT db.load_id,
                  COALESCE(SUM(db.gross_amount_cents), 0)::bigint AS driver_pay_cents
             FROM driver_finance.driver_bills db
            WHERE db.operating_company_id = $1::uuid
              AND db.load_id IS NOT NULL
              AND ${liveDriverBill("db")}
            GROUP BY db.load_id
         ),
         -- 443.257-C: fuel fills from fuel.fuel_transactions (all fills, incl. unposted)
         fuel_fills AS (
           SELECT ft.load_id,
                  ROUND(COALESCE(SUM(ft.total_cost), 0) * 100)::bigint AS fuel_fills_total_cents,
                  COUNT(*)::int AS fuel_fills_count
             FROM fuel.fuel_transactions ft
            WHERE ft.operating_company_id = $1::uuid
              AND ${notVoided("ft")} AND ft.load_id IS NOT NULL
            GROUP BY ft.load_id
         ),
         fuel_posted_by_txid AS (
           SELECT e.load_id,
                  COALESCE(SUM(e.total_amount_cents), 0)::bigint AS fuel_posted_cents
             FROM accounting.expenses e
            WHERE e.operating_company_id = $1::uuid
              AND e.source_fuel_transaction_id IS NOT NULL AND e.load_id IS NOT NULL
              AND ${liveExpense("e")}
            GROUP BY e.load_id
         ),
         expense_costs AS (
           SELECT load_id, COALESCE(SUM(amount_cents),0)::bigint AS expense_cents,
                  COUNT(DISTINCT document_id)::int AS expense_count
             FROM cost_documents WHERE kind='expense' AND load_id IS NOT NULL
            GROUP BY load_id
         ), bill_costs AS (
           SELECT load_id, COALESCE(SUM(amount_cents),0)::bigint AS bill_cents,
                  COUNT(DISTINCT document_id)::int AS bill_count,
                  COUNT(DISTINCT document_id) FILTER (WHERE unpaid)::int AS unpaid_bill_count
             FROM cost_documents WHERE kind='bill' AND load_id IS NOT NULL
            GROUP BY load_id
         -- LOAD-COSTS-COMPLETE item (3): owner's exact board-column list breaks "Costs" into
         -- Late Fee / Lumper / Fuel / R&M Exp (already computed below, own WO-linkage mechanism) /
         -- Other. RECONCILED with Cursor-load-costs-board-columns (#20360, merged same day): both
         -- lanes built this bucketing independently -- Cursor's landed first and used the REAL
         -- canonical taxonomy (accounting.line_category_load_required: def/detention_paid/diesel/
         -- lumper/over_road_other/parking/roadside_repair/scale/toll, already populated directly on
         -- expense_lines.line_category / bill_lines.line_category), strictly better than this
         -- file's own first draft (a catalogs.accounts.account_name ILIKE match, the same fallback
         -- convention LoadDetailCostsTab.tsx's Fuel-advance feature uses when no canonical category
         -- exists -- it does here, so the fallback is dropped in favor of the real spine). Late Fee
         -- maps to detention_paid (Cursor's own mapping, kept for consistency -- no distinct
         -- "late fee" category exists in the spine). "Other" is the honest residual (all costs minus
         -- every named bucket including R&M's own separate WO-linkage mechanism below), not a
         -- second scan -- over_road_other/parking/scale/toll all fall into it naturally.
         -- EXCLUDES lines whose HEADER is WO-linked (e.linked_work_order_uuid /
         -- b.linked_work_order_uuid): those already count toward repairs_maintenance_cents below,
         -- via its own, separately-guarded mechanism. Without this exclusion a line could double-
         -- count into BOTH R&M and a category bucket (e.g. diesel bought for a roadside repair job)
         -- -- live-verified 0 such rows exist today, but the exclusion makes the ZERO structural,
         -- not incidental, so Late Fee+Lumper+Fuel+R&M+Other keeps footing to the same-load total
         -- even after a future WO-linked, categorized line is entered.
         ), category_costs AS (
           SELECT load_id,
                  COALESCE(SUM(amount_cents) FILTER (WHERE line_category = 'detention_paid'), 0)::bigint AS late_fee_cents,
                  COALESCE(SUM(amount_cents) FILTER (WHERE line_category = 'lumper'), 0)::bigint AS lumper_cents,
                  COALESCE(SUM(amount_cents) FILTER (WHERE line_category IN ('diesel','def')), 0)::bigint AS fuel_cents
             FROM cost_documents
            WHERE load_id IS NOT NULL AND linked_work_order_uuid IS NULL
            GROUP BY load_id
         -- Driver-pay DETAIL (Short Miles / Rate Loaded / Loaded Pay / Empty Miles / Rate Empty /
         -- Deadhead Pay): one representative driver_bills row per load (the primary, non-team,
         -- most-recent bill) -- these are PER-BILL figures (a rate is never summed across bills),
         -- unlike driver_pay_cents below which correctly sums gross across every bill on the load.
         -- Short Miles = the LOADED miles the driver's bill is actually paid on = db.miles_basis,
         -- WHATEVER the basis type ('short' OR 'practical'): loaded_pay_cents = miles_basis *
         -- rate_per_mile_cents, so miles_basis IS the loaded-leg mileage the loaded rate applies to.
         -- Owner ruling 2026-09-05 (13508 pays 1319.7 practical miles @ 48c -> $633.46 loaded pay,
         -- yet the old CASE gated on type='short' left the column blank). It stays NULL only when the
         -- bill itself has no basis, never because the basis happens to be 'practical'.
         ), driver_pay_detail AS (
           SELECT DISTINCT ON (db.load_id)
                  db.load_id,
                  db.miles_basis AS short_miles,
                  db.rate_per_mile_cents AS rate_loaded_cents,
                  db.miles_deadhead AS empty_miles,
                  db.rate_empty_per_mile_cents AS rate_empty_cents
             FROM driver_finance.driver_bills db
            WHERE db.operating_company_id = $1::uuid
              AND db.load_id IS NOT NULL
              AND ${liveDriverBill("db")}
              AND db.team_driver_id IS NULL
            ORDER BY db.load_id, db.created_at DESC
         -- SETTLEMENT-NUMBER-IS-ALWAYSTRACK-DOC (owner 2026-09-11, verbatim: "remove and delete any
         -- fucking autogenerating number … have the settlement autogenerate based on the numbers we have
         -- here from always … follow sequence"). The settlement number surfaced anywhere is the AlwaysTrack
         -- 4-digit document number (ds.source_document_ref: 5769…5800, next 5801…), NOT the retired
         -- auto-generated S-YYYY-NNNN counter (ds.display_id). A load whose tour is not yet settled carries
         -- NO number (source_document_ref NULL → dash), exactly like AlwaysTrack "Unsettled Loads".
         -- Continuation keeps the same UUID after a closed/invoiced source load and remains Resettlement
         -- even while the settlement is reopened for its next leg.
         -- ACCT-F11062 (live 11-03: GET /load-costs-board 41,812 ms; EXPLAIN on prod 35,979 ms of which 35,110 ms was
         -- this CTE). The legacy bill->settlement fallback used to be a LATERAL inside settlement_info, joined to
         -- driver_settlements on ds.id = COALESCE(link, lateral.settlement_id). That join is not hashable, so the planner
         -- nested-looped 92 settlements x 198 loads and re-ran the lateral 18,216 times (1,675,872 settlement_lines
         -- probes). It is now ONE set-based pass: newest live bill's live settlement per load, same ORDER BY
         -- (db.created_at DESC, sl.id) the lateral's LIMIT 1 used, MATERIALIZED so it is computed once.
         -- ROW 203 (live 11-03): a load with NO settlement must say why. The newest live driver bill that is on no
         -- settlement (13544 / 13563: Rafael's local moves, each with one open bill) -- set-based, one row per load.
         ), unsettled_driver_bill AS (
           SELECT DISTINCT ON (db.load_id) db.load_id, db.id::text AS driver_bill_id, db.bill_number::text AS driver_bill_number
             FROM driver_finance.driver_bills db
            WHERE db.operating_company_id = $1::uuid
              AND db.load_id IS NOT NULL
              AND ${liveDriverBill("db")}
              AND db.settled_in_settlement_id IS NULL
              AND NOT ${driverBillHasActiveSettlement("db")}
            ORDER BY db.load_id, db.created_at DESC
         ), settlement_bill_link AS MATERIALIZED (
           SELECT DISTINCT ON (db.load_id) db.load_id, sl.settlement_id
             FROM driver_finance.driver_bills db
             JOIN driver_finance.settlement_lines sl ON sl.source_driver_bill_id = db.id
             JOIN driver_finance.driver_settlements legacy ON legacy.id = sl.settlement_id
              AND legacy.operating_company_id = db.operating_company_id
              AND ${liveSettlement("legacy")}
            WHERE db.operating_company_id = $1::uuid
              AND db.load_id IS NOT NULL
              AND ${liveDriverBill("db")}
            ORDER BY db.load_id, db.created_at DESC, sl.id
         ), settlement_info AS (
           -- The booking link is authoritative even before a driver bill/settlement line exists.
           -- Legacy bill linkage is a fallback only; it cannot override a continued tour's identity.
           SELECT linked.id AS load_id, ds.source_document_ref AS settlement_display_id,
                  ds.id::text AS settlement_id,
                  -- ROW 203 (D027): the settlement's OWN state travels with its id + number, so the
                  -- Settlement/Tour link label is resolved from the settlement itself (number, else
                  -- PENDING while the tour is open) -- never guessed from the LOAD's status, which is
                  -- what left linked-but-unnumbered tours labelled with a bare em dash. Same open test
                  -- as the tour readout (tour-readout.routes.ts closedAlready).
                  ds.status::text AS settlement_status,
                  (ds.trip_closed_at IS NULL AND ds.status::text = 'open') AS settlement_is_open,
                  -- SETTLEMENT-NUMBER-SWEEP correction (owner 2026-09-11): removed the blunt
                  -- settlement-timestamp/status short-circuit branch (checking ds directly, no
                  -- load-level signal at all) that PR #21692 (ACCT-F6350/REG-040) added here.
                  -- Live-verified that branch was
                  -- both REDUNDANT for the case it was built to solve AND the actual root cause of
                  -- a new bug: a load_bookended settlement auto-closes (status='closed',
                  -- trip_closed_at set) the moment its FINAL leg reaches delivered_pending_docs --
                  -- that is the TRIGGERING event for settlement closure, not something that happens
                  -- strictly after it, so a load can be status='delivered_pending_docs' (still
                  -- genuinely open -- docs/paperwork/costs tracking not done) while its OWN
                  -- settlement already reads 'closed'. Confirmed live (USMCA, 2026-09-11): 5 of 8
                  -- live delivered_pending_docs loads (13517/13531/13533/13539/13584) were wrongly
                  -- excluded from every open Costs tab this way, though none of them, their own
                  -- tour's first load, nor any invoice was ever actually finalized. The REG-040
                  -- continuation case this branch was added for (PR #21692's own worked example,
                  -- S-2026-0019/loads 13569+13577) does not need it -- that settlement's own
                  -- first_load (13569) is independently status='closed', already caught by the
                  -- EXISTS block below; live-reconfirmed removing this branch changes nothing for
                  -- that example. The EXISTS block (first_load/invoice check) and the REG-040
                  -- continuation EXISTS block below are the correct, load-specific signals for
                  -- "this settlement's own economics are finalized" and "a new load joined an
                  -- already-closed settlement" -- kept unchanged.
                  (EXISTS (
                     SELECT 1 FROM mdata.loads original
                     WHERE original.id = ds.first_load_id
                       AND original.operating_company_id = ds.operating_company_id
                       AND original.soft_deleted_at IS NULL
                       AND (original.status::text IN ('closed', 'invoiced', 'paid') OR EXISTS (
                         SELECT 1 FROM accounting.invoices oi
                         WHERE oi.operating_company_id = ds.operating_company_id
                           AND oi.source_load_id = original.id AND oi.voided_at IS NULL
                           AND oi.status NOT IN ('draft', 'proforma', 'void')
                       ))
                   ) OR EXISTS (
                     SELECT 1 FROM driver_finance.presettlement_link_suggestions continuation
                     WHERE continuation.operating_company_id = ds.operating_company_id
                       AND continuation.assigned_settlement_id = ds.id
                       AND continuation.status = 'confirmed'
                       AND continuation.suggested_reason LIKE 'REG-040 resettlement continuation%'
                   )) AS is_resettlement
             FROM mdata.loads linked
             LEFT JOIN settlement_bill_link bill_link
               ON linked.presettlement_link_id IS NULL AND bill_link.load_id = linked.id
             JOIN driver_finance.driver_settlements ds
               ON ds.id = COALESCE(linked.presettlement_link_id, bill_link.settlement_id)
              AND ds.operating_company_id = linked.operating_company_id AND ${liveSettlement("ds")}
            WHERE linked.operating_company_id = $1::uuid
         ), driver_pay_amounts AS (
           SELECT db.load_id,
                  COALESCE(SUM(db.loaded_pay_cents), 0)::bigint AS loaded_pay_cents,
                  COALESCE(SUM(db.deadhead_pay_cents), 0)::bigint AS deadhead_pay_cents,
                  BOOL_OR(db.miles_deadhead IS NOT NULL) AS has_deadhead_miles
             FROM driver_finance.driver_bills db
            WHERE db.operating_company_id = $1::uuid
              AND db.load_id IS NOT NULL
              AND ${liveDriverBill("db")}
            GROUP BY db.load_id
         ), repair_documents AS (
           SELECT cd.load_id, cd.amount_cents
             FROM cost_documents cd
             JOIN maintenance.work_orders wo
               ON wo.id = cd.linked_work_order_uuid
              AND wo.operating_company_id = $1::uuid
              AND wo.load_id = cd.load_id
              AND wo.load_id IS NOT NULL
              AND wo.status <> 'cancelled'
         ), repair_costs AS (
           SELECT load_id, COALESCE(SUM(amount_cents), 0)::bigint AS repairs_maintenance_cents
             FROM repair_documents
            GROUP BY load_id
         )
         SELECT l.id::text AS load_id, l.load_number, l.status::text, COALESCE(c.customer_name, mdata.resolve_customer_label_same_company(l.customer_id,l.operating_company_id)) AS customer_name,
                mdata.resolve_driver_label_same_company(l.assigned_primary_driver_id,l.operating_company_id) AS driver_name,
                u.unit_number, ${loadServiceTrailerNumberSql("l", "tr")} AS trailer_number, pickup.city AS pickup_city, delivery.city AS delivery_city,
                pickup.scheduled_arrival_at::text AS pickup_date, delivery.scheduled_arrival_at::text AS scheduled_delivery_at,
                delivery.actual_arrival_at::text AS actual_delivery_at, l.created_at::text,
                COALESCE(lcr.revenue_cents, 0)::text AS revenue_cents, COALESCE(lcr.revenue_source, 'proforma') AS revenue_source,
                -- ROUND 285.4.4 — Book Load wizard amounts (dispatch.load_charge_lines), not re-derived.
                COALESCE(wiz.linehaul_cents, 0)::text AS line_haul_cents,
                COALESCE(wiz.fuel_surcharge_cents, 0)::text AS fuel_surcharge_cents,
                COALESCE(wiz.accessorial_cents, 0)::text AS accessorial_cents,
                COALESCE(wiz.detention_charge_cents, 0)::text AS detention_charge_cents,
                COALESCE(wiz.layover_charge_cents, 0)::text AS layover_cents,
                COALESCE(ec.expense_cents, 0)::text AS expense_cents,
                COALESCE(bc.bill_cents, 0)::text AS bill_cents,
                COALESCE(rm.repairs_maintenance_cents, 0)::text AS repairs_maintenance_cents,
                COALESCE(dgp.driver_pay_cents, 0)::text AS driver_pay_cents,
                COALESCE(ec.expense_count, 0)::int AS expense_count,
                COALESCE(bc.bill_count, 0)::int AS bill_count,
                COALESCE(bc.unpaid_bill_count, 0)::int AS unpaid_bill_count,
                COALESCE(cb.fuel_cents, 0)::text AS fuel_cents,
                COALESCE(cb.lumper_cents, 0)::text AS lumper_cents,
                COALESCE(cb.late_fee_cents, 0)::text AS late_fee_cents,
                -- Spec 09-04-2026 §2.4: "Other is the honest remainder and must foot ... If it does
                -- not foot, the board is lying." A zero-floor clamp here would silently mask a
                -- footing failure (a would-be-negative residual, which can ONLY happen from a bug in
                -- the bucket CTEs above) by hiding it behind a false 0 -- removed on purpose. Verified
                -- guard: verify-load-costs-cost-split-foots asserts Late Fee+Lumper+Fuel+R&M+Other ==
                -- the non-void expense+bill total on live USMCA data every push.
                (COALESCE(ec.expense_cents,0) + COALESCE(bc.bill_cents,0) - COALESCE(rm.repairs_maintenance_cents,0) - COALESCE(cb.fuel_cents,0) - COALESCE(cb.lumper_cents,0) - COALESCE(cb.late_fee_cents,0))::text AS other_cost_cents,
                dpd.short_miles::text AS short_miles,
                -- LEAD 443.220: the load's driver bill exists but waits for its SHORT miles ($0 until entered) — the board flags it.
                EXISTS (SELECT 1 FROM driver_finance.driver_bills awb
                         WHERE awb.load_id = l.id AND awb.operating_company_id = l.operating_company_id
                           AND awb.status = 'awaiting_short_miles' AND ${notVoided("awb")}) AS driver_bill_awaiting_short_miles,
                dpd.rate_loaded_cents::text AS rate_loaded_cents,
                dpd.empty_miles::text AS empty_miles,
                dpd.rate_empty_cents::text AS rate_empty_cents,
                COALESCE(dpa.loaded_pay_cents, 0)::text AS loaded_pay_cents,
                CASE WHEN COALESCE(dpa.has_deadhead_miles, false) THEN COALESCE(dpa.deadhead_pay_cents, 0)::text ELSE NULL END AS deadhead_pay_cents,
                si.settlement_display_id, si.settlement_id, si.settlement_status, si.settlement_is_open,
                COALESCE(si.is_resettlement, false) AS is_resettlement,
                -- ROW 203: facts for the no-settlement label (frontend lib/no-settlement-label.ts). Salaried = the 0-rate
                -- "Salaried (owner ruling)…" override that SETL-F44346 / 443.36 stamp on a salaried driver's loads.
                (COALESCE(l.driver_pay_rate_override_reason, '') ILIKE 'Salaried%') AS salaried_load,
                CASE WHEN si.settlement_id IS NULL THEN udb.driver_bill_id END AS unsettled_driver_bill_id,
                CASE WHEN si.settlement_id IS NULL THEN udb.driver_bill_number END AS unsettled_driver_bill_number,
                lcr.is_invoiced,
                -- 443.257-C fuel source: posted (source_fuel_transaction_id) + unposted fills
                COALESCE(ff.fuel_fills_total_cents, 0)::text AS fuel_fills_total_cents,
                COALESCE(ff.fuel_fills_count, 0)::int AS fuel_fills_count,
                COALESCE(fpost.fuel_posted_cents, 0)::text AS fuel_posted_cents,
                (COALESCE(ff.fuel_fills_total_cents, 0) - COALESCE(fpost.fuel_posted_cents, 0))::text AS fuel_unposted_cents
           FROM board_loads l
           LEFT JOIN expense_costs ec ON ec.load_id=l.id LEFT JOIN bill_costs bc ON bc.load_id=l.id LEFT JOIN repair_costs rm ON rm.load_id=l.id
           LEFT JOIN category_costs cb ON cb.load_id=l.id LEFT JOIN driver_pay_detail dpd ON dpd.load_id=l.id LEFT JOIN driver_pay_amounts dpa ON dpa.load_id=l.id
           LEFT JOIN settlement_info si ON si.load_id=l.id
           LEFT JOIN unsettled_driver_bill udb ON udb.load_id=l.id
           -- ENG-52 (2026-10-24): swapped loadCostsRevenueJoin for loadCostRollupLateral (alias lcr) — the ONE shared money
           -- read model enforced by verify-money-surfaces-agree RULE1. revenue_cents/revenue_source/is_invoiced columns
           -- remain identical (loadCostRollupLateral internally uses loadCostsRevenueJoin).
           ${loadCostRollupLateral("l.id", "l.operating_company_id")}
           LEFT JOIN driver_gross_pay dgp ON dgp.load_id=l.id
           LEFT JOIN fuel_fills ff ON ff.load_id=l.id
           LEFT JOIN fuel_posted_by_txid fpost ON fpost.load_id=l.id
           ${wizardChargesLeftJoin("l.id", "l.operating_company_id", "wiz")}
           LEFT JOIN mdata.customers c ON c.id=l.customer_id AND c.operating_company_id=l.operating_company_id
           -- W-FIX-3b (loads.routes.ts, same rule): mdata.units has owner_company_id /
           -- currently_leased_to_company_id, never operating_company_id. mdata.loads has NO
           -- trailer_id column at all -- the only real trailer<->load link is
           -- dispatch.load_assignment_history.new_trailer_id (mdata.equipment). Both were wrong
           -- here (confirmed live: HTTP 500 on this exact endpoint); fixed to the same pattern
           -- already used by GET /api/v1/dispatch/loads (loads.routes.ts).
           LEFT JOIN mdata.units u ON u.id=l.assigned_unit_id AND COALESCE(u.currently_leased_to_company_id, u.owner_company_id)=l.operating_company_id
           -- LEAD 00:35Z parity re-run (13699 customer trailer L28591 null here): the load service's one trailer projection.
           ${loadServiceTrailerLateralSql("l", "tr")}
           LEFT JOIN LATERAL (SELECT city,scheduled_arrival_at FROM mdata.load_stops WHERE load_id=l.id AND stop_type='pickup' AND soft_deleted_at IS NULL ORDER BY sequence_number ASC LIMIT 1) pickup ON true
           LEFT JOIN LATERAL (SELECT city,scheduled_arrival_at,actual_arrival_at FROM mdata.load_stops WHERE load_id=l.id AND stop_type='delivery' AND soft_deleted_at IS NULL ORDER BY sequence_number DESC LIMIT 1) delivery ON true
          ORDER BY ${sortSql}`;
}

export async function registerLoadCostsBoardRoutes(app: FastifyInstance) {
  app.get("/api/v1/accounting/load-costs-board", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = currentAuthUser(req, reply);
    if (!user) return;
    if (!["Owner", "Administrator", "Accountant", "Dispatcher", "SuperAdmin"].includes(String(user.role ?? ""))) {
      return reply.code(403).send({ error: "forbidden" });
    }
    // Spec 09-04-2026 (Load Costs Board 19 Columns) §3: "every one of the 19 is server-side
    // sortable, ascending and descending. A column the owner cannot sort is not delivered." Each key
    // below matches a frontend ParityColumn `key` 1:1 (LoadCostsBoardPage.tsx) so the page can pass
    // the clicked column key straight through as load_costs_sort with no translation table to drift.
    const parsed = companyQuerySchema.extend({
      load_costs_sort: z.enum([
        "load", "unit", "driver_name", "pu_date", "del_date", "status", "revenue",
        // ROUND 285.4.4 — wizard amounts from dispatch.load_charge_lines (Book Load).
        "line_haul", "fuel_surcharge", "accessorials", "detention_charge", "layover",
        "late_fee", "lumper", "fuel", "repairs_maintenance", "other",
        "short_miles", "rate_loaded", "loaded_pay", "empty_miles", "rate_empty", "deadhead_pay", "gross", "margin", "margin_pct",
        "settlement",
        // U3 — the ledger's own cost for the load (computed after the main query; sorted in code below).
        "ledger_cost",
      ]).default("load"),
      sort_direction: z.enum(["asc", "desc"]).default("desc"),
      /** LOAD-COSTS-COMPLETE item (3): voided (cancelled) loads hidden by default. */
      show_voided: queryBoolean().default(false),
    }).safeParse(req.query ?? {});
    if (!parsed.success) return validationError(reply, parsed.error);

    return withCompanyScope(String(user.uuid), parsed.data.operating_company_id, async (client) => {
      // Sort by the raw numeric/timestamp CTE expression, never the ::text-cast SELECT-list alias --
      // a text cast would sort "1000" before "200" lexicographically. `status` mirrors the frontend's
      // own serviceStatus() branch order (LoadCostsBoardPage.tsx): In transit(0) < Delivered-no-
      // appt(1) < On Time(2) < Late(3), so ascending server sort visually matches ascending column
      // click same as every other column.
      // 443.257-C: revenue_cents / driver_pay_cents come from set-based CTEs (not per-row lateral).
      const marginSql = "(COALESCE(lcr.revenue_cents,0)-COALESCE(ec.expense_cents,0)-COALESCE(bc.bill_cents,0)-COALESCE(dgp.driver_pay_cents,0))";
      const sortColumns = {
        ledger_cost: "l.load_number", // re-sorted by ledger_cost_cents after the ledger read
        load: "l.load_number",
        unit: "u.unit_number",
        driver_name: "mdata.resolve_driver_label_same_company(l.assigned_primary_driver_id,l.operating_company_id)",
        pu_date: "pickup.scheduled_arrival_at",
        del_date: "delivery.actual_arrival_at",
        status: "CASE WHEN delivery.actual_arrival_at IS NULL THEN 0 WHEN delivery.scheduled_arrival_at IS NULL THEN 1 WHEN delivery.actual_arrival_at <= delivery.scheduled_arrival_at THEN 2 ELSE 3 END",
        revenue: "COALESCE(lcr.revenue_cents,0)",
        line_haul: "COALESCE(wiz.linehaul_cents,0)",
        fuel_surcharge: "COALESCE(wiz.fuel_surcharge_cents,0)",
        accessorials: "COALESCE(wiz.accessorial_cents,0)",
        detention_charge: "COALESCE(wiz.detention_charge_cents,0)",
        layover: "COALESCE(wiz.layover_charge_cents,0)",
        late_fee: "COALESCE(cb.late_fee_cents,0)",
        lumper: "COALESCE(cb.lumper_cents,0)",
        fuel: "COALESCE(cb.fuel_cents,0)",
        repairs_maintenance: "COALESCE(rm.repairs_maintenance_cents,0)",
        other: "(COALESCE(ec.expense_cents,0)+COALESCE(bc.bill_cents,0)-COALESCE(rm.repairs_maintenance_cents,0)-COALESCE(cb.fuel_cents,0)-COALESCE(cb.lumper_cents,0)-COALESCE(cb.late_fee_cents,0))",
        short_miles: "dpd.short_miles",
        rate_loaded: "dpd.rate_loaded_cents",
        loaded_pay: "COALESCE(dpa.loaded_pay_cents,0)",
        empty_miles: "dpd.empty_miles",
        rate_empty: "dpd.rate_empty_cents",
        deadhead_pay: "CASE WHEN COALESCE(dpa.has_deadhead_miles,false) THEN COALESCE(dpa.deadhead_pay_cents,0) END",
        gross: "COALESCE(dgp.driver_pay_cents,0)",
        margin: marginSql,
        margin_pct: `(${marginSql}::numeric / NULLIF(COALESCE(lcr.revenue_cents,0), 0))`,
        settlement: "si.settlement_display_id",
      } as const;
      // Only constant SQL reaches the ORDER BY: the column comes from the fixed map above, the direction is one of two literals
      // (CodeQL js/sql-injection — never splice request text into SQL, even zod-validated).
      const sortColumn: string = sortColumns[parsed.data.load_costs_sort] ?? sortColumns.load;
      const sortDirection = parsed.data.sort_direction === "asc" ? "ASC" : "DESC";
      const sortSql = `${sortColumn} ${sortDirection} NULLS LAST, l.load_number ASC`;
      const result = await client.query(
        buildLoadCostsBoardSql(sortSql, parsed.data.show_voided),
        [parsed.data.operating_company_id]
      );
      const unmatchedBank = await countUncategorizedTransactions(client, parsed.data.operating_company_id);
      // U3 (owner, 2026-10-03): "the LIVE load set + current cost FROM THE LEDGER". The cost columns above are summed
      // from the documents (expenses / bills / driver bills); this is what the general ledger itself carries for each
      // load: expense + cost-of-goods postings, net of reversals, with the balance predicate. A posting's load is its
      // stamped load_id — CC-3's 202615390931 stamped every provable posting (2,736 on USMCA, reversal lines walked to
      // their original's load) and the load-born guard keeps every new posting stamped, so the column IS the ledger's
      // load. Measured on prod: same 102 loads and $189,354.55 as posting_source_load_id(), 0 loads differing, 1,187 ms
      // -> 257 ms (ix_journal_entry_postings_load_id). One grouped read for the whole board, never a per-load scan.
      const loadIds = (result.rows as Array<{ load_id: string }>).map((r) => r.load_id);
      const ledger = loadIds.length
        ? ((await client.query(
            `SELECT p.load_id::text AS load_id,
                    sum(CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE -p.amount_cents END)::text AS cents
               FROM accounting.journal_entry_postings p
               JOIN accounting.journal_entries je ON je.id = p.journal_entry_uuid AND je.operating_company_id = p.operating_company_id
               LEFT JOIN accounting.posting_batches pb ON pb.id = p.posting_batch_id AND pb.operating_company_id = p.operating_company_id
               JOIN catalogs.accounts a ON a.id = p.account_id
              WHERE p.operating_company_id = $1::uuid
                AND p.load_id = ANY($2::uuid[])
                AND ${LEDGER_POSTING_COUNTS_SQL}
                AND a.account_type IN ('Expense', 'CostOfGoodsSold', 'OtherExpense')
              GROUP BY p.load_id`,
            [parsed.data.operating_company_id, loadIds]
          )) as { rows: Array<{ load_id: string; cents: string }> })
        : { rows: [] as Array<{ load_id: string; cents: string }> };
      const ledgerByLoad = new Map(ledger.rows.map((r) => [r.load_id, Number(r.cents)]));
      const rows = (result.rows as Array<Record<string, unknown> & { load_id: string }>).map((r) => ({
        ...r,
        ledger_cost_cents: ledgerByLoad.get(r.load_id) ?? 0,
      }));
      if (parsed.data.load_costs_sort === "ledger_cost") {
        const dir = parsed.data.sort_direction === "asc" ? 1 : -1;
        rows.sort((a, b) => (a.ledger_cost_cents - b.ledger_cost_cents) * dir);
      }
      return { rows, unmatched_bank_count: unmatchedBank, linkage: LOAD_COSTS_HUB_LINKAGE };
    });
  });

  // LCB-REG (owner 2026-09-05, "the Documents tab is a note"). Real register of every document
  // linked to a load on this board, from BOTH document mechanisms this repo has (hub item 11
  // above, extended): docs.files (the newer generic uploader -- linked to a load either directly
  // via dispatch_load_id, the driver/shipper-portal path, OR polymorphically via docs.file_links
  // entity_type='load', the UploadZone path -- confirmed live, 2026-09-05: 0 overlap between the
  // two, safe to UNION) and documents.attachments (the older receipt mechanism, entity_type
  // expense/bill, joined back to its load). Read-only, company-scoped, capped like every other
  // register on this page.
  app.get(
    "/api/v1/accounting/load-costs-board/documents",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const user = currentAuthUser(req, reply);
      if (!user) return;
      if (!["Owner", "Administrator", "Accountant", "Dispatcher", "SuperAdmin"].includes(String(user.role ?? ""))) {
        return reply.code(403).send({ error: "forbidden" });
      }
      const parsed = companyQuerySchema.safeParse(req.query ?? {});
      if (!parsed.success) return validationError(reply, parsed.error);

      return withCompanyScope(String(user.uuid), parsed.data.operating_company_id, async (client) => {
        const result = await client.query(
          `
            SELECT * FROM (
              SELECT f.id::text, f.created_at AS date, f.dispatch_load_id::text AS load_id,
                     COALESCE(fc.label, 'Document') AS type, f.original_filename AS filename,
                     f.size_bytes::text, 'docs.files' AS source, NULL::text AS entity_type, NULL::text AS entity_id
                FROM docs.files f
                LEFT JOIN catalogs.file_categories fc ON fc.id = f.category_id
               WHERE f.operating_company_id = $1::uuid AND f.deleted_at IS NULL
                 AND f.upload_completed_at IS NOT NULL AND f.dispatch_load_id IS NOT NULL
              UNION ALL
              SELECT f.id::text, f.created_at AS date, fl.entity_id::text AS load_id,
                     COALESCE(fc.label, 'Document') AS type, f.original_filename AS filename,
                     f.size_bytes::text, 'docs.files' AS source, NULL::text AS entity_type, NULL::text AS entity_id
                FROM docs.files f
                JOIN docs.file_links fl ON fl.file_id = f.id AND fl.deleted_at IS NULL AND fl.entity_type = 'load'
                LEFT JOIN catalogs.file_categories fc ON fc.id = f.category_id
               WHERE f.operating_company_id = $1::uuid AND f.deleted_at IS NULL AND f.upload_completed_at IS NOT NULL
              UNION ALL
              SELECT a.id::text, a.uploaded_at AS date, e.load_id::text AS load_id,
                     COALESCE(a.category, 'Receipt') AS type, a.filename,
                     a.size_bytes::text, 'documents.attachments' AS source, a.entity_type, a.entity_id::text AS entity_id
                FROM documents.attachments a
                JOIN accounting.expenses e ON e.id = a.entity_id AND e.operating_company_id = $1::uuid
               WHERE a.operating_company_id = $1::uuid AND a.is_deleted = false
                 AND a.entity_type = 'expense' AND e.load_id IS NOT NULL
              UNION ALL
              SELECT a.id::text, a.uploaded_at AS date, bl_load.load_id::text AS load_id,
                     COALESCE(a.category, 'Receipt') AS type, a.filename,
                     a.size_bytes::text, 'documents.attachments' AS source, a.entity_type, a.entity_id::text AS entity_id
                FROM documents.attachments a
                JOIN LATERAL (
                  SELECT bl.load_id FROM accounting.bill_lines bl
                   WHERE bl.bill_id = a.entity_id AND bl.load_id IS NOT NULL
                   ORDER BY bl.created_at ASC LIMIT 1
                ) bl_load ON true
               WHERE a.operating_company_id = $1::uuid AND a.is_deleted = false AND a.entity_type = 'bill'
            ) docs
            WHERE docs.load_id IS NOT NULL
            ORDER BY docs.date DESC
            LIMIT 500
          `,
          [parsed.data.operating_company_id]
        );
        return { rows: result.rows };
      });
    }
  );
}

export default fp(async (app) => {
  await registerLoadCostsBoardRoutes(app);
}, { name: "accounting.registerLoadCostsBoardRoutes" });
