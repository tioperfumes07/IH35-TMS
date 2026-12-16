#!/usr/bin/env tsx
/**
 * Books the November 6 – December 14 All-Ways Track loads that are not in USMCA yet.
 * October and earlier are already in the app. August and September are out of scope.
 *
 * Writer: bookLoadOnClient(..., { source: "historical_backfill" }).
 * Scheduled dates only. No invented arrive/depart times. $0 linehaul stays $0.
 * A Faro match marked probable is noted, not joined. Load 13800 keeps the
 * All-Ways Track customer (LOGIMAX); the Faro debtor name is not substituted.
 */
import { readFileSync } from "node:fs";
import "../../apps/backend/src/dispatch/load-transition-bootstrap.js";
import { withCurrentUser } from "../../apps/backend/src/auth/db.js";
import { setScopedCompanyContext } from "../../apps/backend/src/_helpers/scoped-company-context.js";
import { bookLoadOnClient, type BookLoadInput, type BookLoadStop } from "../../apps/backend/src/dispatch/book-load.service.js";
import { createHistoricalDriverBill } from "../../apps/backend/src/driver-finance/historical-driver-bill-backfill.service.js";
import { deliverLoadThroughDispatch, stampStopsFromTracking } from "../../apps/backend/src/driver-finance/settlement-creator-deliver.js";
import { geocodeStopsBackfill } from "../../apps/backend/src/telematics/stops-geocode-backfill.service.js";

const USMCA = "5c854333-6ea5-4faa-af31-67cb272fef80";
const OWNER = "e4117991-d2c0-406d-8cda-74e98d95bccd";

type StopIn = {
  stop_type: "pickup" | "delivery";
  sequence_number: number;
  city: string;
  state: string;
  postal_code: string;
  facility_name: string;
  date: string;
  leg_miles: number | null;
};
type LoadIn = {
  load_number: string;
  status: "dispatched" | "delivered_pending_docs";
  /** Truck is already in motion on a newer load. Book this one as the next assignment. */
  hold?: boolean;
  customer_id: string | null;
  customer_name: string;
  driver_id: string;
  driver_inactive: boolean;
  unit_id: string;
  truck: string;
  trailer: string;
  wo: string;
  trip_type: "NB" | "SB" | "TR";
  linehaul: number | null;
  driver_pay: number | null;
  loaded_miles: number | null;
  empty_miles: number | null;
  settlement_no: string;
  faro: string;
  faro_probable: string;
  gaps: string;
  stops: StopIn[];
};

function cents(n: number): number {
  return Math.round(n * 100);
}

/** A completed All-Ways Track load is delivered before the truck's next load is booked. */
async function deliverCompleted(client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }, loadId: string, load: LoadIn): Promise<string> {
  const cur = await client.query(
    `SELECT status::text AS status FROM mdata.loads WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
    [loadId, USMCA],
  );
  const status = String(cur.rows[0]?.status ?? "");
  if (status === "delivered_pending_docs" || status === "completed_docs_received" || status === "invoiced" || status === "closed") {
    return status;
  }
  const deliveryDate = [...load.stops].reverse().find((s) => s.stop_type === "delivery")?.date ?? null;
  const pickupDate = load.stops.find((s) => s.stop_type === "pickup")?.date ?? null;
  await stampStopsFromTracking(client as never, loadId, USMCA, { pickupDate, deliveryDate });
  await deliverLoadThroughDispatch(client as never, OWNER, USMCA, loadId, deliveryDate);
  return "delivered_pending_docs";
}

function notes(load: LoadIn): string {
  const faro = load.faro
    ? `Faro invoice ${load.faro} (exact work-order match)`
    : load.faro_probable
      ? `Faro invoice ${load.faro_probable} is probable only and is not joined`
      : "no Faro invoice on the All-Ways Track row";
  return [
    `All-Ways Track load ${load.load_number}`,
    load.settlement_no ? `settlement ${load.settlement_no}` : "no settlement number",
    `work order ${load.wo}`,
    faro,
    load.gaps ? `flags: ${load.gaps}` : "",
  ].filter(Boolean).join(". ");
}

const limitArg = process.argv.find((a) => a.startsWith("--limit="));
const limit = limitArg ? Number(limitArg.split("=")[1]) : 78;
const file = process.argv.find((a) => a.endsWith(".json")) ?? "/tmp/nov-dec-loads.json";
const loads = (JSON.parse(readFileSync(file, "utf8")) as LoadIn[]).slice(0, limit);
const started = Date.now();
const report: string[] = [];

await withCurrentUser(OWNER, async (client) => {
  await setScopedCompanyContext(client, OWNER, USMCA);
  for (const name of ["American Group, LLC", "CLG Truckload Solutions, LLC"]) {
    const found = await client.query<{ id: string }>(
      `SELECT id::text FROM mdata.customers
        WHERE operating_company_id = $1::uuid AND lower(customer_name) = lower($2) AND is_sample_data IS NOT TRUE
        LIMIT 1`,
      [USMCA, name],
    );
    if (found.rows[0]) continue;
    const ins = await client.query<{ id: string }>(
      `INSERT INTO mdata.customers (customer_name, operating_company_id, is_sample_data)
       VALUES ($1, $2::uuid, false) RETURNING id::text`,
      [name, USMCA],
    );
    report.push(`CUSTOMER created ${name} ${ins.rows[0]!.id}`);
  }
  const again = await client.query<{ id: string; customer_name: string }>(
    `SELECT id::text, customer_name FROM mdata.customers
      WHERE operating_company_id = $1::uuid AND is_sample_data IS NOT TRUE
        AND lower(customer_name) IN ('american group, llc', 'clg truckload solutions, llc')`,
    [USMCA],
  );
  for (const row of again.rows) {
    for (const load of loads) {
      if (!load.customer_id && load.customer_name.toLowerCase() === row.customer_name.toLowerCase()) {
        load.customer_id = row.id;
      }
    }
  }
});

let created = 0;
let skipped = 0;
let failed = 0;

for (const load of loads) {
  if (!load.customer_id) {
    failed += 1;
    report.push(`FAIL ${load.load_number} no customer`);
    continue;
  }
  try {
    const outcome = await withCurrentUser(OWNER, async (client) => {
      const existing = await client.query<{ id: string }>(
        `SELECT id::text FROM mdata.loads
          WHERE operating_company_id = $1::uuid AND load_number = $2 AND soft_deleted_at IS NULL LIMIT 1`,
        [USMCA, load.load_number],
      );
      if (existing.rows[0]) {
        const id = existing.rows[0].id;
        const delivered = load.status === "delivered_pending_docs" ? await deliverCompleted(client as never, id, load) : "left dispatched";
        return { kind: "skip" as const, id, delivered };
      }

      const linehaul = load.linehaul ?? 0;
      const stops: BookLoadStop[] = load.stops.map((s) => ({
        stop_type: s.stop_type,
        sequence_number: s.sequence_number,
        city: s.city,
        state: s.state,
        country: "US",
        postal_code: s.postal_code || undefined,
        facility_name: s.facility_name,
        leg_miles: s.leg_miles ?? undefined,
        scheduled_arrival_at: `${s.date}T12:00:00.000Z`,
        time_window_type: "appointment",
      }));
      const input: BookLoadInput = {
        requestingUserUuid: OWNER,
        requestingUserRole: "Owner",
        operating_company_id: USMCA,
        customer_id: load.customer_id,
        status: load.hold ? "assigned_not_dispatched" : load.status,
        book_without_dispatch: load.hold === true,
        trip_type: load.trip_type,
        load_number: load.load_number,
        requested_load_number: load.load_number,
        live_load_number: load.load_number,
        customer_wo_number: load.wo,
        customer_po_number: load.wo,
        is_sample_data: false,
        notes: notes(load),
        charges: [{ code: "linehaul", amount_cents: cents(linehaul) }],
        authorizedZeroRevenue: linehaul === 0,
        stops,
        save_mode: "book_dispatch",
        assigned_unit_id: load.unit_id,
        assigned_primary_driver_id: load.driver_id,
        trailer_type: "refrigerated_van",
        trailer_choice: load.trailer
          ? { kind: "customer", trailer_number: load.trailer }
          : { kind: "none" },
        miles_practical: (load.loaded_miles ?? 0) + (load.empty_miles ?? 0),
        miles_deadhead: load.empty_miles,
        mileage_source: "History",
        presettlement_linked_by_caller: true,
        historical_import_driver_id: load.driver_inactive ? load.driver_id : undefined,
        historical_import_reason: load.driver_inactive
          ? `All-Ways Track load ${load.load_number} already ran; the driver record is inactive`
          : undefined,
        inbound_source: load.driver_inactive
          ? { system: "alwaystrack", company_code: "USMCA", reference: load.load_number }
          : undefined,
        override_reason: `All-Ways Track load ${load.load_number} already ran (${load.status})`,
        override_rules: [
          { rule_code: "WF-HOS-VIOLATION", reason: `Historical load ${load.load_number}` },
          { rule_code: "WF-MED-CARD-MISSING", reason: `Historical load ${load.load_number}`, subject: "historical" },
        ],
      };
      const booked = await bookLoadOnClient(client, input, { source: "historical_backfill" });
      if (booked.result.kind === "error") {
        return { kind: "error" as const, payload: booked.result.payload };
      }
      const loadId = String(booked.result.row.id);
      let bill = "no driver pay on the All-Ways Track row";
      let delivered = "left dispatched";
      if (load.status === "delivered_pending_docs") {
        delivered = await deliverCompleted(client as never, loadId, load);
      }
      if (load.driver_pay && load.driver_pay > 0 && load.settlement_no) {
        const written = await createHistoricalDriverBill(client as never, {
          operating_company_id: USMCA,
          load_id: loadId,
          load_number: load.load_number,
          driver_id: load.driver_id,
          team_driver_id: null,
          gross_amount_cents: cents(load.driver_pay),
          source_document_ref: load.settlement_no,
          requesting_user_uuid: OWNER,
        });
        bill = written.outcome === "refused" ? `refused ${written.reason}` : written.outcome;
      }
      return { kind: "created" as const, id: loadId, bill, delivered, after: booked.afterCommit };
    });

    if (outcome.kind === "skip") {
      skipped += 1;
      const line = `SKIP ${load.load_number} ${outcome.delivered}`;
      report.push(line);
      console.log(line);
    } else if (outcome.kind === "error") {
      failed += 1;
      const line = `FAIL ${load.load_number} ${JSON.stringify(outcome.payload).slice(0, 500)}`;
      report.push(line);
      console.log(line);
    } else {
      created += 1;
      outcome.after();
      const line = `OK ${load.load_number} ${outcome.id} bill=${outcome.bill} ${outcome.delivered}`;
      report.push(line);
      console.log(line);
      await geocodeStopsBackfill(OWNER, USMCA, outcome.id).catch((err: unknown) => {
        report.push(`GEOCODE ${load.load_number} ${err instanceof Error ? err.message : String(err)}`);
      });
    }
  } catch (err) {
    failed += 1;
    report.push(`FAIL ${load.load_number} ${err instanceof Error ? err.message : String(err)}`);
  }
}

const seconds = (Date.now() - started) / 1000;
console.log(report.join("\n"));
console.log(`SUMMARY created=${created} skipped=${skipped} failed=${failed} seconds=${seconds.toFixed(1)} loads=${loads.length}`);
if (failed > 0) process.exitCode = 1;
