#!/usr/bin/env tsx
/**
 * Oct–Dec company settlements whose Faro discount equals the Always Track
 * company Quick Pay, posted through seedFaroPurchaseReport (createPurchaseDraft
 * + postPurchase). One engine purchase per Faro purchase date among those
 * invoices. A settlement is included only when every one of its loads has one
 * exact Faro row, the row's net advance equals gross − escrow − discount −
 * misc, chargeback is 0, and the sum of discount cents equals the company
 * header |Quick Pay|. Refused settlements stay out. APPLY=1 commits; otherwise
 * the engine runs inside a transaction it rolls back.
 *
 * Does not write settlement lines, fuel, GPS, or a journal entry by hand.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { withCompanyScope } from "../../apps/backend/src/accounting/db-scope.js";
import { computeCompanySettlementNetRevenueCents } from "../../apps/backend/src/accounting/company-settlement-report.service.js";
import { seedFaroPurchaseReport } from "../../apps/backend/src/factoring/faro-purchase-report-seed.service.js";

const USMCA = "5c854333-6ea5-4faa-af31-67cb272fef80";
const OWNER = "e4117991-d2c0-406d-8cda-74e98d95bccd";
const REFUSED = new Set(["5858", "5873", "5874", "5875", "5878", "5879", "5883", "5898"]);
const FUEL_SHORT = ["5826", "5830", "5832", "5833", "5834", "5836"];
const SEED = process.env.AWT_SEED_DIR ?? "/tmp/awt-seed";
const LOG = "/tmp/continue-oct-dec.log";
const APPLY = process.env.APPLY === "1";

type Row = Record<string, string>;

function parseCsv(text: string): Row[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (c !== "\r") cell += c;
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const header = rows[0] ?? [];
  return rows
    .slice(1)
    .filter((r) => r.some((x) => x !== ""))
    .map((r) => {
      const o: Row = {};
      header.forEach((h, i) => {
        o[h] = r[i] ?? "";
      });
      return o;
    });
}

function centsOf(raw: string | undefined): number | null {
  const t = (raw ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

function csvField(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function dollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

function log(line: string) {
  process.stdout.write(`${line}\n`);
  appendFileSync(LOG, `${line}\n`);
}

type Faro = {
  faro: string;
  po: string;
  debtor: string;
  date: string;
  gross: number;
  escrow: number;
  discount: number;
  misc: number;
  net: number;
  chargeback: number;
  load: string;
};

async function main() {
  appendFileSync(LOG, `\n=== ${new Date().toISOString()} APPLY=${APPLY ? "1" : "0"} ===\n`);
  const settlements = parseCsv(readFileSync(`${SEED}/settlements.csv`, "utf8"));
  const loads = parseCsv(readFileSync(`${SEED}/loads.csv`, "utf8"));
  const faroRows = parseCsv(readFileSync(`${SEED}/faro_invoices.csv`, "utf8"));
  const stops = parseCsv(readFileSync(`${SEED}/load_stops.csv`, "utf8"));

  const company = new Map<string, Row>();
  for (const s of settlements) {
    if (s.settlement_type !== "company") continue;
    const n = Number(s.settlement_no);
    if (n < 5826 || n > 5906) continue;
    company.set(s.settlement_no, s);
  }

  const loadsBySettlement = new Map<string, Row[]>();
  for (const l of loads) {
    const no = (l.settlement_no ?? "").trim();
    if (!company.has(no)) continue;
    const list = loadsBySettlement.get(no) ?? [];
    list.push(l);
    loadsBySettlement.set(no, list);
  }

  const faroByLoad = new Map<string, Faro[]>();
  for (const f of faroRows) {
    const load = (f.awt_load_no ?? "").trim();
    if (!load) continue;
    if (!(f.match_method ?? "").toLowerCase().includes("exact")) continue;
    const gross = centsOf(f.gross_amount);
    const escrow = centsOf(f.escrow_held);
    const discount = centsOf(f.discount_fee);
    const misc = centsOf(f.misc_fee);
    const net = centsOf(f.net_advance);
    const chargeback = centsOf(f.chargeback_amount) ?? 0;
    if (gross === null || escrow === null || discount === null || misc === null || net === null) continue;
    const row: Faro = {
      faro: (f.faro_invoice_no ?? "").trim(),
      po: (f.po ?? "").trim(),
      debtor: (f.debtor ?? "").trim(),
      date: (f.purchase_date ?? "").trim(),
      gross,
      escrow,
      discount,
      misc,
      net,
      chargeback,
      load,
    };
    const list = faroByLoad.get(load) ?? [];
    list.push(row);
    faroByLoad.set(load, list);
  }

  const chosen: Array<{ settlement: string; quickPay: number; lines: Faro[] }> = [];
  const excluded: string[] = [];
  for (const [no, header] of [...company.entries()].sort((a, b) => Number(a[0]) - Number(b[0]))) {
    if (REFUSED.has(no)) {
      excluded.push(`${no} refused`);
      continue;
    }
    const qp = centsOf(header.quickpay);
    if (qp === null || qp === 0) {
      excluded.push(`${no} quickpay ${header.quickpay || "blank"}`);
      continue;
    }
    const itsLoads = loadsBySettlement.get(no) ?? [];
    if (itsLoads.length === 0) {
      excluded.push(`${no} no loads.csv rows`);
      continue;
    }
    const lines: Faro[] = [];
    let ok = true;
    for (const load of itsLoads) {
      const hits = faroByLoad.get(load.awt_load_no) ?? [];
      if (hits.length !== 1) {
        excluded.push(`${no} load ${load.awt_load_no} faro exact rows ${hits.length}`);
        ok = false;
        break;
      }
      const hit = hits[0]!;
      if (!/^\d{1,6}$/.test(hit.faro)) {
        excluded.push(`${no} faro invoice "${hit.faro}" not numeric`);
        ok = false;
        break;
      }
      if (!hit.date || !hit.po) {
        excluded.push(`${no} load ${hit.load} missing date or po`);
        ok = false;
        break;
      }
      if (hit.chargeback !== 0) {
        excluded.push(`${no} load ${hit.load} chargeback ${hit.chargeback}`);
        ok = false;
        break;
      }
      if (hit.net !== hit.gross - hit.escrow - hit.discount - hit.misc) {
        excluded.push(`${no} load ${hit.load} net ${hit.net} != identity ${hit.gross - hit.escrow - hit.discount - hit.misc}`);
        ok = false;
        break;
      }
      lines.push(hit);
    }
    if (!ok) continue;
    const discount = lines.reduce((a, l) => a + l.discount, 0);
    if (discount !== Math.abs(qp)) {
      excluded.push(`${no} discount ${discount} != |quickpay| ${Math.abs(qp)}`);
      continue;
    }
    chosen.push({ settlement: no, quickPay: qp, lines });
  }

  log(`QUALIFIED settlements ${chosen.length} invoices ${chosen.reduce((a, c) => a + c.lines.length, 0)}`);
  for (const c of chosen) {
    log(
      `QUALIFY ${c.settlement} quickpay ${c.quickPay} discount ${c.lines.reduce((a, l) => a + l.discount, 0)} ` +
        c.lines.map((l) => `${l.load}:faro${l.faro}:disc${l.discount}:esc${l.escrow}:misc${l.misc}:date${l.date}`).join(" ")
    );
  }
  log(`EXCLUDED ${excluded.length}`);
  for (const e of excluded) log(`EXCLUDE ${e}`);

  const header = [
    "Invoice Number",
    "Customer Name",
    "Gross",
    "Net Adv",
    "Escrow Rsv",
    "Discount",
    "Fees",
    "Cash Rsv",
    "ChgBack (Refund)",
    "Dispatch",
    "Sch Fee",
    "Date",
    "PO",
  ];
  const csvLines = [header.join(",")];
  for (const c of chosen) {
    for (const l of c.lines) {
      csvLines.push(
        [
          l.faro,
          csvField(l.debtor),
          dollars(l.gross),
          dollars(l.net),
          dollars(l.escrow),
          dollars(l.discount),
          dollars(l.misc),
          "0.00",
          "0.00",
          "0.00",
          "0.00",
          l.date,
          csvField(l.po),
        ].join(",")
      );
    }
  }
  const csvText = `${csvLines.join("\n")}\n`;

  if (chosen.length > 0) {
    const result = await seedFaroPurchaseReport({
      actorUserId: OWNER,
      operatingCompanyId: USMCA,
      csvText,
      sourceFilename: "faro_invoices.csv equality-matched Oct-Dec company quick pay",
      commit: APPLY,
    });
    log(`ENGINE commit=${result.commit} posted_lines=${result.posted.count} posted_purchases=${result.posted.purchases} held_lines=${result.held.count} already=${result.already_present.count}`);
    for (const d of result.dates) {
      log(
        `DATE ${d.purchase_date} ${d.outcome} invoices ${d.invoice_count} gross ${d.gross_cents} faro_net ${d.faro_net_advance_cents} engine_net ${d.engine_net_cents ?? ""} purchase ${d.purchase_id ?? ""} ${d.reason ?? ""}`
      );
    }
    for (const l of result.lines) {
      log(`LINE faro ${l.faro_invoice_number} ${l.outcome} invoice ${l.invoice_id ?? ""} fee_source_gross ${l.gross_cents} ${l.reason ?? ""}`);
    }

    const postedIds = result.dates.filter((d) => d.outcome === "posted" && d.purchase_id).map((d) => d.purchase_id!);
    if (postedIds.length) {
      await withCompanyScope(OWNER, USMCA, async (client) => {
        const adv = await client.query<{
          advance_id: string;
          fee: string;
          wire: string;
          purchase_id: string;
          purchase_date: string;
        }>(
          `SELECT fa.id::text AS advance_id, fa.factor_fee_cents::bigint::text AS fee,
                  fa.wire_fee_cents::bigint::text AS wire, fp.id::text AS purchase_id, fp.purchase_date::text AS purchase_date
             FROM accounting.factoring_purchases fp
             JOIN accounting.factoring_advances fa ON fa.id = fp.factoring_advance_id
            WHERE fp.id = ANY($1::uuid[]) AND fp.operating_company_id = $2::uuid AND fa.voided_at IS NULL`,
          [postedIds, USMCA]
        );
        for (const r of adv.rows) {
          log(`ADVANCE id ${r.advance_id} factor_fee_cents ${r.fee} wire_fee_cents ${r.wire} purchase ${r.purchase_id} date ${r.purchase_date}`);
        }
        const nos = chosen.map((c) => c.settlement);
        const cs = await client.query<{ id: string; ref: string }>(
          `SELECT id::text, source_document_ref AS ref FROM accounting.company_settlements
            WHERE operating_company_id = $1::uuid AND voided_at IS NULL AND source_document_ref = ANY($2::text[])`,
          [USMCA, nos]
        );
        const nets = await computeCompanySettlementNetRevenueCents(client, {
          companySettlementIds: cs.rows.map((r) => r.id),
          operatingCompanyId: USMCA,
        });
        const byRef = new Map(cs.rows.map((r) => [r.ref, r.id]));
        for (const c of chosen) {
          const id = byRef.get(c.settlement);
          const live = id ? nets.get(id) : undefined;
          const csvNet = centsOf(company.get(c.settlement)?.net_revenue);
          log(`REMEASURE ${c.settlement} csv_net ${csvNet} live_net ${live ?? "missing"} delta ${live === undefined || csvNet === null ? "na" : live - csvNet}`);
        }
      });
    }
  } else {
    log("ENGINE skipped: no qualified settlement");
  }

  await withCompanyScope(OWNER, USMCA, async (client) => {
    const pay = await client.query<{
      ref: string;
      load_number: string;
      live_salary: string;
      live_extra: string;
      live_deadhead: string;
    }>(
      `
      SELECT ds.source_document_ref AS ref, l.load_number,
             COALESCE(SUM(ROUND(sl.amount * 100)) FILTER (WHERE sl.line_type IN ('earnings','team_split_primary','team_split_secondary','deadhead_pay','detention_pay')), 0)::text AS live_salary,
             COALESCE(SUM(ROUND(sl.amount * 100)) FILTER (WHERE sl.line_type = 'extra_pay'), 0)::text AS live_extra,
             COALESCE(SUM(ROUND(sl.amount * 100)) FILTER (WHERE sl.line_type = 'deadhead_pay'), 0)::text AS live_deadhead
        FROM driver_finance.driver_settlements ds
        JOIN driver_finance.settlement_lines sl ON sl.settlement_id = ds.id AND sl.is_active = true
        JOIN mdata.loads l ON l.id = sl.load_id
       WHERE ds.operating_company_id = $1::uuid
         AND ds.source_document_ref ~ '^[0-9]+$'
         AND ds.source_document_ref::int BETWEEN 5826 AND 5906
         AND ds.voided_at IS NULL
         AND ds.source_document_ref <> ALL($2::text[])
       GROUP BY ds.source_document_ref, l.load_number
      `,
      [USMCA, [...REFUSED]]
    );
    const liveByLoad = new Map(pay.rows.map((r) => [r.load_number, r]));
    let missingLines = 0;
    for (const load of loads) {
      const no = (load.settlement_no ?? "").trim();
      if (!company.has(no) || REFUSED.has(no)) continue;
      const fileSalary = centsOf(load.driver_pay);
      const fileAddl = centsOf(load.driver_addl_pay);
      const live = liveByLoad.get(load.awt_load_no);
      if (!live) continue;
      const liveSalary = Number(live.live_salary);
      const liveExtra = Number(live.live_extra);
      if (fileSalary !== null && fileSalary > liveSalary) {
        missingLines += 1;
        log(
          `PAY GAP ${no} load ${load.awt_load_no} salary file ${fileSalary} live ${liveSalary} short ${fileSalary - liveSalary} empty_miles ${load.empty_miles || "blank"} deadhead_live ${live.live_deadhead}`
        );
      }
      if (fileAddl !== null && fileAddl > liveExtra) {
        missingLines += 1;
        log(`PAY GAP ${no} load ${load.awt_load_no} addl file ${fileAddl} live ${liveExtra} short ${fileAddl - liveExtra}`);
      }
    }
    log(`SETTLEMENT LINES POSTED 0 pay_gap_rows ${missingLines}`);

    const fuel = await client.query<{ load_number: string; cents: string }>(
      `SELECT l.load_number, COALESCE(SUM(ROUND(ft.total_cost * 100)),0)::text AS cents
         FROM mdata.loads l
         LEFT JOIN fuel.fuel_transactions ft
           ON ft.load_id = l.id AND ft.operating_company_id = l.operating_company_id
          AND ft.voided_at IS NULL AND ft.archived_at IS NULL
        WHERE l.operating_company_id = $1::uuid AND l.load_number = ANY($2::text[])
        GROUP BY l.load_number`,
      [
        USMCA,
        loads.filter((l) => FUEL_SHORT.includes((l.settlement_no ?? "").trim())).map((l) => l.awt_load_no),
      ]
    );
    const liveFuel = new Map(fuel.rows.map((r) => [r.load_number, Number(r.cents)]));
    for (const no of FUEL_SHORT) {
      const its = loads.filter((l) => (l.settlement_no ?? "").trim() === no);
      let fileSum = 0;
      let liveSum = 0;
      let blank = 0;
      for (const l of its) {
        const file = centsOf(l.fuel);
        const live = liveFuel.get(l.awt_load_no) ?? 0;
        liveSum += live;
        if (file === null) blank += 1;
        else fileSum += file;
        log(`FUEL LOAD ${no} ${l.awt_load_no} file ${file === null ? "blank" : file} live ${live}`);
      }
      const headerFuel = centsOf(company.get(no)?.fuel);
      const headerAbs = headerFuel === null ? null : Math.abs(headerFuel);
      log(`FUEL SETTLEMENT ${no} header_abs ${headerAbs} file_numbered ${fileSum} blank_loads ${blank} live ${liveSum} live_minus_header ${headerAbs === null ? "na" : liveSum - headerAbs}`);
    }

    const je = await client.query<{ n: string; with_posting: string; cents: string }>(
      `SELECT count(*)::text AS n,
              count(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM accounting.journal_entry_postings p
                 WHERE p.source_transaction_id = ft.id::text
                   AND p.operating_company_id = ft.operating_company_id
              ))::text AS with_posting,
              COALESCE(SUM(ROUND(ft.total_cost * 100)),0)::text AS cents
         FROM fuel.fuel_transactions ft
        WHERE ft.operating_company_id = $1::uuid
          AND ft.voided_at IS NULL
          AND ft.transaction_reference LIKE 'AWT-LOAD-FILE-%'`,
      [USMCA]
    );
    const j = je.rows[0];
    log(`FUEL JE awt_rows ${j?.n ?? "0"} with_journal_line ${j?.with_posting ?? "0"} cents ${j?.cents ?? "0"}`);
  });

  const windowLoads = loads.filter((l) => {
    const no = (l.settlement_no ?? "").trim();
    return company.has(no) && !REFUSED.has(no);
  });
  const hasStamp = (raw: string | undefined) => {
    const v = (raw ?? "").trim().toLowerCase();
    return v !== "" && v !== "blank" && v !== "n" && v !== "na" && v !== "none";
  };
  const stampedInFile = windowLoads.filter((l) => hasStamp(l.actual_arrive_depart_in_awt)).length;
  const allLoadsStamped = loads.filter((l) => hasStamp(l.actual_arrive_depart_in_awt)).length;
  const stopsWithTime = stops.filter((s) => hasStamp(s.actual_arrive) || hasStamp(s.actual_depart)).length;
  log(`GPS stamps_written 0 window_loads ${windowLoads.length} loads_csv_rows ${loads.length} loads_with_arrive_depart_source ${allLoadsStamped} window_with_source ${stampedInFile} stops_with_actual_time ${stopsWithTime} stops_rows ${stops.length}`);
  log(`DONE apply=${APPLY ? "1" : "0"}`);
}

main().catch((err) => {
  const line = `ERROR ${err instanceof Error ? err.stack ?? err.message : String(err)}`;
  process.stderr.write(`${line}\n`);
  appendFileSync(LOG, `${line}\n`);
  process.exit(1);
});
