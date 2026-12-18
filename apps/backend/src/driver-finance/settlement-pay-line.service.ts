/**
 * ROUND 326 (CC-1, CC-3 request) — ADD A PAY LINE TO A DRIVER'S OPEN SETTLEMENT. There was no way to add a single
 * detention, layover, bonus or other pay line to an open settlement (the driver page's "Add payment" could only open
 * the settlement creator). Owner rule 2026-10-02: reimbursement and extra pay ALWAYS belong to a load — the load the
 * user names, else the load of this settlement whose dates cover the transaction date (attributeToLoad).
 *
 * Writes ONE driver_finance.settlement_lines row (detention -> 'detention_pay', every other kind -> 'extra_pay',
 * category = the kind, load_id set) and re-totals the header through the canonical recomputeSettlementHeader.
 * Posting happens when the settlement is closed (the single settlement poster bills the line on its load's A/P bill).
 * Refuses by name: settlement not found / not open, no load on the settlement, a named load not on it, bad amount.
 */
// C6-MONEY-JE-EXEMPT: a settlement_lines row on an OPEN settlement is a pay-line draft, not a posted amount — the single
// settlement poster (settlement close: the per-load A/P bill via settlement-ap-chain) posts its balanced JE when the
// settlement closes; posting here would book the same pay twice.
import type pg from "pg";
import { attributeToLoad, loadSettlementLoadBills } from "./settlement-ap-chain.service.js";
import { recomputeSettlementHeader } from "./settlement-load-reassignment.service.js";
import { appendCrudAudit } from "../audit/crud-audit.js";
import { createBillInClientTx, postBillDocumentInClientTx } from "../accounting/bills.service.js";
import { resolveDriverVendorLink } from "../accounting/driver-vendor-link.service.js";
import { stampNewDriverBillTrailerFromLoad } from "../accounting/bill-trailer-stamp.service.js";
import { resolveDriverBillDueDate } from "./driver-bill-due-date.js";

export const PAY_LINE_KINDS = ["detention", "layover", "bonus", "stop_pay", "other"] as const;
export type PayLineKind = (typeof PAY_LINE_KINDS)[number];

export class SettlementPayLineError extends Error {
  constructor(public code: string, message: string, public status = 409) {
    super(message);
  }
}

/** Pure: the settlement_lines line_type a pay kind writes. */
export function payLineType(kind: PayLineKind): "detention_pay" | "extra_pay" {
  return kind === "detention" ? "detention_pay" : "extra_pay";
}

const OPEN_STATUSES = new Set(["open", "draft", "pending"]);

export async function addSettlementPayLineInClientTx(
  client: pg.PoolClient,
  input: { operatingCompanyId: string; settlementId: string; kind: PayLineKind; itemId: string; amountCents: number; description?: string | null; transactionDate: string; loadId?: string | null; actorUserId: string }
) {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) throw new SettlementPayLineError("PAY_LINE_AMOUNT_INVALID", "The pay amount must be a positive amount.", 400);
  if (!input.itemId) throw new SettlementPayLineError("PAY_LINE_ITEM_REQUIRED", "Choose the pay item for this line.", 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.transactionDate)) throw new SettlementPayLineError("PAY_LINE_DATE_REQUIRED", "Enter the date of the pay (it decides which load it belongs to).", 400);
  const st = (await client.query<{ id: string; driver_id: string; status: string; locked_at: string | null; display_id: string | null }>(
    `SELECT id::text, driver_id::text, status::text, locked_at::text, display_id FROM driver_finance.driver_settlements
      WHERE id = $1::uuid AND operating_company_id = $2::uuid FOR UPDATE`,
    [input.settlementId, input.operatingCompanyId]
  )).rows[0];
  if (!st) throw new SettlementPayLineError("SETTLEMENT_NOT_FOUND", "Settlement not found.", 404);
  if (st.locked_at || !OPEN_STATUSES.has(st.status)) {
    throw new SettlementPayLineError("SETTLEMENT_NOT_OPEN", `Settlement ${st.display_id ?? st.id} is ${st.locked_at ? "locked" : st.status} — pay lines go on an open settlement.`);
  }
  const loads = await loadSettlementLoadBills(client, input.operatingCompanyId, input.settlementId, st.driver_id);
  if (!loads.length) throw new SettlementPayLineError("SETTLEMENT_HAS_NO_LOADS", "This settlement has no loads yet — pay always belongs to a load.");
  if (input.loadId && !loads.find((l) => l.loadId === input.loadId)) {
    throw new SettlementPayLineError("LOAD_NOT_ON_SETTLEMENT", "That load is not on this settlement.", 400);
  }
  const target = (input.loadId && loads.find((l) => l.loadId === input.loadId)) || attributeToLoad(loads, input.transactionDate)!;
  const lineType = payLineType(input.kind);
  const description = (input.description ?? "").trim() || `${input.kind.replace(/_/g, " ")} pay — load ${target.loadNumber}`;
  // BCF-09: the operator picks the pay item; its account is authoritative, never a generic role fallback.
  // The composite item FK requires this company's item (not a global/other-company item).
  const payItem = (await client.query<{ id: string; account_id: string }>(
    `SELECT i.id::text, a.id::text AS account_id
       FROM catalogs.items i
       JOIN catalogs.accounts a ON a.id = i.default_expense_account_id
         AND a.operating_company_id = i.operating_company_id
      WHERE i.id = $1::uuid AND i.operating_company_id = $2::uuid
        AND i.deactivated_at IS NULL AND a.deactivated_at IS NULL AND a.is_postable = true
      FOR SHARE OF i, a`,
    [input.itemId, input.operatingCompanyId]
  )).rows[0];
  if (!payItem) throw new SettlementPayLineError("PAY_LINE_ITEM_UNMAPPED", "The selected pay item must be active, belong to this company, and have an active postable expense account.");
  const postingAccountId = payItem.account_id;
  const line = (await client.query<{ id: string }>(
    `INSERT INTO driver_finance.settlement_lines
       (settlement_id, operating_company_id, line_type, description, amount, load_id, category, source_type, posting_account_id, item_id, quantity, rate_cents, unit_of_measure, is_active, is_sample_data)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7, 'manual_entry', $8::uuid, $9::uuid, 1, $10::bigint, 'each', true, false)
     RETURNING id::text`,
    [input.settlementId, input.operatingCompanyId, lineType, description, (input.amountCents / 100).toFixed(2), target.loadId, input.kind, postingAccountId, payItem.id, input.amountCents]
  )).rows[0];
  await recomputeSettlementHeader(client as never, input.settlementId, input.operatingCompanyId);
  await appendCrudAudit(client as never, input.actorUserId, "driver_finance.settlement.pay_line_added",
    { resource_type: "driver_finance.settlement_lines", resource_id: line.id, operating_company_id: input.operatingCompanyId, settlement_id: input.settlementId, load_id: target.loadId, load_number: target.loadNumber, kind: input.kind, line_type: lineType, item_id: payItem.id, posting_account_id: postingAccountId, amount_cents: input.amountCents, transaction_date: input.transactionDate, load_named: Boolean(input.loadId) },
    "info", "ROUND-326-PAY-LINE");
  return { settlement_line_id: line.id, line_type: lineType, load_id: target.loadId, load_number: target.loadNumber, amount_cents: input.amountCents, item_id: payItem.id, posting_account_id: postingAccountId };
}

export type ClosedSettlementSourceLine = {
  loadNumber: string;
  lineType: "extra_pay" | "earnings" | "deadhead_pay";
  amountCents: number;
  description: string;
  itemId: string;
  /** Decimal text. Postgres numeric, so 426.3 stays 426.3. */
  quantity: string;
  rateCents: string;
  unitOfMeasure: "each" | "mi";
};

export type ClosedSettlementPostedLine = {
  load_number: string;
  line_id: string;
  cents: number;
  line_type: string;
  already: boolean;
  bill_id: string | null;
  journal_entry_id: string | null;
};

/**
 * A source-backed pay line on a settlement that is already closed and posted.
 * addSettlementPayLineInClientTx refuses that state (SETTLEMENT_NOT_OPEN) because an open line
 * is billed later, at close, and close will not run again (SETTLEMENT_ALREADY_POSTED).
 * This posts the new lines the way the original close posts a load the delivery accrual did not
 * carry: one supplement A/P bill per load ({load}-S, pay_basis close_supplement), through
 * createBillInClientTx + postBillDocumentInClientTx, left open on A/P. No bank, no payment account.
 * One call is one settlement. A line that is already active at the same load, type, description
 * and cents is left alone.
 */
export async function postClosedSettlementSourceAdjustmentInClientTx(
  client: pg.PoolClient,
  input: { operatingCompanyId: string; settlementId: string; actorUserId: string; lines: ClosedSettlementSourceLine[] },
): Promise<{ settlement_id: string; posted: ClosedSettlementPostedLine[] }> {
  if (!input.lines.length) throw new SettlementPayLineError("ADJUSTMENT_EMPTY", "A closed-settlement adjustment needs at least one source line.", 400);
  const st = (await client.query<{ id: string; driver_id: string; status: string; locked_at: string | null; posted_at: string | null; source_document_ref: string | null }>(
    `SELECT id::text, driver_id::text, status::text, locked_at::text, posted_at::text, source_document_ref
       FROM driver_finance.driver_settlements
      WHERE id = $1::uuid AND operating_company_id = $2::uuid
      FOR UPDATE`,
    [input.settlementId, input.operatingCompanyId],
  )).rows[0];
  if (!st) throw new SettlementPayLineError("SETTLEMENT_NOT_FOUND", "Settlement not found.", 404);
  if (st.locked_at) throw new SettlementPayLineError("SETTLEMENT_LOCKED", `Settlement ${st.source_document_ref ?? st.id} is locked — a historical adjustment is not a lock bypass.`);
  if (st.status !== "closed" || !st.posted_at) {
    throw new SettlementPayLineError("SETTLEMENT_NOT_CLOSED_POSTED", `Settlement ${st.source_document_ref ?? st.id} is ${st.status}; this path is only for a settlement close already posted.`);
  }
  const run = (await client.query<{ id: string }>(
    `SELECT id::text FROM driver_finance.driver_settlement_gl_runs
      WHERE operating_company_id = $1::uuid AND settlement_id = $2::uuid`,
    [input.operatingCompanyId, input.settlementId],
  )).rows[0];
  if (!run) throw new SettlementPayLineError("SETTLEMENT_GL_RUN_MISSING", `Settlement ${st.source_document_ref ?? st.id} has no GL run to attach a supplement bill to.`);
  const vendor = await resolveDriverVendorLink(client, input.operatingCompanyId, st.driver_id);

  const posted: ClosedSettlementPostedLine[] = [];
  const freshByLoad = new Map<string, { loadId: string; loadNumber: string; unitId: string | null; billDate: string; driverBillId: string; lines: Array<{ lineId: string; accountId: string; cents: number; description: string; itemId: string; quantity: string; rateCents: string; unitOfMeasure: string }> }>();

  for (const line of input.lines) {
    if (!Number.isSafeInteger(line.amountCents) || line.amountCents <= 0) throw new SettlementPayLineError("PAY_LINE_AMOUNT_INVALID", "The pay amount must be a positive amount.", 400);
    const load = (await client.query<{ load_id: string; unit_id: string | null; bill_date: string; driver_bill_id: string }>(
      `SELECT l.id::text AS load_id, b.unit_id::text AS unit_id, b.bill_date::text AS bill_date, db.id::text AS driver_bill_id
         FROM mdata.loads l
         JOIN driver_finance.driver_bills db
           ON db.load_id = l.id AND db.operating_company_id = l.operating_company_id
          AND db.status <> 'void' AND db.settled_in_settlement_id = $3::uuid
         JOIN accounting.bills b
           ON b.load_id = l.id AND b.operating_company_id = l.operating_company_id
          AND b.voided_at IS NULL AND b.source = 'settlement_driver_bill'
          AND b.bill_number = l.load_number
        WHERE l.operating_company_id = $1::uuid AND l.load_number = $2
        LIMIT 1`,
      [input.operatingCompanyId, line.loadNumber, input.settlementId],
    )).rows[0];
    if (!load) throw new SettlementPayLineError("LOAD_NOT_ON_SETTLEMENT", `Load ${line.loadNumber} has no posted driver bill on this settlement.`, 400);
    if (!load.bill_date) throw new SettlementPayLineError("BILL_DATE_MISSING", `Load ${line.loadNumber}'s driver bill has no bill date.`);
    const existing = (await client.query<{ id: string }>(
      `SELECT id::text FROM driver_finance.settlement_lines
        WHERE settlement_id = $1::uuid AND load_id = $2::uuid AND line_type = $3 AND description = $4
          AND is_active = true AND voided_at IS NULL AND round(amount * 100) = $5::numeric
        LIMIT 1`,
      [input.settlementId, load.load_id, line.lineType, line.description, line.amountCents],
    )).rows[0];
    if (existing) {
      posted.push({ load_number: line.loadNumber, line_id: existing.id, cents: line.amountCents, line_type: line.lineType, already: true, bill_id: null, journal_entry_id: null });
      continue;
    }
    const payItem = (await client.query<{ id: string; account_id: string }>(
      `SELECT i.id::text, a.id::text AS account_id
         FROM catalogs.items i
         JOIN catalogs.accounts a ON a.id = i.default_expense_account_id AND a.operating_company_id = i.operating_company_id
        WHERE i.id = $1::uuid AND i.operating_company_id = $2::uuid
          AND i.deactivated_at IS NULL AND a.deactivated_at IS NULL AND a.is_postable = true
        FOR SHARE OF i, a`,
      [line.itemId, input.operatingCompanyId],
    )).rows[0];
    if (!payItem) throw new SettlementPayLineError("PAY_LINE_ITEM_UNMAPPED", `Pay item for load ${line.loadNumber} is not an active item of this company with a postable account.`);
    const inserted = (await client.query<{ id: string }>(
      `INSERT INTO driver_finance.settlement_lines
         (settlement_id, operating_company_id, line_type, description, amount, load_id, category, source_type, posting_account_id, item_id, quantity, rate_cents, unit_of_measure, is_active, is_sample_data)
       VALUES ($1::uuid, $2::uuid, $3::text, $4, ($5::numeric / 100), $6::uuid, $3::text, 'manual_entry', $7::uuid, $8::uuid, $9::numeric, $10::numeric, $11, true, false)
       RETURNING id::text`,
      [input.settlementId, input.operatingCompanyId, line.lineType, line.description, line.amountCents, load.load_id, payItem.account_id, payItem.id, line.quantity, line.rateCents, line.unitOfMeasure],
    )).rows[0]!;
    await appendCrudAudit(client as never, input.actorUserId, "driver_finance.settlement.closed_source_adjustment",
      { resource_type: "driver_finance.settlement_lines", resource_id: inserted.id, operating_company_id: input.operatingCompanyId, settlement_id: input.settlementId, load_id: load.load_id, load_number: line.loadNumber, line_type: line.lineType, item_id: payItem.id, posting_account_id: payItem.account_id, amount_cents: line.amountCents, historical_closed_adjustment: true },
      "info", "CLOSED-SETTLEMENT-SOURCE-ADJUSTMENT");
    const bucket = freshByLoad.get(line.loadNumber) ?? { loadId: load.load_id, loadNumber: line.loadNumber, unitId: load.unit_id, billDate: load.bill_date, driverBillId: load.driver_bill_id, lines: [] };
    bucket.lines.push({ lineId: inserted.id, accountId: payItem.account_id, cents: line.amountCents, description: line.description, itemId: payItem.id, quantity: line.quantity, rateCents: line.rateCents, unitOfMeasure: line.unitOfMeasure });
    freshByLoad.set(line.loadNumber, bucket);
    posted.push({ load_number: line.loadNumber, line_id: inserted.id, cents: line.amountCents, line_type: line.lineType, already: false, bill_id: null, journal_entry_id: null });
  }

  for (const bucket of freshByLoad.values()) {
    const total = bucket.lines.reduce((s, l) => s + l.cents, 0);
    const billNumber = `${bucket.loadNumber}-S`;
    const dup = await client.query(
      `SELECT 1 FROM accounting.bills WHERE operating_company_id = $1::uuid AND mdata_vendor_id = $2::uuid AND bill_number = $3 AND voided_at IS NULL LIMIT 1`,
      [input.operatingCompanyId, vendor.vendorId, billNumber],
    );
    if (dup.rows.length) throw new SettlementPayLineError("LOAD_BILL_ALREADY_EXISTS", `An A/P bill numbered ${billNumber} already exists — a load supplement is billed once.`);
    const spent = await client.query(
      `SELECT 1 FROM accounting.bills WHERE operating_company_id = $1::uuid AND display_id = $2 LIMIT 1`,
      [input.operatingCompanyId, billNumber],
    );
    const due = await resolveDriverBillDueDate(client as never, bucket.loadId, bucket.billDate);
    const bill = await createBillInClientTx(client, {
      operatingCompanyId: input.operatingCompanyId,
      source: "settlement_driver_bill",
      dueDate: due.dueDate,
      vendorId: vendor.vendorId,
      driverId: st.driver_id,
      loadId: bucket.loadId,
      unitId: bucket.unitId,
      billNumber,
      autoDisplayId: spent.rows.length > 0,
      billDate: bucket.billDate,
      amountCents: total,
      memo: `Historical source adjustment — settlement ${st.source_document_ref ?? input.settlementId} load ${bucket.loadNumber}`,
      coaAccountId: bucket.lines[0]!.accountId,
      lines: bucket.lines.map((l) => ({
        accountId: l.accountId,
        amountCents: l.cents,
        description: l.description,
        loadId: bucket.loadId,
        itemId: l.itemId,
        quantity: Number(l.quantity),
        rateCents: Number(l.rateCents),
        unitOfMeasure: l.unitOfMeasure,
      })),
    } as never, input.actorUserId);
    const billId = String((bill as { id: string }).id);
    await stampNewDriverBillTrailerFromLoad(client, { operatingCompanyId: input.operatingCompanyId, billId, loadId: bucket.loadId });
    const p = await postBillDocumentInClientTx(
      client as never,
      { operating_company_id: input.operatingCompanyId, bill_id: billId, posting_purpose: "initial_post", settlement_id: input.settlementId } as never,
      { userId: input.actorUserId } as never,
    );
    const billJeId = (p as { journal_entry_id?: string | null })?.journal_entry_id ?? null;
    if (!billJeId) throw new SettlementPayLineError("BILL_JOURNAL_ENTRY_MISSING", `Load ${bucket.loadNumber}'s supplement bill posted no journal entry.`);
    await client.query(
      `INSERT INTO driver_finance.driver_settlement_gl_bills
         (operating_company_id, run_id, settlement_id, driver_bill_id, load_id, load_number, accounting_bill_id, bill_journal_entry_id,
          cash_bill_payment_id, cash_journal_entry_id, deduction_bill_payment_id, gross_cents, deduction_cents, cash_cents, pay_basis,
          bill_posted_at_delivery, supplements_driver_bill_id)
       VALUES ($1::uuid,$2::uuid,$3::uuid,NULL,$4::uuid,$5,$6::uuid,$7::uuid,NULL,NULL,NULL,$8,0,0,'close_supplement',false,$9::uuid)`,
      [input.operatingCompanyId, run.id, input.settlementId, bucket.loadId, bucket.loadNumber, billId, billJeId, total, bucket.driverBillId],
    );
    for (const row of posted) {
      if (row.load_number === bucket.loadNumber && !row.already) {
        row.bill_id = billId;
        row.journal_entry_id = billJeId;
      }
    }
  }

  if (freshByLoad.size) await recomputeSettlementHeader(client as never, input.settlementId, input.operatingCompanyId);
  return { settlement_id: input.settlementId, posted };
}
