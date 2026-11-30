import { liveBill, liveBillLine, liveDriverBill, liveExpense, liveSettlement, notVoided } from "../accounting/live-document-predicates.sql.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { loadServiceTrailerLateralSql, loadServiceTrailerNumberSql } from "../dispatch/load-service.js";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { assertCompanyMembership } from "../_helpers/company-membership-guard.js";
import { appendCrudAudit } from "../audit/crud-audit.js";
import { stampTripClosedForBookendedSettlement } from "./settlements-load-bookended.service.js";
import { closeCompanySettlementAlongsideDriverSettlement } from "../accounting/company-settlement-close.service.js";
import { postLoadBookendedSettlementGlAfterClose } from "./settlement-payrun-close.service.js";
import { allocateNextSettlementSourceDocumentRef, setSettlementSourceDocumentRef, type Queryable } from "./settlement-source-document-ref.service.js";
import { loadCostRollupLateral } from "../accounting/load-cost-rollup.sql.js";
import { CLOSED_LOAD_STATUS } from "../dispatch/canonical-active-load-set.js";

/**
 * LDT-5 / LDT-6 · ONE tour readout (owner order 2026-09-05 23:00Z, register § LDT-5: "One read model shared with
 * Costs and Settlement … the Costs footer, this tab and the Settlement tab render the same numbers from it").
 *
 * A "tour" in this system is the driver's open pre-settlement (driver_finance.driver_settlements, model
 * load_bookended): its legs are every load whose presettlement_link_id points at it (plus its bookend loads).
 * mdata.loads.tour_id is a grouping key that can disagree with the link (measured 2026-09-06: load 13526 tour
 * e3e6ea55 vs its settlement's 61f298ed) — the settlement is the money truth, so the readout is keyed by it.
 *
 *   GET  /api/v1/driver-finance/pre-settlements/:id/readout        — by settlement
 *   GET  /api/v1/loads/:loadId/tour-readout                         — resolves the load's settlement first
 *   POST /api/v1/driver-finance/pre-settlements/:id/close-tour      — "Close tour → Settlement (human confirms)":
 *        office role, body { operating_company_id, confirm: true }; stamps trip_closed_at (earnings + escrow
 *        lines, totals) through the SAME service the driver-PWA close uses, then closes the company settlement
 *        alongside. Hard blockers (an undelivered leg, no settlement, already closed) refuse with 422 + reasons;
 *        soft items (missing receipts, no PODs, no real miles) are returned so the human confirms them by name.
 *        No journal entry is written here — GL posting stays in settlement-payrun-close (LAW: open tour posts nothing).
 */

const idParams = z.object({ id: z.string().uuid() });
const loadParams = z.object({ loadId: z.string().uuid() });
const companyQuery = z.object({ operating_company_id: z.string().uuid() });
const closeBody = z.object({ operating_company_id: z.string().uuid(), confirm: z.literal(true) });

const CLOSE_ROLES = new Set(["Owner", "Administrator", "Manager", "Accountant", "Payroll"]);
const DELIVERED = new Set(["delivered", "delivered_pending_docs", "completed_docs_received", "invoiced", "completed", "closed", "paid"]);

type Db = { query: <T = Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }> };

function authed(req: FastifyRequest, reply: FastifyReply) {
  if (!requireAuth(req, reply)) return null;
  return req.user as { uuid: string; role?: string };
}
function validationError(reply: FastifyReply, err: z.ZodError) {
  return reply.code(400).send({ error: "validation_error", details: err.flatten() });
}
async function withCompany<T>(userId: string, companyId: string, fn: (client: Db) => Promise<T>) {
  await assertCompanyMembership(userId, companyId);
  return withCurrentUser(userId, async (client) => {
    await client.query(`SELECT set_config('app.operating_company_id', $1::text, true)`, [companyId]);
    return fn(client as unknown as Db);
  });
}
const n = (v: unknown) => (v == null ? 0 : Number(v));
const nOrNull = (v: unknown) => (v == null ? null : Number(v));

export type TourLeg = {
  load_id: string; load_number: string; trip_type: string | null; status: string; is_delivered: boolean; is_cancelled: boolean;
  lane: string; pickup_city: string | null; delivery_city: string | null;
  /** SETL-DETAIL-01 — first pickup stop's scheduled date / last delivery stop's scheduled date, for
   *  the settlement-detail header's "tour legs NB→TR→SB with dates" and the LOADS register. Dash
   *  (null), never fabricated, when a stop genuinely carries no scheduled_arrival_at. */
  pickup_date: string | null; delivery_date: string | null;
  revenue_cents: number; costs_cents: number; driver_pay_cents: number; margin_cents: number; margin_pct: number | null;
  miles_practical: number | null; miles_shortest: number | null; miles_deadhead: number | null; miles_real: number | null;
  /** ROUND 153 step 3 (owner, 2026-09-25) — "fill unit/driver/trailer links." Per LEG, not only at
   *  the tour summary level: a multi-leg tour can swap units/trailers mid-trip (SET-28), so each
   *  load's OWN unit/trailer must render, not just the first leg's. unit_id lets the frontend render
   *  a real EntityLink kind="unit" instead of the plain-text unit_number this route used to keep
   *  only at the tour summary. trailer has NO column on mdata.loads (confirmed live,
   *  load-costs-board.routes.ts's own W-FIX-3b note) — sourced from
   *  dispatch.load_assignment_history.new_trailer_id, most recent row, same pattern that route
   *  already uses. */
  unit_id: string | null; unit_number: string | null; trailer_id: string | null; trailer_number: string | null;
  pod_count: number; cost_count: number; is_this_load: boolean;
};
export type TourCost = {
  id: string; kind: "expense" | "bill"; number: string; load_id: string; load_number: string | null; date: string | null; vendor_name: string | null;
  category: string | null; amount_cents: number; posting_status: string;
  /** ROUND 285.4.9 / #32 — expenses.status (draft/posted/…) or bills.status; drives the draft-unposted flag. */
  document_status: string;
  has_account: boolean; has_vendor: boolean; receipt_count: number;
};
export type ReadyItem = { key: string; label: string; ok: boolean; detail: string; hard: boolean };

/**
 * ROUND 155.23 (owner P0, 2026-09-28, restated twice: "ONLY CURRENT LOAD DATA AND CURRENT TOUR
 * SETTLEMENT DATA SHOULD BE APPEARING"). Root cause, live-confirmed: settlement-creator.service.ts
 * writes `mdata.loads.presettlement_link_id` onto every load a settlement DRAFT names, with no
 * tour_id check at all — three loads on three different tours (13609 tour_id NULL, 13614 tour_id
 * B, 13639 tour_id C) all carry presettlement_link_id pointing at the SAME settlement (2ef96b64)
 * purely because they share a driver. The read model (this function) then trusted that link
 * blindly, rendering a fabricated "tour" mixing a CLOSED load's revenue/pay into an OPEN
 * settlement's totals — a real double-pay risk once that settlement closes.
 *
 * `scopeToTourId`, when provided (the per-load tour-readout route passes the SUBJECT load's own
 * tour_id), is the ONLY additional grouping key applied on top of the existing membership tests —
 * never driver_id, never unit_id. `undefined` preserves the close-tour route's own call (which
 * legitimately wants every real leg of an already-resolved settlement, not scoped to one load).
 */
export async function buildTourReadout(client: Db, companyId: string, settlementId: string, thisLoadId: string | null, scopeToTourId?: string | null) {
  const sRes = await client.query<{
    id: string; display_id: string | null; source_document_ref: string | null; status: string; settlement_model: string | null; trip_started_at: string | null; trip_closed_at: string | null;
    period_start: string | null; period_end: string | null; driver_id: string; driver_name: string | null; tour_id: string | null;
    gross_pay: unknown; deductions_total: unknown; reimbursements_total: unknown; net_pay: unknown; locked_at: string | null; paid_at: string | null; approval_status: string | null;
    first_load_id: string | null; last_load_id: string | null; voided_at: string | null;
  }>(
    `SELECT s.id::text, s.display_id, s.source_document_ref, s.status, s.settlement_model, s.trip_started_at::text, s.trip_closed_at::text, s.period_start::text,
            -- ROW-213 (443.292-B): open tours accumulate through today; use today in Central, not the stale stored value.
            CASE WHEN s.trip_closed_at IS NULL THEN (NOW() AT TIME ZONE 'America/Chicago')::date::text ELSE s.period_end::text END AS period_end,
            s.driver_id::text, concat_ws(' ', d.first_name, d.last_name) AS driver_name, s.tour_id::text,
            s.gross_pay, s.deductions_total, s.reimbursements_total, s.net_pay, s.locked_at::text, s.paid_at::text, s.approval_status,
            s.first_load_id::text, s.last_load_id::text, s.voided_at::text
       FROM driver_finance.driver_settlements s
       LEFT JOIN mdata.drivers d ON d.id = s.driver_id AND d.operating_company_id = s.operating_company_id
      WHERE s.id = $1::uuid AND s.operating_company_id = $2::uuid`,
    [settlementId, companyId]
  );
  const s = sRes.rows[0];
  if (!s) return null;
  // telematics.load_odometer_segments exists on prod (Neon 2026-09-06: id, load_id, unit_id, segment_kind, from/to_stop_id,
  // started_at, ended_at, odometer_start_mi, odometer_end_mi, driven_miles) but is missing from the phantom guard's
  // canonical snapshot; guarded here so real driven miles degrade to "—" (never 0) where the table is absent.
  const odoRes = await client.query<{ ok: boolean }>(`SELECT to_regclass('telematics.load_odometer_segments') IS NOT NULL AS ok`);
  const hasOdometerSegments = Boolean(odoRes.rows[0]?.ok);
  // Degrade WITH a signal: miles_real stays null (rendered "—", never 0) and the absence is logged by name.
  if (!hasOdometerSegments) console.warn("[tour-readout] telematics_load_odometer_segments_unavailable -- miles_real degrades to null");
  // ROW-75 (443.278): filter segments where ended_at <= started_at (corrupt timestamps) or implied
  // speed > 200 mph (odometer glitch — e.g. load 13697 segment 1: 3866 mi in 2.5 h = 1546 mph).
  // 200 mph is ~3× the legal max; any real-world truck segment stays well below this threshold.
  const milesRealSql = hasOdometerSegments
    ? `(SELECT SUM(seg.driven_miles) FROM telematics.load_odometer_segments seg WHERE seg.load_id = l.id AND seg.operating_company_id = l.operating_company_id AND seg.ended_at > seg.started_at AND seg.driven_miles / (EXTRACT(EPOCH FROM (seg.ended_at - seg.started_at)) / 3600.0) <= 200)`
    : `NULL::numeric`;

  const legsRes = await client.query<{
    load_id: string; load_number: string; trip_type: string | null; status: string; rate_total_cents: unknown;
    miles_practical: unknown; miles_shortest: unknown; miles_deadhead: unknown; pickup_city: string | null; pickup_state: string | null; delivery_city: string | null; delivery_state: string | null;
    pickup_date: string | null; delivery_date: string | null;
    unit_id: string | null; unit_number: string | null; trailer_id: string | null; trailer_number: string | null;
    lc_revenue_cents: unknown; lc_is_invoiced: unknown; costs_cents: unknown; driver_pay_cents: unknown; cost_count: unknown; pod_count: unknown; miles_real: unknown;
  }>(
    `WITH legs AS (
       SELECT l.* FROM mdata.loads l
        WHERE l.operating_company_id = $2::uuid AND l.soft_deleted_at IS NULL
          AND (l.presettlement_link_id = $1::uuid OR l.id = $3::uuid OR l.id = $4::uuid
               -- SETL-LEGS-FROM-LINES (owner 2026-09-12: "wrong loads, profit" on /settlements): a CLOSED
               -- settlement's legs are the loads on its ACTIVE settlement lines, not only the loads whose
               -- presettlement_link_id still points at it. Measured on USMCA prod 00:5xZ: all 32 rebuilt
               -- locked settlements 5769–5800 have linked_loads = 0, so the readout showed only the two
               -- bookends — 5772 (4 line loads), 5775/5776/5784/5785/5788/5792/5800 (3 each) lost legs
               -- and their revenue/costs/pay/margin were wrong.
               OR EXISTS (SELECT 1 FROM driver_finance.settlement_lines sl
                           WHERE sl.settlement_id = $1::uuid AND sl.operating_company_id = $2::uuid
                             AND sl.load_id = l.id AND sl.is_active AND sl.voided_at IS NULL))
          -- DISPATCH-NO-HISTORY (owner 2026-09-11: "only current pre settlements, and all those loads
          -- related to it … nothing historical"). While the tour is OPEN, a load that already carries an
          -- active settlement line on ANOTHER locked/closed live settlement is SETTLED history — it must
          -- not ride on the open tour. Measured on USMCA prod 2026-09-11 22:5xZ: 8 such legs (13526/13527/
          -- 13561/13567 on locked 5779/5795, 13569/13577 on 5797, 13571/13574 on 5799) still pointed at
          -- open tours S-2026-0013/0019/0021 through a stale presettlement_link_id. Closed tours untouched.
          AND ($5::boolean IS FALSE OR NOT EXISTS (
                SELECT 1 FROM driver_finance.settlement_lines sl
                JOIN driver_finance.driver_settlements s2 ON s2.id = sl.settlement_id
               WHERE sl.load_id = l.id AND sl.is_active AND sl.voided_at IS NULL
                 AND s2.id <> $1::uuid AND s2.operating_company_id = $2::uuid
                 AND s2.reversed_at IS NULL AND s2.voided_at IS NULL AND s2.status <> 'cancelled'
                 AND (s2.trip_closed_at IS NOT NULL OR s2.locked_at IS NOT NULL)))
          -- ROUND 155.23 JOB 1 — tour_id is the ONLY additional grouping key. Never driver_id,
          -- never unit_id. NULL scopeToTourId (the close-tour route's own full-settlement call)
          -- is a no-op here; the per-load route always passes the subject load's own tour_id.
          AND ($6::uuid IS NULL OR l.tour_id = $6::uuid)
          -- ROUND 155.23 JOB 2 — a CLOSED load must never appear in an OPEN settlement's legs or
          -- totals, full stop, regardless of what presettlement_link_id (or anything else) says.
          -- A closed settlement's own real historical legs (including closed loads) are untouched.
          AND ($7::boolean IS FALSE OR l.status <> '${CLOSED_LOAD_STATUS}')
     )
     SELECT l.id::text AS load_id, l.load_number, l.trip_type::text, l.status::text, l.rate_total_cents,
            l.miles_practical, l.miles_shortest, l.miles_deadhead,
            (SELECT s1.city FROM mdata.load_stops s1 WHERE s1.load_id = l.id AND s1.soft_deleted_at IS NULL ORDER BY s1.sequence_number ASC LIMIT 1) AS pickup_city,
            (SELECT s1.state FROM mdata.load_stops s1 WHERE s1.load_id = l.id AND s1.soft_deleted_at IS NULL ORDER BY s1.sequence_number ASC LIMIT 1) AS pickup_state,
            (SELECT s2.city FROM mdata.load_stops s2 WHERE s2.load_id = l.id AND s2.soft_deleted_at IS NULL ORDER BY s2.sequence_number DESC LIMIT 1) AS delivery_city,
            (SELECT s2.state FROM mdata.load_stops s2 WHERE s2.load_id = l.id AND s2.soft_deleted_at IS NULL ORDER BY s2.sequence_number DESC LIMIT 1) AS delivery_state,
            (SELECT COALESCE(s1.actual_arrival_at, s1.appointment_start_at, s1.scheduled_arrival_at)::text FROM mdata.load_stops s1 WHERE s1.load_id = l.id AND s1.soft_deleted_at IS NULL ORDER BY s1.sequence_number ASC LIMIT 1) AS pickup_date,
            (SELECT COALESCE(s2.actual_arrival_at, s2.appointment_start_at, s2.scheduled_arrival_at)::text FROM mdata.load_stops s2 WHERE s2.load_id = l.id AND s2.soft_deleted_at IS NULL ORDER BY s2.sequence_number DESC LIMIT 1) AS delivery_date,
            u.id::text AS unit_id, u.unit_number,
            CASE WHEN l.trailer_source IN ('customer', 'none') THEN NULL ELSE tr.id::text END AS trailer_id, ${loadServiceTrailerNumberSql("l", "tr")} AS trailer_number,
            -- LAW-5 ONE-SOURCE (ROUND 173, 2026-09-25): these 3 hand-copied subqueries (the
            -- LAW-5-CROSS-SCREEN fix already made them numerically correct, bill_lines-scoped not
            -- whole-bill) duplicated apps/backend/src/accounting/load-cost-rollup.sql.ts's own
            -- formula instead of reading it -- a second copy that could silently drift again.
            -- Reads the canonical lateral (lcr, joined below) instead; live-verified equivalent
            -- first (0 driver_bills rows where status<>'void' but voided_at is set; the expense/
            -- bill_lines predicates were already identical).
            lcr.revenue_cents AS lc_revenue_cents,
            lcr.is_invoiced AS lc_is_invoiced,
            lcr.costs_cents AS costs_cents,
            lcr.driver_pay_cents AS driver_pay_cents,
            (SELECT COUNT(*) FROM accounting.expenses e WHERE e.load_id = l.id AND e.operating_company_id = l.operating_company_id AND e.status <> 'void')
              + (SELECT COUNT(DISTINCT bl.bill_id) FROM accounting.bill_lines bl JOIN accounting.bills b ON b.id = bl.bill_id WHERE bl.load_id = l.id AND b.status NOT IN ('void','voided') AND b.revoked_at IS NULL AND bl.voided_at IS NULL) AS cost_count,
            (SELECT COUNT(*) FROM documents.attachments a WHERE a.operating_company_id = l.operating_company_id AND a.entity_type = 'load' AND a.entity_id = l.id AND a.is_deleted = false AND a.category IN ('pod','bol','proof_of_delivery')) AS pod_count,
            ${milesRealSql} AS miles_real
       FROM legs l
       LEFT JOIN mdata.units u ON u.id = l.assigned_unit_id
                              AND COALESCE(u.currently_leased_to_company_id, u.owner_company_id) = l.operating_company_id
       -- LEAD 00:35Z parity re-run: the load service's one trailer projection (a customer trailer shows; trailer_id is the
       -- fleet trailer only).
       ${loadServiceTrailerLateralSql("l", "tr")}
       ${loadCostRollupLateral("l.id", "l.operating_company_id")}
      ORDER BY CASE l.trip_type::text WHEN 'NB' THEN 1 WHEN 'TR' THEN 2 WHEN 'SB' THEN 3 ELSE 4 END, l.created_at ASC`,
    [
      settlementId,
      companyId,
      s.first_load_id,
      s.last_load_id,
      s.trip_closed_at == null,
      scopeToTourId ?? null,
      // settlementIsOpen — same "closedAlready" test used later in this function, computed here so
      // the JOB 2 exclusion above and the rest of this function never disagree on open-vs-closed.
      !(Boolean(s.trip_closed_at) || !["open"].includes(String(s.status))),
    ]
  );
  // A cancelled leg stays visible (it happened) but carries no money into the tour: measured live 02:19Z, TR 13527
  // (cancelled) was adding $3,000 revenue and 100% margin to S-13646's totals.
  const CANCELLED = new Set(["cancelled", "canceled", "abandoned", "driver_walkoff", "driver_no_show"]);
  const legs: TourLeg[] = legsRes.rows.map((r) => {
    const cancelled = CANCELLED.has(String(r.status).toLowerCase());
    // A cancelled leg with a TONU invoice carries real revenue (the load was refused but the
    // driver showed up — TONU is billable). Only cancel-with-no-invoice zeroes revenue (TR 13527
    // had proforma/booked revenue with no issued invoice and was inflating tour margin).
    const revenue = cancelled && !r.lc_is_invoiced ? 0 : n(r.lc_revenue_cents); const costs = n(r.costs_cents); const pay = n(r.driver_pay_cents); const margin = revenue - costs - pay;
    return {
      load_id: r.load_id, load_number: r.load_number, trip_type: r.trip_type, status: r.status, is_delivered: DELIVERED.has(String(r.status).toLowerCase()), is_cancelled: cancelled,
      lane: `${[r.pickup_city, r.pickup_state].filter(Boolean).join(" ")} → ${[r.delivery_city, r.delivery_state].filter(Boolean).join(" ")}`.trim(),
      pickup_city: r.pickup_city, delivery_city: r.delivery_city,
      pickup_date: r.pickup_date, delivery_date: r.delivery_date,
      revenue_cents: revenue, costs_cents: costs, driver_pay_cents: pay, margin_cents: margin, margin_pct: revenue > 0 ? Math.round((margin / revenue) * 1000) / 10 : null,
      miles_practical: nOrNull(r.miles_practical), miles_shortest: nOrNull(r.miles_shortest), miles_deadhead: nOrNull(r.miles_deadhead), miles_real: nOrNull(r.miles_real),
      unit_id: r.unit_id, unit_number: r.unit_number, trailer_id: r.trailer_id, trailer_number: r.trailer_number,
      pod_count: n(r.pod_count), cost_count: n(r.cost_count), is_this_load: thisLoadId != null && r.load_id === thisLoadId,
    };
  });
  const loadIds = legs.map((l) => l.load_id);
  const unitLeg = legsRes.rows.find((r) => r.unit_number);
  const unitNumber = unitLeg?.unit_number ?? null;
  const unitId = unitLeg?.unit_id ?? null;
  const trailerLeg = legsRes.rows.find((r) => r.trailer_number);
  const trailerNumber = trailerLeg?.trailer_number ?? null;
  const trailerId = trailerLeg?.trailer_id ?? null;

  const costsRes = loadIds.length ? await client.query<{
    id: string; kind: "expense" | "bill"; number: string | null; load_id: string; load_number: string | null; date: string | null; vendor_name: string | null; category: string | null;
    amount_cents: unknown; posting_status: string | null; document_status: string | null; has_account: boolean; has_vendor: boolean; receipt_count: unknown;
  }>(
    `SELECT e.id::text, 'expense'::text AS kind, e.expense_number AS number, l.id::text AS load_id, l.load_number, e.transaction_date::text AS date, v.vendor_name,
            (SELECT acc.account_name FROM accounting.expense_lines el JOIN catalogs.accounts acc ON acc.id = el.expense_account_uuid WHERE el.expense_id = e.id ORDER BY el.line_sequence LIMIT 1) AS category,
            e.total_amount_cents AS amount_cents, e.posting_status::text,
            e.status::text AS document_status,
            EXISTS (SELECT 1 FROM accounting.expense_lines el WHERE el.expense_id = e.id AND el.expense_account_uuid IS NOT NULL) AS has_account,
            e.vendor_uuid IS NOT NULL AS has_vendor,
            (SELECT COUNT(*) FROM documents.attachments a WHERE a.operating_company_id = e.operating_company_id AND a.entity_type = 'expense' AND a.entity_id = e.id AND a.is_deleted = false) AS receipt_count
       FROM accounting.expenses e
       JOIN mdata.loads l ON l.id = e.load_id
       LEFT JOIN mdata.vendors v ON v.id = e.vendor_uuid AND v.operating_company_id = e.operating_company_id
      WHERE e.operating_company_id = $1::uuid AND e.load_id = ANY($2::uuid[]) AND e.status <> 'void'
     UNION ALL
     -- LAW 5 / R-151.3 (2026-09-24): was b.amount_cents -- the bill's WHOLE HEADER TOTAL -- per
     -- matched line, which both overstated the row (showing the full bill, not this load's share)
     -- and silently dropped a bill's OTHER load when it spanned more than one (the caller's seen-
     -- dedup keyed on bill id alone). Now aggregates bl.amount per (bill, load) -- one row per load
     -- a bill actually touches, each showing only that load's line-scoped amount -- the same
     -- bill_lines-scoped sum load-cost-rollup.sql.ts and the now-fixed legsRes query above use.
     -- id stays the bare bill UUID (EntityLink still opens the real bill); the caller's dedup key
     -- is extended with load_id below so a multi-load bill's second load is no longer dropped.
     SELECT b.id::text, 'bill', COALESCE(b.display_id, b.bill_number), bl_agg.load_id::text, l.load_number, b.bill_date::text, v.vendor_name,
            acc.account_name, bl_agg.line_cents, CASE WHEN b.status = 'paid' THEN 'paid' ELSE 'owed' END,
            b.status::text,
            b.coa_account_id IS NOT NULL, b.vendor_uuid IS NOT NULL OR b.mdata_vendor_id IS NOT NULL,
            (SELECT COUNT(*) FROM documents.attachments a WHERE a.operating_company_id = b.operating_company_id AND a.entity_type = 'bill' AND a.entity_id = b.id AND a.is_deleted = false)
       FROM accounting.bills b
       JOIN (
         SELECT bill_id, load_id, SUM(ROUND(amount * 100))::bigint AS line_cents
           FROM accounting.bill_lines
          WHERE voided_at IS NULL AND load_id = ANY($2::uuid[])
          GROUP BY bill_id, load_id
       ) bl_agg ON bl_agg.bill_id = b.id
       JOIN mdata.loads l ON l.id = bl_agg.load_id
       LEFT JOIN mdata.vendors v ON v.id = b.mdata_vendor_id AND v.operating_company_id = b.operating_company_id
       LEFT JOIN catalogs.accounts acc ON acc.id = b.coa_account_id
      WHERE b.operating_company_id = $1::uuid AND b.status NOT IN ('void','voided') AND b.revoked_at IS NULL AND b.voided_at IS NULL
      ORDER BY date ASC NULLS LAST, number ASC`,
    [companyId, loadIds]
  ) : { rows: [] };
  const seen = new Set<string>();
  const costs: TourCost[] = [];
  for (const r of costsRes.rows) {
    // LAW 5 / R-151.3 — load_id joins the dedup key so a bill spanning more than one of this
    // tour's loads shows once per load (each with that load's own line-scoped amount), not once
    // total with the first-seen load's amount silently absorbing every other load's share.
    if (seen.has(`${r.kind}:${r.id}:${r.load_id}`)) continue; seen.add(`${r.kind}:${r.id}:${r.load_id}`);
    // ALL-SEATS LAW (owner, 2026-09-13): the Fuel & Expenses "Load Number" column must drill through
    // a real EntityLink, not print a bare number — l.id was already joined for load_number, just not
    // exposed until now.
    costs.push({ id: r.id, kind: r.kind, number: r.number ?? "—", load_id: r.load_id, load_number: r.load_number, date: r.date, vendor_name: r.vendor_name, category: r.category, amount_cents: n(r.amount_cents), posting_status: r.posting_status ?? "unposted", document_status: r.document_status ?? "unknown", has_account: Boolean(r.has_account), has_vendor: Boolean(r.has_vendor), receipt_count: n(r.receipt_count) });
  }

  const linesRes = await client.query<{
    id: string;
    line_type: string;
    description: string | null;
    amount: unknown;
    load_id: string | null;
    load_number: string | null;
    approval_status: string | null;
    posting_account_id: string | null;
    account_number: string | null;
    account_name: string | null;
    source_driver_bill_id: string | null;
    source_id: string | null;
    source_reference_id: string | null;
  }>(
    `SELECT sl.id::text, sl.line_type, sl.description, sl.amount, sl.load_id::text, l.load_number, sl.approval_status, sl.posting_account_id::text, acc.account_number, acc.account_name, sl.source_driver_bill_id::text,
            sl.source_id::text, sl.source_reference_id::text
       FROM driver_finance.settlement_lines sl
       LEFT JOIN mdata.loads l ON l.id = sl.load_id
       LEFT JOIN catalogs.accounts acc ON acc.id = sl.posting_account_id
      WHERE sl.settlement_id = $1::uuid AND sl.operating_company_id = $2::uuid AND sl.is_active = true AND sl.voided_at IS NULL
      ORDER BY sl.created_at ASC`,
    [settlementId, companyId]
  );
  const billsRes = loadIds.length ? await client.query<{ id: string; load_id: string; load_number: string | null; miles_basis: unknown; miles_basis_type: string | null; rate_per_mile_cents: unknown; miles_deadhead: unknown; rate_empty_per_mile_cents: unknown; loaded_pay_cents: unknown; deadhead_pay_cents: unknown; gross_amount_cents: unknown; status: string; settled_in_settlement_id: string | null }>(
    `SELECT id::text, load_id::text, load_number, miles_basis, miles_basis_type, rate_per_mile_cents, miles_deadhead, rate_empty_per_mile_cents, loaded_pay_cents, deadhead_pay_cents, gross_amount_cents, status, settled_in_settlement_id::text
       FROM driver_finance.driver_bills WHERE operating_company_id = $1::uuid AND load_id = ANY($2::uuid[]) AND status <> 'void' AND voided_at IS NULL ORDER BY created_at ASC`,
    [companyId, loadIds]
  ) : { rows: [] };
  const driverBills = billsRes.rows.map((b) => ({
    id: b.id, load_id: b.load_id, load_number: b.load_number, status: b.status, settled_in_settlement_id: b.settled_in_settlement_id,
    miles_basis: nOrNull(b.miles_basis), miles_basis_type: b.miles_basis_type, rate_per_mile_cents: nOrNull(b.rate_per_mile_cents),
    miles_deadhead: nOrNull(b.miles_deadhead), rate_empty_per_mile_cents: nOrNull(b.rate_empty_per_mile_cents),
    loaded_pay_cents: nOrNull(b.loaded_pay_cents), deadhead_pay_cents: nOrNull(b.deadhead_pay_cents), gross_amount_cents: n(b.gross_amount_cents),
  }));

  const csRes = await client.query<{ id: string; display_id: string | null; status: string; closed_at: string | null }>(
    `SELECT cs.id::text, cs.display_id, cs.status, cs.closed_at::text FROM accounting.company_settlement_driver_settlements j JOIN accounting.company_settlements cs ON cs.id = j.company_settlement_id WHERE j.driver_settlement_id = $1::uuid AND cs.operating_company_id = $2::uuid LIMIT 1`,
    [settlementId, companyId]
  );
  const invRes = loadIds.length ? await client.query<{ factored: unknown; face_cents: unknown; advance_cents: unknown }>(
    `SELECT COUNT(*) FILTER (WHERE factoring_status IS NOT NULL AND factoring_status NOT IN ('not_factored','none')) AS factored, COALESCE(SUM(total_cents),0) AS face_cents, COALESCE(SUM(broker_advance_applied_cents),0) AS advance_cents
       FROM accounting.invoices WHERE operating_company_id = $1::uuid AND source_load_id = ANY($2::uuid[]) AND voided_at IS NULL`,
    [companyId, loadIds]
  ) : { rows: [{ factored: 0, face_cents: 0, advance_cents: 0 }] };

  const active = legs.filter((l) => !l.is_cancelled);
  const totals = active.reduce((t, l) => ({ revenue_cents: t.revenue_cents + l.revenue_cents, costs_cents: t.costs_cents + l.costs_cents, driver_pay_cents: t.driver_pay_cents + l.driver_pay_cents, miles_practical: t.miles_practical + (l.miles_practical ?? 0), miles_real: l.miles_real == null ? t.miles_real : (t.miles_real ?? 0) + l.miles_real }), { revenue_cents: 0, costs_cents: 0, driver_pay_cents: 0, miles_practical: 0, miles_real: null as number | null });
  const margin = totals.revenue_cents - totals.costs_cents - totals.driver_pay_cents;

  // Ready to close? — every item measured, in English. `hard` items refuse the close; soft ones are confirmed by name.
  const sb = active.filter((l) => l.trip_type === "SB");
  const undelivered = active.filter((l) => !l.is_delivered);
  const deliveredLegs = active.filter((l) => l.is_delivered);
  const podsHave = deliveredLegs.filter((l) => l.pod_count > 0).length;
  const missingAccount = costs.filter((c) => !c.has_account).length; const missingVendor = costs.filter((c) => !c.has_vendor).length; const missingReceipt = costs.filter((c) => c.receipt_count === 0).length;
  const payIncomplete = active.filter((l) => !driverBills.some((b) => b.load_id === l.load_id && b.loaded_pay_cents != null && b.deadhead_pay_cents != null));
  // OWNER RULING 443.288 — every expense's load on this tour is confirmed by a person before the tour closes.
  const proposedRes = loadIds.length ? await client.query<{ number: string | null }>(
    `SELECT e.expense_number AS number FROM accounting.expenses e
      WHERE e.operating_company_id = $1::uuid AND e.load_id = ANY($2::uuid[]) AND ${notVoided("e")} AND e.load_confirmation = 'proposed'
      ORDER BY e.expense_number`,
    [companyId, loadIds],
  ) : { rows: [] as Array<{ number: string | null }> };
  const ready: ReadyItem[] = [
    // BUG 2 fix (owner's standing order: "ALL LOADS MUST AUTOMATICALLY BE ASSIGNED A LOAD AND TO
    // A TOUR" — Lead ruling 2026-09-11): presettlement-link.service.ts now mints a tour for an
    // SB/TR/LOCAL leg with no open tour on its unit, rather than ever leaving tour_id NULL. That
    // minted tour has no NB leg yet — derived, read-time flag (no schema change) surfaces it as a
    // soft, confirmable item wherever tours render, matching the owner's "visible ... confirm" ask.
    { key: "has_nb", label: "Tour has a confirmed NB leg", hard: false, ok: active.some((l) => l.trip_type === "NB"),
      detail: active.some((l) => l.trip_type === "NB") ? "yes" : "missing NB — confirm this tour's outbound leg" },
    // ROUND 443.274-C (Settlements-Open board, measured defect 6:15 PM CT): Waiting on must be THIS
    // row's reason. When NB/TR legs are still undelivered, say that — never the generic "no SB leg
    // on this tour yet" that used to repeat on every open NB tour still in transit.
    { key: "sb_delivered", label: "SB load delivered at Laredo", hard: true, ok: sb.length > 0 && sb.every((l) => l.is_delivered) && undelivered.length === 0,
      detail: undelivered.length
        ? `${undelivered.map((l) => `${l.trip_type ?? "leg"} ${l.load_number} ${l.status}`).join(", ")} not delivered`
        : sb.length === 0
          ? "no SB leg on this tour yet — awaiting the return load"
          : "yes" },
    { key: "pods", label: "All PODs on file", hard: false, ok: deliveredLegs.length > 0 && podsHave === deliveredLegs.length, detail: `${podsHave} of ${deliveredLegs.length || active.length}` },
    { key: "costs_complete", label: "Every cost has account + vendor + receipt", hard: false, ok: costs.length > 0 && missingAccount === 0 && missingVendor === 0 && missingReceipt === 0,
      detail: costs.length === 0 ? "no costs recorded" : `account ${missingAccount === 0 ? "✔" : `${missingAccount} missing`} · vendor ${missingVendor === 0 ? "✔" : `${missingVendor} missing`} · receipt ${costs.length - missingReceipt} of ${costs.length}` },
    { key: "driver_pay", label: "Driver pay lines complete (loaded + empty)", hard: false, ok: active.length > 0 && payIncomplete.length === 0, detail: payIncomplete.length ? `${payIncomplete.map((l) => l.load_number).join(", ")} missing a two-line driver bill` : "yes" },
    { key: "real_miles", label: "Real driven miles captured", hard: false, ok: active.length > 0 && active.every((l) => l.miles_real != null), detail: active.every((l) => l.miles_real != null) && active.length ? `${totals.miles_real?.toFixed(1)} mi` : "no odometer segments — no fence events captured" },
    // ROUND 443.292-F — a tour with zero settlement lines must never close; the settlement is an
    // empty shell that has never been run through the creator to produce driver pay lines.
    { key: "expense_loads_confirmed", label: "Every expense's load confirmed by a person", hard: true, ok: proposedRes.rows.length === 0,
      detail: proposedRes.rows.length === 0 ? "yes" : `${proposedRes.rows.length} proposed (${proposedRes.rows.slice(0, 5).map((r) => r.number ?? "expense").join(", ")}${proposedRes.rows.length > 5 ? ", …" : ""}) — confirm or change the load` },
    { key: "settlement_lines", label: "Settlement lines computed", hard: true, ok: linesRes.rows.length > 0,
      detail: linesRes.rows.length > 0 ? `${linesRes.rows.length} line(s)` : "no settlement lines — run Settlement Creator to generate driver pay lines before closing" },
  ];
  const closedAlready = Boolean(s.trip_closed_at) || !["open"].includes(String(s.status));
  const hardBlockers = ready.filter((r) => r.hard && !r.ok).map((r) => `${r.label}: ${r.detail}`);
  if (s.settlement_model !== "load_bookended") hardBlockers.push("settlement_model is not load_bookended (backfill 202613800100 not applied)");
  if (s.voided_at) hardBlockers.push("settlement is voided");
  if (closedAlready) hardBlockers.push(`tour already closed (${s.status}${s.trip_closed_at ? ` at ${s.trip_closed_at}` : ""})`);

  const escrow = linesRes.rows.filter((l) => l.line_type === "escrow_contribution").reduce((t, l) => t + Math.abs(n(l.amount)), 0);
  // Codex cert: "Advances recovered" must be advance_recovery lines / pay-run recoveries only —
  // never admin-fee deductions / fuel_overage / damage lumped into recoveries_cents.
  const advanceRecoveryLines = linesRes.rows.filter((l) => l.line_type === "advance_recovery");
  let advanceRecoveries = advanceRecoveryLines.reduce((t, l) => t + Math.abs(n(l.amount)), 0);
  const recoveries = linesRes.rows
    .filter((l) => ["recovery", "fuel_overage", "damage_recovery"].includes(l.line_type))
    .reduce((t, l) => t + Math.abs(n(l.amount)), 0);
  const advanceSourceIds = new Set(
    advanceRecoveryLines
      .map((l) => l.source_id || l.source_reference_id)
      .filter((id): id is string => Boolean(id)),
  );
  // Pay-run close recovers advances via JE + stamps driver_advances / audit — often without an
  // advance_recovery settlement_line. Prefer stamped sources; never invent amounts.
  const recoveredAdvancesRes = await client.query<{ id: string; amount: unknown }>(
    `SELECT id::text, amount FROM driver_finance.driver_advances
      WHERE operating_company_id = $1::uuid AND recovered_in_settlement_id = $2::uuid`,
    [companyId, settlementId],
  );
  for (const a of recoveredAdvancesRes.rows) advanceSourceIds.add(a.id);
  if (advanceRecoveries <= 0 && recoveredAdvancesRes.rows.length > 0) {
    advanceRecoveries = recoveredAdvancesRes.rows.reduce((t, a) => t + Math.abs(n(a.amount)), 0);
  }
  if (advanceRecoveries <= 0 || advanceSourceIds.size === 0) {
    const auditRes = await client.query<{
      advance_recoveries_cents: unknown;
      recovered_advance_ids: unknown;
    }>(
      `SELECT (payload->>'advance_recoveries_cents')::bigint AS advance_recoveries_cents,
              payload->'recovered_advance_ids' AS recovered_advance_ids
         FROM audit.audit_events
        WHERE event_class = 'driver_finance.settlement.payrun_closed'
          AND payload->>'operating_company_id' = $1
          AND payload->>'resource_id' = $2
        ORDER BY created_at DESC
        LIMIT 1`,
      [companyId, settlementId],
    );
    const auditRow = auditRes.rows[0];
    if (auditRow) {
      const auditCents = Number(auditRow.advance_recoveries_cents ?? 0);
      if (advanceRecoveries <= 0 && Number.isFinite(auditCents) && auditCents > 0) {
        advanceRecoveries = auditCents / 100;
      }
      const ids = Array.isArray(auditRow.recovered_advance_ids)
        ? (auditRow.recovered_advance_ids as unknown[])
        : [];
      for (const id of ids) {
        if (typeof id === "string" && id) advanceSourceIds.add(id);
      }
    }
  }
  const cs = csRes.rows[0] ?? null;
  const inv = invRes.rows[0] ?? { factored: 0, face_cents: 0, advance_cents: 0 };

  return {
    tour: {
      settlement_id: s.id, display_id: s.display_id,
      // SETTLEMENT-NUMBER-IS-ALWAYSTRACK-DOC (owner 2026-09-11, verbatim: "remove and delete any
      // fucking autogenerating number … have the settlement autogenerate based on the numbers we have
      // here from always … follow sequence"). The ONLY settlement/tour number is the AlwaysTrack 4-digit
      // document number carried in source_document_ref (5769…5800, next 5801…). The S-YYYY-NNNN value in
      // display_id is a retired internal counter and is NEVER rendered as a settlement number. A tour with
      // no AlwaysTrack number yet (open / unsettled) shows NO number — exactly AlwaysTrack "Unsettled Loads".
      settlement_number: s.source_document_ref,
      // BOARD-35: status label = paid/unpaid/open from payment_state — never raw DB status on a closed tour.
      // A closed tour stuck at status='open' (GL posting pending) must show "unpaid", not "open".
      status: closedAlready ? (s.paid_at ? "paid" : "unpaid") : "open",
      approval_status: s.approval_status, settlement_model: s.settlement_model, tour_id: s.tour_id,
      driver_id: s.driver_id, driver_name: s.driver_name, unit_id: unitId, unit_number: unitNumber, trailer_id: trailerId, trailer_number: trailerNumber, trip_started_at: s.trip_started_at, trip_closed_at: s.trip_closed_at,
      period_start: s.period_start, period_end: s.period_end, is_open: !closedAlready, locked_at: s.locked_at, paid_at: s.paid_at,
      // NEW-10 — the ORIGINAL load that opened this (re)settlement, so the tours register can show its
      // "date started" (first pickup) + "delivery date". first_load_id is the NB bookend for a
      // load_bookended tour; listTours resolves the leg by it (NB fallback, then first leg).
      first_load_id: s.first_load_id, last_load_id: s.last_load_id,
    },
    legs,
    totals: { ...totals, margin_cents: margin, margin_pct: totals.revenue_cents > 0 ? Math.round((margin / totals.revenue_cents) * 1000) / 10 : null,
      per_mile_practical_cents: totals.miles_practical > 0 ? Math.round(margin / totals.miles_practical) : null,
      per_mile_real_cents: totals.miles_real && totals.miles_real > 0 ? Math.round(margin / totals.miles_real) : null },
    costs,
    ready, can_close: hardBlockers.length === 0, close_blockers: hardBlockers,
    soft_warnings: ready.filter((r) => !r.hard && !r.ok).map((r) => `${r.label}: ${r.detail}`),
    driver_settlement: {
      lines: linesRes.rows.map((l) => ({ id: l.id, line_type: l.line_type, description: l.description, amount_cents: Math.round(n(l.amount) * 100), load_id: l.load_id, load_number: l.load_number, approval_status: l.approval_status, posting_account_id: l.posting_account_id, account_label: l.account_name ? `${l.account_number ? `${l.account_number} ` : ""}${l.account_name}` : null, source_driver_bill_id: l.source_driver_bill_id })),
      driver_bills: driverBills,
      gross_cents: Math.round(n(s.gross_pay) * 100), deductions_cents: Math.round(n(s.deductions_total) * 100), reimbursements_cents: Math.round(n(s.reimbursements_total) * 100), net_cents: Math.round(n(s.net_pay) * 100),
      escrow_cents: Math.round(escrow * 100),
      recoveries_cents: Math.round(recoveries * 100),
      advance_recoveries_cents: Math.round(advanceRecoveries * 100),
      advance_source_ids: [...advanceSourceIds],
      pdf_path: `/api/v1/driver-finance/settlements/${s.id}/pdf`,
    },
    company_settlement: {
      id: cs?.id ?? null, display_id: cs?.display_id ?? null, status: cs?.status ?? null, closed_at: cs?.closed_at ?? null,
      revenue_cents: totals.revenue_cents, costs_cents: totals.costs_cents, driver_pay_cents: totals.driver_pay_cents,
      factoring: { factored_invoices: n(inv.factored), face_cents: n(inv.face_cents), broker_advance_applied_cents: n(inv.advance_cents) },
      margin_cents: margin,
    },
  };
}

// 443.218 F3: default raised to 200 so money-footer totals cover the full set (82 closed tours on USMCA).
// total_count from COUNT(*) (no LIMIT) fixes the badge — count: rows.length was wrong on a capped page.
const toursQuery = z.object({ operating_company_id: z.string().uuid(), state: z.enum(["open", "closed"]).default("open"), limit: z.coerce.number().int().min(1).max(200).default(200), offset: z.coerce.number().int().min(0).default(0) });

export type TourListRow = {
  settlement_id: string; display_id: string | null;
  /** SETTLEMENT-NUMBER-IS-ALWAYSTRACK-DOC (owner 2026-09-11): the ONLY settlement/tour number — the
   *  AlwaysTrack 4-digit doc (source_document_ref). null while unsettled. The retired S-YYYY-NNNN
   *  display_id is NEVER shown as a settlement number. */
  settlement_number: string | null;
  status: string; is_open: boolean;
  /** ROUND 153 step 3 (owner, 2026-09-25) — "fill unit/driver/trailer links." driver_id/unit_id/
   *  trailer_id let the register render real EntityLinks instead of the plain-text driver_name/
   *  unit_number/trailer_number this row already carried. */
  driver_id: string | null; driver_name: string | null; unit_id: string | null; unit_number: string | null;
  trailer_id: string | null; trailer_number: string | null;
  /** 443.292-B: Central-date boundaries (no UTC midnight shift). Derived from first pickup / last delivery of linked loads. */
  period_start: string | null; period_end: string | null;
  trip_started_at: string | null; trip_closed_at: string | null; leg_count: number; legs_label: string;
  /** ROUND 16.1 (owner 2026-09-06): the tour's live legs in order, compact — so the Load-Costs
   *  Settlement/Pre-Settlement register can render each leg as a type-colored pill that is an
   *  EntityLink to the load (needs the load_id the flat legs_label string never carried). READ-only
   *  projection off the same buildTourReadout legs; additive, never re-derived. */
  legs: {
    load_id: string; load_number: string; trip_type: string | null; status: string;
    /** DISPATCH-ONE-ROW-PER-LOAD (owner 2026-09-11): the Pre-Settlement/Settlement register projects ONE ROW
     *  PER LOAD, so each leg carries its own money and miles (same buildTourReadout leg numbers; the tour totals
     *  are exactly the sum of these live legs — no second sum). */
    lane: string; pickup_date: string | null; delivery_date: string | null;
    revenue_cents: number; costs_cents: number; driver_pay_cents: number; margin_cents: number; margin_pct: number | null;
    miles_practical: number | null; miles_real: number | null;
    /** ROUND 153 step 3 — per-leg unit/trailer (a multi-leg tour can swap equipment mid-trip, SET-28). */
    unit_id: string | null; unit_number: string | null; trailer_id: string | null; trailer_number: string | null;
  }[];
  /** NEW-10 (owner 2026-09-07): the ORIGINAL load that created this (re)settlement — its number,
   *  its "date started" (first pickup) and its "delivery date" (last delivery). READ-only projection
   *  off the same buildTourReadout legs (NB bookend by first_load_id, then NB by trip_type, then the
   *  first leg). Dash (null), never fabricated, when the original load carries no scheduled stop date. */
  origin_load_number: string | null; origin_pickup_date: string | null; origin_delivery_date: string | null;
  revenue_cents: number; costs_cents: number; driver_pay_cents: number; margin_cents: number; margin_pct: number | null;
  miles_practical: number; miles_real: number | null; ready_ok: number; ready_total: number; can_close: boolean; close_blockers: string[];
  driver_net_cents: number | null;
  /** ROUND 443.274-C Closed board — Company settlement column links the statement when opened. */
  company_settlement_id: string | null;
  company_settlement_display_id: string | null;
  /** 443.282 Company Settlements board dedupe — one row per tour_id, not per settlement row. */
  tour_id: string | null;
};

const CANCELLED_STATUSES = new Set(["cancelled", "canceled", "abandoned", "driver_walkoff", "driver_no_show"]);

// BOARD-29-BATCH (2026-11-13): replaces the N×buildTourReadout serial loop for state=closed.
// 106 settlements × ~10 queries each ≈ 1060 round-trips → 6 queries total → < 2s.
async function batchBuildClosedTourRows(
  client: Db, companyId: string, ids: string[], hasOdometerSegments: boolean,
): Promise<TourListRow[]> {
  if (ids.length === 0) return [];
  const milesRealSql = hasOdometerSegments
    ? `(SELECT SUM(seg.driven_miles) FROM telematics.load_odometer_segments seg WHERE seg.load_id = l.id AND seg.operating_company_id = l.operating_company_id AND seg.ended_at > seg.started_at AND seg.driven_miles / (EXTRACT(EPOCH FROM (seg.ended_at - seg.started_at)) / 3600.0) <= 200)`
    : `NULL::numeric`;

  // 1. Headers
  const headersRes = await client.query<{
    id: string; display_id: string | null; source_document_ref: string | null; status: string;
    settlement_model: string | null; trip_started_at: string | null; trip_closed_at: string | null;
    period_start: string | null; period_end: string | null; driver_id: string; driver_name: string | null;
    tour_id: string | null; gross_pay: unknown; deductions_total: unknown; reimbursements_total: unknown;
    net_pay: unknown; first_load_id: string | null; last_load_id: string | null; voided_at: string | null;
  }>(
    `SELECT s.id::text, s.display_id, s.source_document_ref, s.status, s.settlement_model,
            s.trip_started_at::text, s.trip_closed_at::text, s.period_start::text,
            CASE WHEN s.trip_closed_at IS NULL THEN (NOW() AT TIME ZONE 'America/Chicago')::date::text
                 ELSE s.period_end::text END AS period_end,
            s.driver_id::text, concat_ws(' ', d.first_name, d.last_name) AS driver_name,
            s.tour_id::text, s.gross_pay, s.deductions_total, s.reimbursements_total, s.net_pay,
            s.first_load_id::text, s.last_load_id::text, s.voided_at::text
       FROM driver_finance.driver_settlements s
       LEFT JOIN mdata.drivers d ON d.id = s.driver_id AND d.operating_company_id = s.operating_company_id
      WHERE s.id = ANY($1::uuid[]) AND s.operating_company_id = $2::uuid`,
    [ids, companyId],
  );
  const headerMap = new Map(headersRes.rows.map((r) => [r.id, r]));

  // 2. All legs for all settlements — single batch query replacing N×legsRes
  const allLegsRes = await client.query<{
    settlement_id: string; load_id: string; load_number: string; trip_type: string | null;
    status: string; rate_total_cents: unknown;
    miles_practical: unknown; miles_shortest: unknown; miles_deadhead: unknown;
    pickup_city: string | null; pickup_state: string | null; delivery_city: string | null; delivery_state: string | null;
    pickup_date: string | null; delivery_date: string | null;
    unit_id: string | null; unit_number: string | null; trailer_id: string | null; trailer_number: string | null;
    lc_revenue_cents: unknown; lc_is_invoiced: unknown; costs_cents: unknown; driver_pay_cents: unknown;
    cost_count: unknown; pod_count: unknown; miles_real: unknown;
  }>(
    `WITH sett_ids AS (
       SELECT s.id, s.first_load_id, s.last_load_id
         FROM driver_finance.driver_settlements s
        WHERE s.id = ANY($1::uuid[]) AND s.operating_company_id = $2::uuid
     ),
     leg_load_ids AS (
       SELECT sett.id AS settlement_id, l.id AS load_id
         FROM sett_ids sett
         JOIN mdata.loads l ON l.operating_company_id = $2::uuid AND l.soft_deleted_at IS NULL
              AND (l.presettlement_link_id = sett.id
                   OR l.id = sett.first_load_id
                   OR l.id = sett.last_load_id
                   OR EXISTS (
                     SELECT 1 FROM driver_finance.settlement_lines sl
                      WHERE sl.settlement_id = sett.id AND sl.operating_company_id = $2::uuid
                        AND sl.load_id = l.id AND sl.is_active AND ${notVoided("sl")}))
     ),
     unique_legs AS (SELECT DISTINCT settlement_id, load_id FROM leg_load_ids)
     SELECT ul.settlement_id::text,
            l.id::text AS load_id, l.load_number, l.trip_type::text, l.status::text, l.rate_total_cents,
            l.miles_practical, l.miles_shortest, l.miles_deadhead,
            (SELECT s1.city FROM mdata.load_stops s1 WHERE s1.load_id = l.id AND s1.soft_deleted_at IS NULL ORDER BY s1.sequence_number ASC LIMIT 1) AS pickup_city,
            (SELECT s1.state FROM mdata.load_stops s1 WHERE s1.load_id = l.id AND s1.soft_deleted_at IS NULL ORDER BY s1.sequence_number ASC LIMIT 1) AS pickup_state,
            (SELECT s2.city FROM mdata.load_stops s2 WHERE s2.load_id = l.id AND s2.soft_deleted_at IS NULL ORDER BY s2.sequence_number DESC LIMIT 1) AS delivery_city,
            (SELECT s2.state FROM mdata.load_stops s2 WHERE s2.load_id = l.id AND s2.soft_deleted_at IS NULL ORDER BY s2.sequence_number DESC LIMIT 1) AS delivery_state,
            (SELECT COALESCE(s1.actual_arrival_at, s1.appointment_start_at, s1.scheduled_arrival_at)::text FROM mdata.load_stops s1 WHERE s1.load_id = l.id AND s1.soft_deleted_at IS NULL ORDER BY s1.sequence_number ASC LIMIT 1) AS pickup_date,
            (SELECT COALESCE(s2.actual_arrival_at, s2.appointment_start_at, s2.scheduled_arrival_at)::text FROM mdata.load_stops s2 WHERE s2.load_id = l.id AND s2.soft_deleted_at IS NULL ORDER BY s2.sequence_number DESC LIMIT 1) AS delivery_date,
            u.id::text AS unit_id, u.unit_number,
            CASE WHEN l.trailer_source IN ('customer', 'none') THEN NULL ELSE tr.id::text END AS trailer_id,
            ${loadServiceTrailerNumberSql("l", "tr")} AS trailer_number,
            lcr.revenue_cents AS lc_revenue_cents, lcr.is_invoiced AS lc_is_invoiced,
            lcr.costs_cents, lcr.driver_pay_cents,
            (SELECT COUNT(*) FROM accounting.expenses e WHERE e.load_id = l.id AND e.operating_company_id = l.operating_company_id AND ${liveExpense("e")})
              + (SELECT COUNT(DISTINCT bl.bill_id) FROM accounting.bill_lines bl JOIN accounting.bills b ON b.id = bl.bill_id WHERE bl.load_id = l.id AND ${liveBill("b")} AND ${liveBillLine("bl")}) AS cost_count,
            (SELECT COUNT(*) FROM documents.attachments a WHERE a.operating_company_id = l.operating_company_id AND a.entity_type = 'load' AND a.entity_id = l.id AND a.is_deleted = false AND a.category IN ('pod','bol','proof_of_delivery')) AS pod_count,
            ${milesRealSql} AS miles_real
       FROM unique_legs ul
       JOIN mdata.loads l ON l.id = ul.load_id
       LEFT JOIN mdata.units u ON u.id = l.assigned_unit_id
                               AND COALESCE(u.currently_leased_to_company_id, u.owner_company_id) = l.operating_company_id
       ${loadServiceTrailerLateralSql("l", "tr")}
       ${loadCostRollupLateral("l.id", "$2::uuid")}
      ORDER BY ul.settlement_id,
               CASE l.trip_type::text WHEN 'NB' THEN 1 WHEN 'TR' THEN 2 WHEN 'SB' THEN 3 ELSE 4 END,
               l.created_at ASC`,
    [ids, companyId],
  );

  const legsBySettlement = new Map<string, typeof allLegsRes.rows>();
  for (const r of allLegsRes.rows) {
    if (!legsBySettlement.has(r.settlement_id)) legsBySettlement.set(r.settlement_id, []);
    legsBySettlement.get(r.settlement_id)!.push(r);
  }

  // 3. Company settlements for all
  const csRes = await client.query<{ driver_settlement_id: string; id: string; display_id: string | null }>(
    `SELECT j.driver_settlement_id::text, cs.id::text, cs.display_id
       FROM accounting.company_settlement_driver_settlements j
       JOIN accounting.company_settlements cs ON cs.id = j.company_settlement_id
      WHERE j.driver_settlement_id = ANY($1::uuid[]) AND cs.operating_company_id = $2::uuid`,
    [ids, companyId],
  );
  const csMap = new Map(csRes.rows.map((r) => [r.driver_settlement_id, r]));

  // All load IDs across all settlements
  const allLoadIds = [...new Set(allLegsRes.rows.map((r) => r.load_id))];

  // 4. Settlement lines for all (ready.settlement_lines)
  const linesRes = allLoadIds.length > 0 ? await client.query<{ settlement_id: string }>(
    `SELECT sl.settlement_id::text, COUNT(*)::int AS line_count
       FROM driver_finance.settlement_lines sl
      WHERE sl.settlement_id = ANY($1::uuid[]) AND sl.operating_company_id = $2::uuid
        AND sl.is_active = true AND ${notVoided("sl")}
      GROUP BY sl.settlement_id`,
    [ids, companyId],
  ) : { rows: [] as Array<{ settlement_id: string; line_count: unknown }> };
  const lineCountMap = new Map(
    (linesRes.rows as Array<{ settlement_id: string; line_count: unknown }>).map((r) => [r.settlement_id, Number(r.line_count ?? 0)]),
  );

  // 5. Driver bills for all load IDs (ready.driver_pay)
  const billsRes = allLoadIds.length > 0 ? await client.query<{ load_id: string; loaded_pay_cents: unknown; deadhead_pay_cents: unknown }>(
    `SELECT load_id::text, loaded_pay_cents, deadhead_pay_cents
       FROM driver_finance.driver_bills db
      WHERE db.operating_company_id = $1::uuid AND db.load_id = ANY($2::uuid[]) AND ${liveDriverBill("db")}`,
    [companyId, allLoadIds],
  ) : { rows: [] };
  const billsByLoad = new Map<string, Array<{ loaded_pay_cents: unknown; deadhead_pay_cents: unknown }>>();
  for (const b of billsRes.rows) {
    if (!billsByLoad.has(b.load_id)) billsByLoad.set(b.load_id, []);
    billsByLoad.get(b.load_id)!.push({ loaded_pay_cents: b.loaded_pay_cents, deadhead_pay_cents: b.deadhead_pay_cents });
  }

  // Assemble rows
  const out: TourListRow[] = [];
  for (const id of ids) {
    const s = headerMap.get(id);
    if (!s) continue;

    const rawLegs = legsBySettlement.get(id) ?? [];
    const legs: TourLeg[] = rawLegs.map((r) => {
      const cancelled = CANCELLED_STATUSES.has(String(r.status).toLowerCase());
      const revenue = cancelled && !r.lc_is_invoiced ? 0 : n(r.lc_revenue_cents);
      const costs = n(r.costs_cents); const pay = n(r.driver_pay_cents); const margin = revenue - costs - pay;
      return {
        load_id: r.load_id, load_number: r.load_number, trip_type: r.trip_type, status: r.status,
        is_delivered: DELIVERED.has(String(r.status).toLowerCase()), is_cancelled: cancelled,
        lane: `${[r.pickup_city, r.pickup_state].filter(Boolean).join(" ")} → ${[r.delivery_city, r.delivery_state].filter(Boolean).join(" ")}`.trim(),
        pickup_city: r.pickup_city, delivery_city: r.delivery_city,
        pickup_date: r.pickup_date, delivery_date: r.delivery_date,
        revenue_cents: revenue, costs_cents: costs, driver_pay_cents: pay, margin_cents: margin,
        margin_pct: revenue > 0 ? Math.round((margin / revenue) * 1000) / 10 : null,
        miles_practical: nOrNull(r.miles_practical), miles_shortest: nOrNull(r.miles_shortest),
        miles_deadhead: nOrNull(r.miles_deadhead), miles_real: nOrNull(r.miles_real),
        unit_id: r.unit_id, unit_number: r.unit_number, trailer_id: r.trailer_id, trailer_number: r.trailer_number,
        pod_count: n(r.pod_count), cost_count: n(r.cost_count), is_this_load: false,
      };
    });

    const live = legs.filter((l) => !l.is_cancelled);
    const unitLeg = rawLegs.find((r) => r.unit_number);
    const trailerLeg = rawLegs.find((r) => r.trailer_number);
    const totals = live.reduce(
      (t, l) => ({ revenue_cents: t.revenue_cents + l.revenue_cents, costs_cents: t.costs_cents + l.costs_cents, driver_pay_cents: t.driver_pay_cents + l.driver_pay_cents, miles_practical: t.miles_practical + (l.miles_practical ?? 0), miles_real: l.miles_real == null ? t.miles_real : (t.miles_real ?? 0) + l.miles_real }),
      { revenue_cents: 0, costs_cents: 0, driver_pay_cents: 0, miles_practical: 0, miles_real: null as number | null },
    );
    const margin = totals.revenue_cents - totals.costs_cents - totals.driver_pay_cents;
    const originLeg = legs.find((l) => s.first_load_id != null && l.load_id === s.first_load_id) ?? legs.find((l) => l.trip_type === "NB") ?? legs[0] ?? null;
    const cs = csMap.get(id) ?? null;
    const lineCount = lineCountMap.get(id) ?? 0;
    const payIncomplete = live.filter((l) => !(billsByLoad.get(l.load_id) ?? []).some((b) => b.loaded_pay_cents != null && b.deadhead_pay_cents != null));
    const sb = live.filter((l) => l.trip_type === "SB");
    const undelivered = live.filter((l) => !l.is_delivered);
    const deliveredLegs = live.filter((l) => l.is_delivered);
    const podsHave = deliveredLegs.filter((l) => l.pod_count > 0).length;
    // For closed tours: can_close = false; ready items are informational only.
    // costs_complete and expense_loads_confirmed require extra queries; skip → ok=false (conservative).
    const ready: ReadyItem[] = [
      { key: "has_nb", label: "Tour has a confirmed NB leg", hard: false, ok: live.some((l) => l.trip_type === "NB"), detail: live.some((l) => l.trip_type === "NB") ? "yes" : "missing NB" },
      { key: "sb_delivered", label: "SB load delivered at Laredo", hard: true, ok: sb.length > 0 && sb.every((l) => l.is_delivered) && undelivered.length === 0,
        detail: undelivered.length ? `${undelivered.map((l) => `${l.trip_type ?? "leg"} ${l.load_number} ${l.status}`).join(", ")} not delivered` : sb.length === 0 ? "no SB leg on this tour yet" : "yes" },
      { key: "pods", label: "All PODs on file", hard: false, ok: deliveredLegs.length > 0 && podsHave === deliveredLegs.length, detail: `${podsHave} of ${deliveredLegs.length || live.length}` },
      { key: "costs_complete", label: "Every cost has account + vendor + receipt", hard: false, ok: false, detail: "not evaluated in list view" },
      { key: "driver_pay", label: "Driver pay lines complete (loaded + empty)", hard: false, ok: live.length > 0 && payIncomplete.length === 0, detail: payIncomplete.length ? `${payIncomplete.map((l) => l.load_number).join(", ")} missing a two-line driver bill` : "yes" },
      { key: "real_miles", label: "Real driven miles captured", hard: false, ok: live.length > 0 && live.every((l) => l.miles_real != null), detail: live.every((l) => l.miles_real != null) && live.length > 0 ? `${totals.miles_real?.toFixed(1)} mi` : "no odometer segments" },
      { key: "expense_loads_confirmed", label: "Every expense's load confirmed by a person", hard: true, ok: false, detail: "tour already closed" },
      { key: "settlement_lines", label: "Settlement lines computed", hard: true, ok: lineCount > 0, detail: lineCount > 0 ? `${lineCount} line(s)` : "no settlement lines" },
    ];
    out.push({
      settlement_id: s.id, display_id: s.display_id, settlement_number: s.source_document_ref,
      status: s.status, is_open: false,
      driver_id: s.driver_id, driver_name: s.driver_name,
      unit_id: unitLeg?.unit_id ?? null, unit_number: unitLeg?.unit_number ?? null,
      trailer_id: trailerLeg?.trailer_id ?? null, trailer_number: trailerLeg?.trailer_number ?? null,
      period_start: s.period_start, period_end: s.period_end,
      trip_started_at: s.trip_started_at, trip_closed_at: s.trip_closed_at,
      leg_count: live.length, legs_label: live.map((l) => `${l.trip_type ?? "?"} ${l.load_number}`).join(" → "),
      legs: live.map((l) => ({
        load_id: l.load_id, load_number: l.load_number, trip_type: l.trip_type, status: l.status,
        lane: l.lane, pickup_date: l.pickup_date, delivery_date: l.delivery_date,
        revenue_cents: l.revenue_cents, costs_cents: l.costs_cents, driver_pay_cents: l.driver_pay_cents, margin_cents: l.margin_cents, margin_pct: l.margin_pct,
        miles_practical: l.miles_practical, miles_real: l.miles_real,
        unit_id: l.unit_id, unit_number: l.unit_number, trailer_id: l.trailer_id, trailer_number: l.trailer_number,
      })),
      origin_load_number: originLeg?.load_number ?? null,
      origin_pickup_date: originLeg?.pickup_date ?? null,
      origin_delivery_date: originLeg?.delivery_date ?? null,
      revenue_cents: totals.revenue_cents, costs_cents: totals.costs_cents, driver_pay_cents: totals.driver_pay_cents,
      margin_cents: margin, margin_pct: totals.revenue_cents > 0 ? Math.round((margin / totals.revenue_cents) * 1000) / 10 : null,
      miles_practical: totals.miles_practical, miles_real: totals.miles_real,
      ready_ok: ready.filter((x) => x.ok).length, ready_total: ready.length,
      can_close: false,
      close_blockers: [`tour already closed (${s.status}${s.trip_closed_at ? ` at ${s.trip_closed_at}` : ""})`],
      driver_net_cents: Math.round(n(s.net_pay) * 100),
      company_settlement_id: cs?.id ?? null,
      company_settlement_display_id: cs?.display_id ?? null,
      tour_id: s.tour_id,
    });
  }
  return out;
}

/**
 * LDT-TABS (owner 2026-09-06 02:4xZ: "IT WAS TO BE BUILT ON TABS … I AM GOING TO CLICK ON THE TAB AND LOOK AT THE
 * LOADS, FROM THERE I AM GOING TO CLOSE THE LOAD"). The Load costs board's Pre-Settlement tab lists every OPEN tour,
 * the Settlement tab every CLOSED one, each row built from the SAME buildTourReadout — one read model, no second sum.
 */
export async function listTours(client: Db, companyId: string, state: "open" | "closed", limit: number, offset = 0): Promise<{ rows: TourListRow[]; total_count: number }> {
  // SETL-REVERSED-HIDE (owner 2026-09-11, live-measured on USMCA prod): "in settlements i have 12 …
  // the numbers do not add up." The Settlement/Pre-Settlement register keyed CLOSED/OPEN purely off
  // `trip_closed_at`, with NO status filter — so a REVERSED settlement (status='cancelled',
  // reversed_at set: the 12 wrong groupings reversed by the 2026-09-11 rebuild, display_id
  // S-2026-0001…0016) still counted as "Settlement (closed) = 12", and 3 cancelled pre-settlements
  // still counted as open. A reversed/cancelled settlement is economically void (void-not-delete: the
  // row is retained, never shown as a live settlement) — the same treatment `voided_at IS NULL`
  // already gives. is_sample_data is excluded per Rule 49 (sample never counts in a real list).
  // Measured BEFORE: closed 51 / open 12. AFTER: reversed+cancelled+sample drop out.
  const stateFilter = state === "open" ? "s.trip_closed_at IS NULL" : "s.trip_closed_at IS NOT NULL";
  // 443.218 F3: real COUNT(*) for the badge — rows.length was the capped page, not the full set.
  const totalRes = await client.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM driver_finance.driver_settlements s
      WHERE s.operating_company_id = $1::uuid AND ${liveSettlement("s")}
        AND s.is_sample_data IS NOT TRUE
        AND (s.settlement_model = 'load_bookended' OR s.first_load_id IS NOT NULL)
        AND ${stateFilter}`,
    [companyId]
  );
  const total_count = Number(totalRes.rows[0]?.total ?? 0);
  const ids = await client.query<{ id: string }>(
    `SELECT s.id FROM driver_finance.driver_settlements s
      WHERE s.operating_company_id = $1::uuid AND s.voided_at IS NULL
        AND s.reversed_at IS NULL AND s.status <> 'cancelled' AND s.is_sample_data IS NOT TRUE
        AND (s.settlement_model = 'load_bookended' OR s.first_load_id IS NOT NULL)
        AND ${stateFilter}
      ORDER BY ${state === "open" ? "s.trip_started_at DESC NULLS LAST, s.created_at DESC" : "s.trip_closed_at DESC"}, s.id DESC
      LIMIT $2 OFFSET $3`,
    // 443.284: OFFSET + the unique id tie-breaker let the client page the WHOLE population (the 200 cap hid tours).
    [companyId, limit, offset]
  );
  // BOARD-29-BATCH: closed state uses a batch path (6 queries total) instead of N×buildTourReadout.
  if (state === "closed") {
    const odoRes = await client.query<{ ok: boolean }>(`SELECT to_regclass('telematics.load_odometer_segments') IS NOT NULL AS ok`);
    const hasOdo = Boolean(odoRes.rows[0]?.ok);
    if (!hasOdo) console.warn("[tour-readout:batch] telematics_load_odometer_segments_unavailable -- miles_real degrades to null for closed tours");
    const rows = await batchBuildClosedTourRows(client, companyId, ids.rows.map((r) => r.id), hasOdo);
    return { rows, total_count };
  }

  const out: TourListRow[] = [];
  for (const { id } of ids.rows) {
    const r = await buildTourReadout(client, companyId, id, null);
    if (!r || !r.tour) continue;
    const live = r.legs.filter((l) => !l.is_cancelled);
    // DISPATCH-NO-HISTORY (owner 2026-09-11): an OPEN tour whose every leg is cancelled or already settled
    // elsewhere (measured: S-2026-0026 = only cancelled 13743) has nothing current on it — it is not a
    // pre-settlement the dispatcher can act on, so it does not appear in the dispatch-visible register.
    // The row itself is retained (void-not-delete); only the projection skips it.
    if (state === "open" && live.length === 0) continue;
    // NEW-10 — the ORIGINAL load that created the (re)settlement: the NB bookend (first_load_id), else
    // the NB leg, else the first leg in NB→TR→SB order. A cancelled original still counts as the origin
    // (it happened), so resolve against ALL legs, not just the live ones.
    const originLeg =
      r.legs.find((l) => r.tour!.first_load_id != null && l.load_id === r.tour!.first_load_id) ??
      r.legs.find((l) => l.trip_type === "NB") ??
      r.legs[0] ?? null;
    out.push({
      settlement_id: r.tour.settlement_id, display_id: r.tour.display_id, settlement_number: r.tour.settlement_number, status: r.tour.status, is_open: r.tour.is_open,
      driver_id: r.tour.driver_id, driver_name: r.tour.driver_name,
      unit_id: r.tour.unit_id, unit_number: r.tour.unit_number, trailer_id: r.tour.trailer_id, trailer_number: r.tour.trailer_number,
      period_start: r.tour.period_start, period_end: r.tour.period_end,
      trip_started_at: r.tour.trip_started_at, trip_closed_at: r.tour.trip_closed_at,
      leg_count: live.length, legs_label: live.map((l) => `${l.trip_type ?? "?"} ${l.load_number}`).join(" → "),
      legs: live.map((l) => ({
        load_id: l.load_id, load_number: l.load_number, trip_type: l.trip_type, status: l.status,
        lane: l.lane, pickup_date: l.pickup_date, delivery_date: l.delivery_date,
        revenue_cents: l.revenue_cents, costs_cents: l.costs_cents, driver_pay_cents: l.driver_pay_cents, margin_cents: l.margin_cents, margin_pct: l.margin_pct,
        miles_practical: l.miles_practical, miles_real: l.miles_real,
        unit_id: l.unit_id, unit_number: l.unit_number, trailer_id: l.trailer_id, trailer_number: l.trailer_number,
      })),
      origin_load_number: originLeg?.load_number ?? null,
      origin_pickup_date: originLeg?.pickup_date ?? null,
      origin_delivery_date: originLeg?.delivery_date ?? null,
      revenue_cents: r.totals?.revenue_cents ?? 0, costs_cents: r.totals?.costs_cents ?? 0, driver_pay_cents: r.totals?.driver_pay_cents ?? 0,
      margin_cents: r.totals?.margin_cents ?? 0, margin_pct: r.totals?.margin_pct ?? null,
      miles_practical: r.totals?.miles_practical ?? 0, miles_real: r.totals?.miles_real ?? null,
      ready_ok: r.ready.filter((x) => x.ok).length, ready_total: r.ready.length, can_close: r.can_close, close_blockers: r.close_blockers,
      driver_net_cents: r.driver_settlement ? r.driver_settlement.net_cents : null,
      company_settlement_id: r.company_settlement?.id ?? null,
      company_settlement_display_id: r.company_settlement?.display_id ?? null,
      tour_id: r.tour.tour_id,
    });
  }
  return { rows: out, total_count };
}

export async function registerTourReadoutRoutes(app: FastifyInstance) {
  const RL = { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } };

  app.get("/api/v1/driver-finance/tours", RL, async (req, reply) => {
    const user = authed(req, reply); if (!user) return;
    const q = toursQuery.safeParse(req.query ?? {}); if (!q.success) return validationError(reply, q.error);
    const { rows, total_count: tourTotalCount, voidedCount } = await withCompany(user.uuid, q.data.operating_company_id, async (client) => {
      const { rows, total_count } = await listTours(client, q.data.operating_company_id, q.data.state, q.data.limit, q.data.offset);
      // R-102-B item 5 ("DEFAULT FILTERS" — owner, ROUND 121: "a list that silently hides is the
      // same class of defect as a badge that never renders"). listTours' own SETL-REVERSED-HIDE
      // WHERE clause permanently excludes cancelled/reversed/voided settlements from this register
      // (an explicit owner ruling — "economically void ... never shown as a live settlement" — not
      // something this PR changes); this count is the disclosure that ruling still owes: how many
      // are hidden, in the SAME state bucket (open/closed) and company, so the register can say
      // "N live, M voided" instead of silently dropping them with no trace.
      const voidedRes = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n
           FROM driver_finance.driver_settlements s
          WHERE s.operating_company_id = $1::uuid
            AND s.is_sample_data IS NOT TRUE
            AND (s.settlement_model = 'load_bookended' OR s.first_load_id IS NOT NULL)
            AND (s.voided_at IS NOT NULL OR s.reversed_at IS NOT NULL OR s.status = 'cancelled')
            AND ${q.data.state === "open" ? "s.trip_closed_at IS NULL" : "s.trip_closed_at IS NOT NULL"}`,
        [q.data.operating_company_id]
      );
      return { rows, total_count, voidedCount: Number(voidedRes.rows[0]?.n ?? 0) };
    });
    // 443.218 F3: count is the real total (from COUNT(*)), not rows.length (the capped page).
    return { state: q.data.state, count: tourTotalCount, voided_count: voidedCount, rows };
  });

  app.get("/api/v1/driver-finance/pre-settlements/:id/readout", RL, async (req, reply) => {
    const user = authed(req, reply); if (!user) return;
    const p = idParams.safeParse(req.params ?? {}); if (!p.success) return validationError(reply, p.error);
    const q = companyQuery.safeParse(req.query ?? {}); if (!q.success) return validationError(reply, q.error);
    const out = await withCompany(user.uuid, q.data.operating_company_id, (client) => buildTourReadout(client, q.data.operating_company_id, p.data.id, null));
    if (!out) return reply.code(404).send({ error: "settlement_not_found" });
    return out;
  });

  app.get("/api/v1/loads/:loadId/tour-readout", RL, async (req, reply) => {
    const user = authed(req, reply); if (!user) return;
    const p = loadParams.safeParse(req.params ?? {}); if (!p.success) return validationError(reply, p.error);
    const q = companyQuery.safeParse(req.query ?? {}); if (!q.success) return validationError(reply, q.error);
    return withCompany(user.uuid, q.data.operating_company_id, async (client) => {
      // ROUND 155.23 (owner P0, restated twice, 2026-09-28): "ONLY CURRENT LOAD DATA AND CURRENT
      // TOUR SETTLEMENT DATA." A load with NO tour_id belongs to NO tour — never assemble one out
      // of a driver's other work (that is exactly how 13609, tour_id NULL, rendered a fabricated
      // 3-leg "tour" pulling in 13614 (closed, a different tour) and 13639 (a third, different
      // tour) — root cause was settlement-creator.service.ts stamping presettlement_link_id onto
      // all three purely because they share a driver, no tour_id check at all). Checked BEFORE any
      // settlement resolution runs, so a NULL tour_id can never fall through to one.
      const subjectRes = await client.query<{ tour_id: string | null; found: boolean }>(
        `SELECT tour_id::text, true AS found FROM mdata.loads WHERE id = $1::uuid AND operating_company_id = $2::uuid AND soft_deleted_at IS NULL`,
        [p.data.loadId, q.data.operating_company_id]
      );
      const subject = subjectRes.rows[0];
      if (!subject) return reply.code(404).send({ error: "load_not_found" });
      if (!subject.tour_id) {
        return { tour: null, reason: "this load is not on a tour", legs: [], costs: [], ready: [], can_close: false, close_blockers: ["this load has no tour_id"], soft_warnings: [] };
      }
      // DISPATCH-NO-HISTORY (owner 2026-09-11): the load's Settlement tab shows the load's OWN tour only. A load
      // that already carries an active line on a locked/closed LIVE settlement is settled — that settlement is
      // its tour, even when a stale presettlement_link_id still points at a later open tour (measured on prod:
      // 13526/13527 → open S-2026-0013 while settled on locked 5779). Then the load's own link; then the dual
      // path load-settlement-summary uses (bookend or any settlement line).
      const r = await client.query<{ settlement_id: string | null; reason: string }>(
        `SELECT COALESCE(
            (SELECT sl.settlement_id::text FROM driver_finance.settlement_lines sl
               JOIN driver_finance.driver_settlements s2 ON s2.id = sl.settlement_id
              WHERE sl.operating_company_id = $2::uuid AND sl.load_id = $1::uuid AND sl.is_active AND sl.voided_at IS NULL
                AND s2.reversed_at IS NULL AND s2.voided_at IS NULL AND s2.status <> 'cancelled'
                AND (s2.trip_closed_at IS NOT NULL OR s2.locked_at IS NOT NULL)
              ORDER BY s2.locked_at DESC NULLS LAST, s2.trip_closed_at DESC NULLS LAST LIMIT 1),
            (SELECT l.presettlement_link_id::text FROM mdata.loads l WHERE l.id = $1::uuid AND l.operating_company_id = $2::uuid),
            (SELECT s.id::text FROM driver_finance.driver_settlements s WHERE s.operating_company_id = $2::uuid AND s.voided_at IS NULL AND (s.first_load_id = $1::uuid OR s.last_load_id = $1::uuid) ORDER BY s.created_at DESC LIMIT 1),
            (SELECT sl.settlement_id::text FROM driver_finance.settlement_lines sl LEFT JOIN driver_finance.driver_bills db ON db.id = sl.source_driver_bill_id WHERE sl.operating_company_id = $2::uuid AND COALESCE(db.load_id, sl.load_id) = $1::uuid ORDER BY sl.created_at DESC LIMIT 1)
          ) AS settlement_id,
          CASE WHEN EXISTS (SELECT 1 FROM mdata.loads l WHERE l.id = $1::uuid AND l.operating_company_id = $2::uuid) THEN 'ok' ELSE 'load_not_found' END AS reason`,
        [p.data.loadId, q.data.operating_company_id]
      );
      const row = r.rows[0];
      if (!row || row.reason !== "ok") return reply.code(404).send({ error: "load_not_found" });
      if (!row.settlement_id) {
        // Honest empty state (register § LDT-5): say WHY, never "No active pre-settlement found".
        return { tour: null, reason: "load not assigned to a tour — the link is automatic at dispatch when a driver is assigned; see Audit", legs: [], costs: [], ready: [], can_close: false, close_blockers: ["no pre-settlement linked to this load"], soft_warnings: [] };
      }
      const out = await buildTourReadout(client, q.data.operating_company_id, row.settlement_id, p.data.loadId, subject.tour_id);
      return out ?? reply.code(404).send({ error: "settlement_not_found" });
    });
  });

  app.post("/api/v1/driver-finance/pre-settlements/:id/close-tour", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const user = authed(req, reply); if (!user) return;
    if (!CLOSE_ROLES.has(String(user.role ?? ""))) return reply.code(403).send({ error: "forbidden", detail: "closing a tour requires an office role" });
    const p = idParams.safeParse(req.params ?? {}); if (!p.success) return validationError(reply, p.error);
    const b = closeBody.safeParse(req.body ?? {}); if (!b.success) return validationError(reply, b.error);
    return withCompany(user.uuid, b.data.operating_company_id, async (client) => {
      const before = await buildTourReadout(client, b.data.operating_company_id, p.data.id, null);
      if (!before) return reply.code(404).send({ error: "settlement_not_found" });
      if (!before.can_close) return reply.code(422).send({ error: "tour_not_closeable", blockers: before.close_blockers, soft_warnings: before.soft_warnings });
      await client.query("BEGIN");
      try {
        const stamped = await stampTripClosedForBookendedSettlement(client as never, { settlementId: p.data.id, operatingCompanyId: b.data.operating_company_id, actorUserId: user.uuid });
        if (!stamped.stamped && stamped.reason !== "already_closed") { await client.query("ROLLBACK"); return reply.code(422).send({ error: `trip_close_${stamped.reason}` }); }
        // BOARD-35: assign the settlement number atomically with trip_closed_at so it is durable
        // even if the GL-posting step (postLoadBookendedSettlementGlAfterClose) fails later.
        // closeSettlementPayRun idempotently skips its own assignment when source_document_ref is set.
        if (stamped.stamped && !before.tour.settlement_number) {
          const nextRef = await allocateNextSettlementSourceDocumentRef(client as unknown as Queryable, b.data.operating_company_id);
          const refResult = await setSettlementSourceDocumentRef(client as unknown as Queryable, {
            operatingCompanyId: b.data.operating_company_id,
            settlementId: p.data.id,
            sourceDocumentRef: nextRef,
            actorUserId: user.uuid,
          });
          if (!refResult) throw new Error(`settlement_number_assign_failed: could not stamp ${nextRef} on ${p.data.id}`);
        }
        const company = await closeCompanySettlementAlongsideDriverSettlement(client as never, { operatingCompanyId: b.data.operating_company_id, driverSettlementId: p.data.id, actorUserId: user.uuid });
        await appendCrudAudit(client as never, user.uuid, "driver_finance.tour.closed_by_office", { operating_company_id: b.data.operating_company_id, settlement_id: p.data.id, soft_warnings_confirmed: before.soft_warnings, company_settlement_id: company.company_settlement_id, legs: before.legs.map((l) => l.load_number) });
        await client.query("COMMIT");
      } catch (e) { await client.query("ROLLBACK"); throw e; }
      // ROUND 137 fix (USMCA-LOAD-BOOKENDED-SETTLEMENTS-NEVER-POST-GL): same post-commit
      // sequencing as tour-close.routes.ts's driver-facing close -- the trip-close transaction
      // above has already committed, so it's safe for closeSettlementPayRun to read the
      // settlement's now-current status. Fail-soft: this office close already succeeded either
      // way; a posting hiccup here must not turn into a 500 for the user.
      await postLoadBookendedSettlementGlAfterClose({
        operatingCompanyId: b.data.operating_company_id,
        settlementId: p.data.id,
        actorUserId: user.uuid,
      });
      const after = await buildTourReadout(client, b.data.operating_company_id, p.data.id, null);
      return { closed: true, readout: after };
    });
  });
}
