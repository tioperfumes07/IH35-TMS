/**
 * Always Track load-file shortfall for the 73 posted company settlements 5826–5906.
 *
 * No card export covers 2026-10-01..2026-12-14. loads.csv fuel and driver_reimb_exp are the
 * control at load grain. This posts only the shortfall (live < csv), never the full CSV amount
 * on top of fuel already on the load, and never reduces an overage.
 *
 * Fuel goes through insertOfficeFuelPurchaseInClientTx (the office fuel writer, source manual,
 * reference AWT-LOAD-FILE-{load} — not a card authorization). Expenses go through
 * createExpenseInClientTx. One transaction. Load confirmation stays proposed (443.288).
 *
 *   npx tsx scripts/feed/post-awt-company-settlement-load-shortfall.mts            # plan only
 *   npx tsx scripts/feed/post-awt-company-settlement-load-shortfall.mts --probe    # one of each, then rollback
 *   npx tsx scripts/feed/post-awt-company-settlement-load-shortfall.mts --apply    # one batch, then remeasure
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getPool } from "../../apps/backend/src/auth/db.js";
import { withCompanyScope } from "../../apps/backend/src/accounting/db-scope.js";
import { createExpenseInClientTx } from "../../apps/backend/src/accounting/expense-writer.service.js";
import {
  COMPANY_NET_OMITS_INCOME_DEDUCTION_SQL,
  NET_REVENUE_DEDUCTION_LINE_TYPES,
  NET_REVENUE_SALARY_LINE_TYPES,
  namedLineDocumentsContainedInLoadLumpCte,
  reimbursementContainedInLoadExpensesCte,
} from "../../apps/backend/src/accounting/company-settlement-report.service.js";
import { enteredFuelRowHash } from "../../apps/backend/src/fuel/fuel-provider-reference.js";
import { insertOfficeFuelPurchaseInClientTx } from "../../apps/backend/src/fuel/office-fuel-purchase.service.js";
import { appendCrudAudit } from "../../apps/backend/src/audit/crud-audit.js";

const USMCA = "5c854333-6ea5-4faa-af31-67cb272fef80";
const OWNER = "e4117991-d2c0-406d-8cda-74e98d95bccd";
const REFUSED = ["5858", "5873", "5874", "5875", "5878", "5879", "5883", "5898"];
const PROPOSED_FUEL_LOADS = new Set(["13735", "13738", "13736", "13727", "13746", "13729", "13758"]);
const DO_NOT_TOUCH_LINE_HAUL = new Set(["13750", "13784"]);
const LOADS_CSV = process.env.AWT_LOADS_CSV ?? "/tmp/awt-seed/loads.csv";
const SETTLEMENTS_CSV = process.env.AWT_SETTLEMENTS_CSV ?? "/tmp/awt-seed/settlements.csv";

const APPLY = process.argv.includes("--apply");
const PROBE = process.argv.includes("--probe");

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell.length || row.length) { row.push(cell); rows.push(row); }
  const header = rows[0] ?? [];
  return rows.slice(1).filter((r) => r.some((x) => x !== "")).map((r) => {
    const o: Record<string, string> = {};
    header.forEach((h, i) => { o[h] = r[i] ?? ""; });
    return o;
  });
}

function dollarsToCents(raw: string | undefined): number | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

type LoadPlan = {
  loadNumber: string;
  loadId: string;
  unitId: string | null;
  driverId: string | null;
  date: string;
  csvFuel: number | null;
  liveFuel: number;
  fuelShort: number;
  csvExp: number | null;
  liveExp: number;
  expShort: number;
  fuelAction: string;
  expAction: string;
};

function fuelRef(loadNumber: string) {
  return `AWT-LOAD-FILE-${loadNumber}`;
}
function fuelNote(loadNumber: string) {
  return `Load ${loadNumber}: Always Track load file fuel total shortfall, not a card swipe`;
}
function expMemo(loadNumber: string) {
  return `Load ${loadNumber}: Always Track load file driver reimbursed expense shortfall, not a card swipe`;
}

async function loadPlans(client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: any[] }> }): Promise<{ plans: LoadPlan[]; overages: string[] }> {
  const csvLoads = parseCsv(fs.readFileSync(LOADS_CSV, "utf8"));
  const byLoad = new Map(csvLoads.map((r) => [String(r.awt_load_no).trim(), r]));
  const cs = await client.query(
    `SELECT c.id::text AS id, c.display_id
       FROM accounting.company_settlements c
      WHERE c.operating_company_id = $1::uuid
        AND c.voided_at IS NULL
        AND c.display_id ~ '^[0-9]+$'
        AND c.display_id::int BETWEEN 5826 AND 5906
        AND NOT (c.display_id = ANY($2::text[]))`,
    [USMCA, REFUSED],
  );
  const links = await client.query(
    `SELECT l.load_number, l.id::text AS load_id,
            l.assigned_unit_id::text AS unit_id,
            l.assigned_primary_driver_id::text AS driver_id
       FROM accounting.company_settlement_driver_settlements csds
       JOIN driver_finance.settlement_lines sl ON sl.settlement_id = csds.driver_settlement_id
       JOIN mdata.loads l ON l.id = sl.load_id AND l.operating_company_id = $2::uuid
      WHERE csds.company_settlement_id = ANY($1::uuid[])
        AND sl.load_id IS NOT NULL AND sl.is_active = true
        AND l.soft_deleted_at IS NULL
      GROUP BY l.load_number, l.id, l.assigned_unit_id, l.assigned_primary_driver_id`,
    [cs.rows.map((r) => r.id), USMCA],
  );
  const loadIds = links.rows.map((r) => r.load_id);
  const fuel = await client.query(
    `SELECT load_id::text, COALESCE(SUM(ROUND(total_cost * 100)::bigint), 0)::text AS cents
       FROM fuel.fuel_transactions
      WHERE operating_company_id = $1::uuid AND load_id = ANY($2::uuid[])
        AND voided_at IS NULL AND archived_at IS NULL
      GROUP BY load_id`,
    [USMCA, loadIds],
  );
  const exp = await client.query(
    `SELECT e.load_id::text, COALESCE(SUM(ROUND(e.total_amount_cents)::bigint), 0)::text AS cents
       FROM accounting.expenses e
      WHERE e.operating_company_id = $1::uuid AND e.load_id = ANY($2::uuid[]) AND e.voided_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM fuel.fuel_transactions eft
           WHERE eft.id = e.source_fuel_transaction_id
             AND eft.operating_company_id = $1::uuid
             AND eft.load_id = ANY($2::uuid[])
             AND eft.voided_at IS NULL AND eft.archived_at IS NULL
        )
      GROUP BY e.load_id`,
    [USMCA, loadIds],
  );
  const fuelBy = new Map(fuel.rows.map((r) => [r.load_id, Number(r.cents)]));
  const expBy = new Map(exp.rows.map((r) => [r.load_id, Number(r.cents)]));
  const plans: LoadPlan[] = [];
  const overages: string[] = [];
  for (const r of links.rows) {
    if (DO_NOT_TOUCH_LINE_HAUL.has(r.load_number)) continue;
    const csv = byLoad.get(r.load_number);
    const csvFuel = csv ? dollarsToCents(csv.fuel) : null;
    const csvExp = csv ? dollarsToCents(csv.driver_reimb_exp) : null;
    const liveFuel = fuelBy.get(r.load_id) ?? 0;
    const liveExp = expBy.get(r.load_id) ?? 0;
    const date = (csv?.delivery_date || csv?.pickup_date || csv?.ship_date || "").slice(0, 10);
    let fuelAction = "none";
    let expAction = "none";
    let fuelShort = 0;
    let expShort = 0;
    if (!csv) { fuelAction = "no_csv_row"; expAction = "no_csv_row"; }
    else {
      if (csvFuel == null) fuelAction = "csv_blank";
      else if (liveFuel > csvFuel) {
        fuelAction = "overage";
        overages.push(`fuel load ${r.load_number} live ${liveFuel} csv ${csvFuel} over ${liveFuel - csvFuel}`);
      } else if (liveFuel < csvFuel) {
        if (PROPOSED_FUEL_LOADS.has(r.load_number)) fuelAction = "skip_proposed_fuel_load";
        else if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fuelAction = "no_date";
        else { fuelAction = "shortfall"; fuelShort = csvFuel - liveFuel; }
      } else fuelAction = "match";
      if (csvExp == null) expAction = "csv_blank";
      else if (liveExp > csvExp) {
        expAction = "overage";
        overages.push(`exp load ${r.load_number} live ${liveExp} csv ${csvExp} over ${liveExp - csvExp}`);
      } else if (liveExp < csvExp) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) expAction = "no_date";
        else { expAction = "shortfall"; expShort = csvExp - liveExp; }
      } else expAction = "match";
    }
    if (fuelShort > 0 || expShort > 0 || fuelAction === "overage" || expAction === "overage") {
      plans.push({
        loadNumber: r.load_number, loadId: r.load_id, unitId: r.unit_id, driverId: r.driver_id, date,
        csvFuel, liveFuel, fuelShort, csvExp, liveExp, expShort, fuelAction, expAction,
      });
    }
  }
  return { plans, overages };
}

export async function writeCompanySettlementFoot(client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: any[] }> }, outPath: string) {
  const headers = parseCsv(fs.readFileSync(SETTLEMENTS_CSV, "utf8")).filter((r) => r.settlement_type === "company");
  const byNo = new Map(headers.map((r) => [String(r.settlement_no).trim(), r]));
  const lineTypes = [...NET_REVENUE_SALARY_LINE_TYPES, ...NET_REVENUE_DEDUCTION_LINE_TYPES];
  const res = await client.query(
    `
      WITH cs AS (
        SELECT c.id, c.display_id
        FROM accounting.company_settlements c
        WHERE c.operating_company_id = $1::uuid
          AND c.voided_at IS NULL
          AND c.display_id ~ '^[0-9]+$'
          AND c.display_id::int BETWEEN 5826 AND 5906
          AND NOT (c.display_id = ANY($2::text[]))
      ),
      links AS (
        SELECT DISTINCT csds.company_settlement_id AS cs_id, csds.driver_settlement_id AS ds_id
        FROM accounting.company_settlement_driver_settlements csds
        JOIN cs ON cs.id = csds.company_settlement_id
      ),
      cs_loads AS (
        SELECT DISTINCT lk.cs_id, sl.load_id
        FROM links lk
        JOIN driver_finance.settlement_lines sl ON sl.settlement_id = lk.ds_id
        WHERE sl.load_id IS NOT NULL AND sl.is_active = true
      ),
      revenue AS (
        SELECT cl.cs_id,
          SUM(COALESCE(
            (SELECT SUM(ROUND(lcl.amount_cents)::bigint)
             FROM dispatch.load_charge_lines lcl
             WHERE lcl.load_id = cl.load_id AND lcl.operating_company_id = $1::uuid AND lcl.is_active = true),
            l.rate_total_cents
          )) AS cents
        FROM cs_loads cl
        JOIN mdata.loads l ON l.id = cl.load_id
        GROUP BY cl.cs_id
      ),
      line_cost AS (
        SELECT lk.cs_id, SUM(ROUND(sl.amount * 100)::bigint) AS cents
        FROM links lk
        JOIN driver_finance.settlement_lines sl ON sl.settlement_id = lk.ds_id
        JOIN driver_finance.driver_settlements ds ON ds.id = sl.settlement_id AND ds.operating_company_id = $1::uuid
        WHERE sl.is_active = true AND sl.line_type = ANY($3::text[])
          AND ${COMPANY_NET_OMITS_INCOME_DEDUCTION_SQL}
        GROUP BY lk.cs_id
      ),
      ${reimbursementContainedInLoadExpensesCte()},
      ${namedLineDocumentsContainedInLoadLumpCte()},
      fuel AS (
        SELECT cl.cs_id, SUM(ROUND(ft.total_cost * 100)::bigint) AS cents
        FROM cs_loads cl
        JOIN fuel.fuel_transactions ft ON ft.load_id = cl.load_id AND ft.operating_company_id = $1::uuid
          AND ft.voided_at IS NULL AND ft.archived_at IS NULL
        GROUP BY cl.cs_id
      ),
      expense AS (
        SELECT cl.cs_id, SUM(ROUND(e.total_amount_cents)::bigint) AS cents
        FROM cs_loads cl
        JOIN accounting.expenses e ON e.load_id = cl.load_id AND e.operating_company_id = $1::uuid AND e.voided_at IS NULL
        WHERE NOT EXISTS (
          SELECT 1 FROM fuel.fuel_transactions eft
          WHERE eft.id = e.source_fuel_transaction_id
            AND eft.operating_company_id = $1::uuid
            AND eft.load_id = ANY(ARRAY(SELECT cl2.load_id FROM cs_loads cl2 WHERE cl2.cs_id = cl.cs_id))
            AND eft.voided_at IS NULL AND eft.archived_at IS NULL
        )
        GROUP BY cl.cs_id
      )
      SELECT cs.display_id,
             COALESCE(r.cents, 0)::text AS inv,
             COALESCE(f.cents, 0)::text AS fuel,
             (COALESCE(x.cents, 0) - COALESCE(nc.contained_cents, 0))::text AS exp,
             (COALESCE(r.cents, 0) - (COALESCE(lc.cents, 0) - COALESCE(rc.contained_cents, 0)) - COALESCE(f.cents, 0) - (COALESCE(x.cents, 0) - COALESCE(nc.contained_cents, 0)))::text AS net,
             COALESCE(nc.contained_cents, 0)::text AS named_contained
      FROM cs
      LEFT JOIN revenue r ON r.cs_id = cs.id
      LEFT JOIN line_cost lc ON lc.cs_id = cs.id
      LEFT JOIN reimb_contained rc ON rc.cs_id = cs.id
      LEFT JOIN fuel f ON f.cs_id = cs.id
      LEFT JOIN expense x ON x.cs_id = cs.id
      LEFT JOIN named_line_contained nc ON nc.cs_id = cs.id
      ORDER BY cs.display_id::int
    `,
    [USMCA, REFUSED, lineTypes],
  );
  let invM = 0, fuelM = 0, expM = 0, netM = 0, all4 = 0, containedSum = 0;
  const lines: string[] = [];
  const contained: string[] = [];
  const absent: string[] = [];
  const seen = new Set(res.rows.map((r) => r.display_id));
  for (let n = 5826; n <= 5906; n++) {
    const id = String(n);
    if (!seen.has(id)) absent.push(id);
  }
  for (const r of res.rows) {
    const csv = byNo.get(r.display_id);
    const csvInv = Math.abs(dollarsToCents(csv?.invoiced) ?? 0);
    const csvFuel = Math.abs(dollarsToCents(csv?.fuel) ?? 0);
    const csvExp = Math.abs(dollarsToCents(csv?.expenses) ?? 0);
    const csvNet = dollarsToCents(csv?.net_revenue) ?? 0;
    const liveInv = Number(r.inv);
    const liveFuel = Number(r.fuel);
    const liveExp = Number(r.exp);
    const liveNet = Number(r.net);
    const dInv = liveInv - csvInv;
    const dFuel = liveFuel - csvFuel;
    const dExp = liveExp - csvExp;
    const dNet = liveNet - csvNet;
    if (dInv === 0) invM++;
    if (dFuel === 0) fuelM++;
    if (dExp === 0) expM++;
    if (dNet === 0) netM++;
    if (dInv === 0 && dFuel === 0 && dExp === 0 && dNet === 0) all4++;
    const namedContained = Number(r.named_contained);
    if (namedContained > 0) {
      containedSum += namedContained;
      contained.push(`NAMED_CONTAINED ${r.display_id} ${namedContained}`);
    }
    if (dInv !== 0 || dFuel !== 0 || dExp !== 0 || dNet !== 0) {
      lines.push(
        `MISMATCH ${r.display_id} csv_inv=${csvInv} live_inv=${liveInv} d_inv=${dInv} csv_fuel=${csvFuel} live_fuel=${liveFuel} d_fuel=${dFuel} csv_exp=${csvExp} live_exp=${liveExp} d_exp=${dExp} csv_net=${csvNet} live_net=${liveNet} d_net=${dNet}`,
      );
    }
  }
  const body = [
    `RUN company-settlement-foot remeasure`,
    `branch cursor/seed-nov-dec-awt-loads-8dac`,
    `formula live_net = invoiced(charge lines or rate_total) - salary line types (${NET_REVENUE_SALARY_LINE_TYPES.join(", ")}) - deduction line types (${NET_REVENUE_DEDUCTION_LINE_TYPES.join(", ")}) except a deduction whose posting account is Income (admin fee credits 7200) and except reimbursement cents already inside that load's driver-reimbursed-expense shortfall - fuel.fuel_transactions on those loads - accounting.expenses on those loads excluding the fuel-transaction twin and excluding named AWT-SL- cents that load's shortfall lump already holds (AWT-REIMB- remainders stay)`,
    `CSV fuel and expenses stored negative; compared as absolute cents. CSV net kept signed.`,
    `ALREADY posted in window display_id 5826..5906 voided_at IS NULL: ${res.rows.length}`,
    `MATCH invoiced=${invM} fuel=${fuelM} expenses=${expM} net=${netM} all_four=${all4} of ${res.rows.length}`,
    `MISMATCH count=${lines.length}`,
    ...lines,
    `NAMED_CONTAINED_SUM ${containedSum}`,
    ...contained,
    `NOT IN POSTED SET (refused or absent): ${absent.join(",")}`,
    `REFUSED left untouched: ${REFUSED.join(",")}`,
  ].join("\n");
  fs.writeFileSync(outPath, body + "\n");
  console.log(body.split("\n").slice(0, 8).join("\n"));
  console.log(`wrote ${outPath} mismatch_lines=${lines.length}`);
  return { invM, fuelM, expM, netM, all4, n: res.rows.length, mismatches: lines };
}

async function main() {
  if (!process.env.DATABASE_URL) {
    const urlFile = "/tmp/dburl";
    if (fs.existsSync(urlFile)) process.env.DATABASE_URL = fs.readFileSync(urlFile, "utf8").trim();
  }
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL required");

  const result = await withCompanyScope(OWNER, USMCA, async (client) => {
    const { plans, overages } = await loadPlans(client);
    const fuelRows = plans.filter((p) => p.fuelShort > 0);
    const expRows = plans.filter((p) => p.expShort > 0);
    const fuelCents = fuelRows.reduce((s, p) => s + p.fuelShort, 0);
    const expCents = expRows.reduce((s, p) => s + p.expShort, 0);
    console.log(JSON.stringify({
      loads_in_plan: plans.length,
      fuel_short_loads: fuelRows.length,
      fuel_short_cents: fuelCents,
      exp_short_loads: expRows.length,
      exp_short_cents: expCents,
      overage_lines: overages.length,
      apply: APPLY,
      probe: PROBE,
    }));
    if (!APPLY && !PROBE) {
      console.log("PLAN ONLY. No write.");
      for (const o of overages) console.log("OVERAGE " + o);
      return { wrote: false, overages };
    }

    const item = await client.query(
      `SELECT i.id::text AS item_id, i.default_expense_account_id::text AS account_id, a.account_number
         FROM catalogs.items i
         JOIN catalogs.accounts a ON a.id = i.default_expense_account_id
        WHERE i.operating_company_id = $1::uuid AND i.deactivated_at IS NULL
          AND i.item_name = 'Miscellaneous Expense'
        LIMIT 1`,
      [USMCA],
    );
    const categoryAccountId = item.rows[0]?.account_id as string | undefined;
    const itemId = item.rows[0]?.item_id as string | undefined;
    if (!categoryAccountId || !itemId) throw new Error("Miscellaneous Expense item is not in this company");

    const todoFuel = PROBE ? fuelRows.slice(0, 1) : fuelRows;
    const todoExp = PROBE ? expRows.slice(0, 1) : expRows;
    let fuelWritten = 0;
    let expWritten = 0;
    const fuelIds: string[] = [];

    for (const p of todoFuel) {
      const ref = fuelRef(p.loadNumber);
      const existing = await client.query(
        `SELECT id::text FROM fuel.fuel_transactions
          WHERE operating_company_id = $1::uuid AND transaction_reference = $2
            AND load_id = $3::uuid AND voided_at IS NULL AND archived_at IS NULL
          LIMIT 1`,
        [USMCA, ref, p.loadId],
      );
      if (existing.rows[0]) {
        console.log(`FUEL exists ${ref}`);
        continue;
      }
      const id = await insertOfficeFuelPurchaseInClientTx(client, {
        operatingCompanyId: USMCA,
        transactionAt: `${p.date}T18:00:00.000Z`,
        loadId: p.loadId,
        driverId: p.driverId,
        unitId: p.unitId,
        trailerId: null,
        vendorId: null,
        fuelCardId: null,
        fuelType: "diesel",
        gallons: null,
        pricePerGallon: null,
        totalCost: p.fuelShort / 100,
        locationCity: null,
        locationState: null,
        transactionReference: ref,
        notes: fuelNote(p.loadNumber),
        loadExemptionReason: null,
        createdByUserId: OWNER,
        sourceDocId: null,
        sourceRowHash: enteredFuelRowHash(USMCA, null, ref, "diesel"),
        locationId: null,
      });
      if (!id) throw new Error(`fuel insert returned no id for load ${p.loadNumber}`);
      await appendCrudAudit(client, OWNER, "fuel.transaction.manual_create", {
        resource_type: "fuel.fuel_transactions",
        resource_id: id,
        operating_company_id: USMCA,
        amount_cents: p.fuelShort,
        fuel_type: "diesel",
        load_id: p.loadId,
        load_number: p.loadNumber,
        source: "Always Track load file loads.csv, not a card swipe",
        transaction_reference: ref,
      }, "info", "AWT-LOAD-FILE-SHORTFALL");
      fuelWritten++;
      fuelIds.push(id);
    }

    for (const p of todoExp) {
      const memo = expMemo(p.loadNumber);
      const existing = await client.query(
        `SELECT id::text FROM accounting.expenses
          WHERE operating_company_id = $1::uuid AND load_id = $2::uuid AND memo = $3 AND voided_at IS NULL
          LIMIT 1`,
        [USMCA, p.loadId, memo],
      );
      if (existing.rows[0]) {
        console.log(`EXP exists load ${p.loadNumber}`);
        continue;
      }
      const created = await createExpenseInClientTx(client, {
        operating_company_id: USMCA,
        expense_date: p.date,
        amount_cents: p.expShort,
        memo,
        load_id: p.loadId,
        unit_id: p.unitId,
        driver_id: p.driverId,
        expense_category_code: "MISC",
        category_account_id: categoryAccountId,
        item_id: itemId,
        is_company_expense: true,
        is_reimbursable: false,
        is_sample_data: false,
        vendor_document_number: `AWT-LOAD-FILE-${p.loadNumber}-EXP`,
      }, OWNER);
      if (!created || "expense_id" in created === false) {
        throw new Error(`expense refused load ${p.loadNumber}: ${JSON.stringify(created)}`);
      }
      expWritten++;
    }

    if (PROBE) {
      console.log(JSON.stringify({ probe_fuel_ids: fuelIds, fuelWritten, expWritten }));
      throw new Error("PROBE_ROLLBACK");
    }
    return { wrote: true, fuelWritten, expWritten, fuelCents, expCents, overages };
  });

  if (APPLY && result && (result as { wrote?: boolean }).wrote) {
    await withCompanyScope(OWNER, USMCA, async (client) => {
      await writeCompanySettlementFoot(client, "/tmp/company-settlement-foot-after.log");
    });
    console.log(JSON.stringify(result));
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  let exitCode = 0;
  main()
    .catch((err) => {
      if (String(err?.message) === "PROBE_ROLLBACK") {
        console.log("probe rolled back");
        exitCode = 0;
        return;
      }
      console.error(err);
      exitCode = 1;
    })
    .finally(async () => {
      await getPool().end().catch(() => undefined);
      process.exit(exitCode);
    });
}
