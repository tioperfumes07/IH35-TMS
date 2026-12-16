#!/usr/bin/env tsx
/**
 * Posts the Always Track driver settlements 5873–5906 that are not in USMCA yet.
 *
 * Writer: postSignedSettlementAsSigned (the signed-document settlement engine).
 * Figures come from /tmp/awt-seed settlements.csv, settlement_lines.csv, load_stops.csv,
 * and loads.csv when a company PDF charge line is absent (company PDF 5887).
 * A settlement whose lines do not foot to the Excel header is not posted.
 * August and September are out of scope. No Faro purchase. No invented fuel receipts.
 *
 * DRY=1 reads and reports refusals, then rolls nothing that the engine would write
 * (signedToCreatorDraft is read-only; the post is skipped).
 */
import { appendFileSync, readFileSync } from "node:fs";
import "../../apps/backend/src/dispatch/load-transition-bootstrap.js";
import { withCurrentUser } from "../../apps/backend/src/auth/db.js";
import { setScopedCompanyContext } from "../../apps/backend/src/_helpers/scoped-company-context.js";
import {
  matchSignedAdditionalPay,
  postSignedSettlementAsSigned,
  signedDocumentFootingErrors,
  signedToCreatorDraft,
  type SignedCharge,
  type SignedDriverLine,
  type SignedExpense,
  type SignedPay,
  type SignedSettlement,
  type SignedStop,
} from "../../apps/backend/src/driver-finance/settlement-creator-post-as-signed.js";
import { SETTLEMENT_PDF_ITEM_MAP } from "../../apps/backend/src/catalogs/settlement-pdf-item-map.js";

const USMCA = "5c854333-6ea5-4faa-af31-67cb272fef80";
const OWNER = "e4117991-d2c0-406d-8cda-74e98d95bccd";
const DRY = process.env.DRY === "1";
const SEED = process.env.AWT_SEED_DIR ?? "/tmp/awt-seed";

type Row = Record<string, string>;

function parseCsv(text: string): Row[] {
  const rows: string[][] = [];
  let i = 0;
  let field = "";
  let row: string[] = [];
  let inQ = false;
  const pushField = () => { row.push(field); field = ""; };
  const pushRow = () => { if (row.length) rows.push(row); row = []; };
  while (i < text.length) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQ = true; i++; continue; }
    if (c === ",") { pushField(); i++; continue; }
    if (c === "\n") { pushField(); pushRow(); i++; continue; }
    if (c === "\r") { i++; continue; }
    field += c; i++;
  }
  if (field.length || row.length) { pushField(); pushRow(); }
  const header = rows[0] ?? [];
  return rows.slice(1).filter((r) => r.some((x) => x !== "")).map((r) => {
    const o: Row = {};
    header.forEach((h, idx) => { o[h] = r[idx] ?? ""; });
    return o;
  });
}

const num = (s: string | undefined): number => {
  const n = Number(String(s ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
};
const cents = (d: number) => Math.round(d * 100);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function milesRate(desc: string): { qty: number; rate: number | null } {
  const m = desc.match(/([\d,.]+)\s*mi\s*@\s*\$?\s*([\d,.]+)/i);
  if (!m) return { qty: 0, rate: null };
  return { qty: num(m[1]), rate: num(m[2]) };
}
function chargeBits(desc: string): { customer: string; miles: number; rate: number | null } {
  const customer = desc.match(/customer=([^;]+)/)?.[1]?.trim() ?? "";
  const miles = desc.match(/miles=([\d,.]+)/);
  const rate = desc.match(/rate=([\d,.]+)/);
  return {
    customer,
    miles: miles ? num(miles[1]) : 0,
    rate: rate ? num(rate[1]) : null,
  };
}

const settlements = parseCsv(readFileSync(`${SEED}/settlements.csv`, "utf8"));
const lines = parseCsv(readFileSync(`${SEED}/settlement_lines.csv`, "utf8"));
const stops = parseCsv(readFileSync(`${SEED}/load_stops.csv`, "utf8"));
const loads = parseCsv(readFileSync(`${SEED}/loads.csv`, "utf8"));

const only = new Set((process.env.ONLY ?? "").split(",").map((s) => s.trim()).filter(Boolean));
const driverHeaders = settlements.filter((r) => r.settlement_type === "driver" && Number(r.settlement_no) >= 5873 && Number(r.settlement_no) <= 5906 && (only.size === 0 || only.has(r.settlement_no)));
const byNo = new Map(driverHeaders.map((r) => [r.settlement_no, r]));

type Db = { query: <R = Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<{ rows: R[] }> };

async function stopsForLoad(client: Db, loadNo: string, settlementNo: string, truck: string, trailer: string, driver: string): Promise<SignedStop[]> {
  const fromCsv = stops
    .filter((s) => s.awt_load_no === loadNo && (s.settlement_no === settlementNo || !s.settlement_no))
    .sort((a, b) => Number(a.stop_seq) - Number(b.stop_seq))
    .filter((s) => s.scheduled_date && s.city)
    .map((s): SignedStop => ({
      load: loadNo,
      type: s.stop_type === "Pickup" ? "PICKUP" : s.stop_type === "Deliver" ? "DELIVER" : "EMPTY",
      date: s.scheduled_date,
      city: s.city,
      state: s.state,
      zip: s.zip || undefined,
      truck: s.truck || truck,
      trailer: s.trailer || trailer,
      driver,
    }));
  const hasPair = fromCsv.some((s) => s.type === "PICKUP") && fromCsv.some((s) => s.type === "DELIVER");
  if (hasPair) return fromCsv;

  const db = (await client.query<{ stop_type: string; city: string | null; state: string | null; zip: string | null; day: string | null }>(
    `SELECT s.stop_type::text, s.city, s.state, s.postal_code AS zip,
            to_char((COALESCE(s.scheduled_arrival_at, s.appointment_start_at) AT TIME ZONE 'America/Chicago'), 'YYYY-MM-DD') AS day
       FROM mdata.load_stops s
       JOIN mdata.loads l ON l.id = s.load_id
      WHERE l.operating_company_id = $1::uuid AND l.load_number = $2 AND s.soft_deleted_at IS NULL
      ORDER BY s.sequence_number`,
    [USMCA, loadNo],
  )).rows;
  const mapped: SignedStop[] = db
    .filter((s) => s.city && s.day)
    .map((s) => ({
      load: loadNo,
      type: s.stop_type === "pickup" ? "PICKUP" : s.stop_type === "delivery" ? "DELIVER" : "EMPTY",
      date: s.day!,
      city: s.city!,
      state: s.state ?? "",
      zip: s.zip ?? undefined,
      truck,
      trailer,
      driver,
    }));
  return mapped.length ? mapped : fromCsv;
}

/** The printed line contains a mapped PDF category (vendor prefix + category). Longest category wins. Not a keyword guess. */
function printedCategory(item: string): { category: string; vendor: string } | null {
  const n = item.toLowerCase().replace(/\s+/g, " ").trim();
  const entries = SETTLEMENT_PDF_ITEM_MAP[USMCA] ?? [];
  let best: { category: string; len: number } | null = null;
  for (const e of entries) {
    const cat = e.pdfCategory.toLowerCase().replace(/\s+/g, " ").trim();
    if ((n === cat || n.endsWith(" " + cat)) && (!best || cat.length > best.len)) best = { category: e.pdfCategory, len: cat.length };
  }
  if (!best) return null;
  const vendor = item.slice(0, item.toLowerCase().lastIndexOf(best.category.toLowerCase())).trim();
  return { category: best.category, vendor };
}

function buildPay(loadNo: string, item: string, desc: string, amount: number): SignedPay {
  const parsed = milesRate(desc);
  return { load: loadNo, item, qty: parsed.qty, rate: parsed.rate, total: amount };
}

async function buildSigned(client: Db, no: string): Promise<{ doc: SignedSettlement | null; problems: string[] }> {
  const header = byNo.get(no);
  if (!header) return { doc: null, problems: [`${no}: no driver header in settlements.csv`] };
  const docLines = lines.filter((r) => r.settlement_no === no && r.settlement_type === "driver");
  const chargeLines = lines.filter((r) => r.settlement_no === no && r.settlement_type === "company" && r.line_category === "customer_charge");
  const salary = docLines.filter((r) => r.line_category === "salary");
  let add = docLines.filter((r) => r.line_category === "additional_pay");
  let reimb = docLines.filter((r) => r.line_category === "reimbursed_expense");
  const ded = docLines.filter((r) => r.line_category === "deduction");
  const problems: string[] = [];
  if (!salary.length) problems.push(`${no}: no salary lines in settlement_lines.csv`);

  // Excel header columns are the control. A printed line the CSV called additional pay, which names no Driver Pay
  // item, is an expense when moving exactly those lines makes both columns equal the header. Amounts stay as printed.
  const headerAdd = num(header.additional_driver_pay);
  const headerReimb = num(header.expenses);
  const notPay = add.filter((r) => !matchSignedAdditionalPay(r.item || r.description));
  if (notPay.length) {
    const payLines = add.filter((r) => matchSignedAdditionalPay(r.item || r.description));
    const movedReimb = reimb.concat(notPay);
    if (cents(sum(payLines.map((r) => num(r.amount)))) === cents(headerAdd)
      && cents(sum(movedReimb.map((r) => num(r.amount)))) === cents(headerReimb)) {
      add = payLines;
      reimb = movedReimb;
    }
  }

  const salarySum = sum(salary.map((r) => num(r.amount)));
  const addSum = sum(add.map((r) => num(r.amount)));
  const reimbSum = sum(reimb.map((r) => num(r.amount)));
  const dedSum = sum(ded.map((r) => num(r.amount)));
  const headerSalary = num(header.driver_salary);
  const headerDed = num(header.deductions);
  const headerDue = num(header.total_due);
  if (cents(salarySum) !== cents(headerSalary)) problems.push(`${no}: salary lines ${salarySum} ≠ Excel driver_salary ${headerSalary}`);
  if (cents(addSum) !== cents(headerAdd)) problems.push(`${no}: additional pay lines ${addSum} ≠ Excel additional_driver_pay ${headerAdd}`);
  if (cents(reimbSum) !== cents(headerReimb)) problems.push(`${no}: reimbursed lines ${reimbSum} ≠ Excel expenses ${headerReimb}`);
  if (cents(-dedSum) !== cents(headerDed) && cents(dedSum) !== cents(headerDed)) {
    problems.push(`${no}: deduction lines ${dedSum} ≠ Excel deductions ${headerDed}`);
  }
  if (cents(salarySum + addSum + reimbSum + dedSum) !== cents(headerDue)) {
    problems.push(`${no}: lines foot to ${salarySum + addSum + reimbSum + dedSum} ≠ Excel total_due ${headerDue}`);
  }

  const loadNos = [...new Set(salary.map((r) => r.awt_load_no).filter(Boolean))];
  const loadByNo = new Map(loads.filter((l) => loadNos.includes(l.awt_load_no)).map((l) => [l.awt_load_no, l]));
  const charges: SignedCharge[] = [];
  for (const c of chargeLines) {
    const bits = chargeBits(c.description);
    const src = loadByNo.get(c.awt_load_no);
    charges.push({
      load: c.awt_load_no,
      item: c.item || "Line Haul",
      customer: bits.customer || src?.customer_awt || "",
      miles: bits.miles || num(src?.loaded_miles),
      rate: bits.rate,
      amount: num(c.amount),
    });
  }
  for (const loadNo of loadNos) {
    if (charges.some((c) => c.load === loadNo)) continue;
    const src = loadByNo.get(loadNo);
    if (!src || src.line_haul_charges === "") {
      problems.push(`${no}: load ${loadNo} has driver pay and no customer charge in the PDF or loads.csv`);
      continue;
    }
    charges.push({
      load: loadNo,
      item: "Line Haul",
      customer: src.customer_awt,
      miles: num(src.loaded_miles),
      rate: null,
      amount: num(src.line_haul_charges),
    });
  }

  const firstLoad = loadByNo.get(loadNos[0] ?? "");
  const truck = firstLoad?.truck ?? "";
  const trailer = firstLoad?.trailer ?? "";
  const signedStops: SignedStop[] = [];
  for (const loadNo of loadNos) {
    const src = loadByNo.get(loadNo);
    const these = await stopsForLoad(client, loadNo, no, src?.truck || truck, src?.trailer || trailer, header.driver);
    if (!these.some((s) => s.type === "PICKUP") || !these.some((s) => s.type === "DELIVER")) {
      problems.push(`${no}: load ${loadNo} has no pickup and delivery in load_stops.csv or on the booked load`);
    }
    signedStops.push(...these);
  }

  const driverPay: SignedPay[] = salary.map((r) => buildPay(r.awt_load_no, r.item, r.description, num(r.amount)));
  const expenses: SignedExpense[] = [];
  for (const r of reimb) {
    const hit = printedCategory(r.item || r.description);
    if (!hit) continue;
    expenses.push({
      date: r.date || header.settlement_date,
      vendor: hit.vendor || (r.item || "").split(" ")[0] || "",
      invoice: "",
      description: hit.category,
      reimb: "Drv",
      comp: "",
      amount: num(r.amount),
    });
  }
  const toLine = (r: Row): SignedDriverLine => ({
    load: r.awt_load_no,
    amount: num(r.amount),
    date: r.date || null,
    desc: r.item || r.description,
  });

  const doc: SignedSettlement = {
    num: no,
    start: signedStops.map((s) => s.date).sort()[0] || header.settlement_date,
    end: header.settlement_date,
    stops: signedStops.length ? signedStops : [{
      load: loadNos[0] ?? "",
      type: "PICKUP",
      date: header.settlement_date,
      city: "",
      state: "",
      truck,
      trailer,
      driver: header.driver,
    }],
    charges,
    driver_pay: driverPay,
    fuel: [],
    expenses,
    drv: {
      driver: header.driver,
      salary: salarySum,
      add: add.map(toLine),
      reimb: reimb.map(toLine),
      ded: ded.map(toLine),
      add_total: addSum,
      reimb_total: reimbSum,
      ded_total: dedSum,
      total_due: headerDue,
    },
  };
  problems.push(...signedDocumentFootingErrors(doc).map((e) => `${no}: ${e}`));
  return { doc: problems.length ? null : doc, problems };
}

const started = Date.now();
const report: string[] = [];
let posted = 0;
let refused = 0;

const logf = process.env.SEED_LOG ?? "/tmp/seed-oct-dec-settlements.log";
const note = (line: string) => { appendFileSync(logf, line + "\n"); console.log(line); };

for (const header of driverHeaders.sort((a, b) => Number(a.settlement_no) - Number(b.settlement_no))) {
  const no = header.settlement_no;
  const t0 = Date.now();
  note(`START ${no}`);
  try {
    await withCurrentUser(OWNER, async (client) => {
      await setScopedCompanyContext(client, OWNER, USMCA);
      const built = await buildSigned(client as never, no);
      if (!built.doc) throw new Error(built.problems.join(" | "));
      const preview = await signedToCreatorDraft(client as never, USMCA, built.doc);
      if (preview.refusals.length) throw new Error(preview.refusals.join(" | "));
      if (DRY) {
        report.push(`DRY OK ${no} driver=${header.driver} due=${header.total_due} loads=${built.doc.charges.map((c) => c.load).filter((v, i, a) => a.indexOf(v) === i).join(",")}`);
        return;
      }
      note(`POSTING ${no}`);
      const result = await postSignedSettlementAsSigned(client as never, { uuid: OWNER, role: "Owner" }, {
        operating_company_id: USMCA,
        signed: built.doc,
      });
      posted += 1;
      const line = `POSTED ${no} ${result.status} net_cents=${result.net_cents} id=${result.settlement_id} seconds=${((Date.now() - t0) / 1000).toFixed(1)}`;
      report.push(line);
      note(line);
    });
    if (DRY) posted += 1;
  } catch (err) {
    refused += 1;
    const message = err instanceof Error ? err.message : String(err);
    const line = `REFUSED ${no} ${message.slice(0, 700)}`;
    report.push(line);
    note(line);
  }
}

const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(report.join("\n"));
console.log(`SUMMARY dry=${DRY} posted_or_ok=${posted} refused=${refused} settlements=${driverHeaders.length} seconds=${seconds} batches=${driverHeaders.length} (one transaction per settlement)`);
if (refused > 0) process.exitCode = 1;
