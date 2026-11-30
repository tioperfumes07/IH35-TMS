/**
 * ScentsX store sale — L.62.1 (owner 2026-11-29). POS-style "Store sale" for the CONTROL layout.
 * ONE transaction: createOrder → shipAll → invoiceSalesOrder("retail") → sendDraftInvoice → recordCustomerPaymentInClientTx.
 * Walk-in = perfume.contact_companies row (source='walk_in_store', pre-approved) auto-created on first sale.
 * Tax is automatic: invoiceSalesOrder now calls taxDecision + addTexasSalesTax internally (PR #30225).
 */
import type pg from "pg";
import { z } from "zod";
import { ensureScentsxCustomerLink, scopeToScentsx } from "./links.service.js";
import { screenParty } from "./sanctions.service.js";
import { invoiceSalesOrder } from "./sales-invoice.service.js";
import { sendDraftInvoice } from "../accounting/invoice-send.service.js";
import {
  recordCustomerPaymentInClientTx,
  type CustomerPaymentDocument,
} from "../accounting/payment-writer.service.js";
import { type AccountingSpineEvent } from "../accounting/accounting-spine-emit.js";
import { createOrder, addOrderLine, shipAll } from "../perfume/orders.service.js";
import { bestBuyCents, levelPriceFor, priceAtLevel, type LevelRow } from "../perfume/accounts.service.js";
import { isDutyFreeStore, taxDecision, type TaxDecision } from "./sales-tax.service.js";

/**
 * The store price of an item (LEAD, landing L.62.1): a registered customer's own price level; a walk-in gets the active RETAIL level
 * (Catalogs → Price levels, channel retail — on prod "Retail", 28 % margin on average cost; testers at its tester % of the regular bottle).
 * Never the supplier cost. null = no price can be worked out (no cost on file) — the cashier types it.
 */
export async function storeSalePrice(c: pg.PoolClient, itemId: string, companyId: string | null, qty: number) {
  const best = await bestBuyCents(c, itemId);
  // The item's category may carry no sales tax (liquor — owner 2026-11-29 18:10 CT); the register leaves it out of the taxable amount.
  const tax_exempt = Boolean((await c.query(
    `SELECT 1 FROM perfume.items it JOIN perfume.catalog_values cv ON cv.kind = 'item_category' AND cv.sales_tax_exempt AND cv.archived_at IS NULL
                                    AND lower(btrim(cv.value)) = lower(btrim(it.category))
      WHERE it.id = $1::uuid`, [itemId])).rowCount);
  if (companyId) {
    const own = await levelPriceFor(c, companyId, itemId, qty, best);
    if (own) return { cents: own.cents, level: own.level, tax_exempt };
  }
  const retail = (await c.query<LevelRow>(
    `SELECT id, name, method, pct::text, cost_basis, floor_pct::text, tester_pct::text FROM perfume.price_levels
      WHERE channel = 'retail' AND active ORDER BY sort_order, name LIMIT 1`)).rows[0];
  if (!retail) return { cents: 0, level: "no Retail price level — type it", tax_exempt };
  const p = await priceAtLevel(c, retail, itemId, qty, best);
  return p ? { cents: p.cents, level: p.level, tax_exempt } : { cents: 0, level: "no price on file — type it", tax_exempt };
}

/** What the invoice will do about sales tax for this sale (the same taxDecision the invoice engine runs). At a duty-free store with
 *  no export choice made yet, the answer is "choose" (needs_export_choice) — the register asks before it rings up. */
export async function storeSaleTax(c: pg.PoolClient, companyId: string | null, locationCode: string | null, forExport: boolean | null):
  Promise<TaxDecision & { duty_free: boolean; needs_export_choice: boolean }> {
  await scopeToScentsx(c);
  const duty_free = await isDutyFreeStore(c, locationCode);
  if (duty_free && forExport == null) {
    return { taxable: false, reason: "Duty-free store — mark the sale For export (no sales tax) or Stays in the USA (taxed)", rate_bps: 0,
      jurisdiction: null, location_code: locationCode, duty_free, needs_export_choice: true };
  }
  return { ...(await taxDecision(c, companyId, { exportProof: false, locationCode, forExport })), duty_free, needs_export_choice: false };
}

type Q = Pick<pg.PoolClient, "query">;

export class StoreSaleError extends Error {
  constructor(message: string, public readonly code: 400 | 409 | 422 = 400) {
    super(message);
    this.name = "StoreSaleError";
  }
}

export const storeSaleSchema = z.object({
  lines: z.array(z.object({
    item_id: z.string().uuid(),
    qty: z.number().int().min(1).max(10_000),
    unit_price_cents: z.number().int().min(0).max(100_000_000),
    price_override_reason: z.string().trim().min(3).max(500).optional(),
  })).min(1),
  location_code: z.string().min(1).max(40).nullish(),
  /** Duty-free store (owner 2026-11-29 18:10 CT): named at the time of sale — true = for export (no tax), false = stays in the USA. */
  for_export: z.boolean().nullish(),
  payment: z.object({
    method: z.enum(["cash", "card", "zelle", "check", "other"]),
    bank_account_id: z.string().uuid(),
    /** Tender amount — must be >= invoice total (change = tender - total). */
    amount_cents: z.number().int().min(1),
    reference: z.string().trim().max(200).nullish(),
  }),
  /** Registered customer — null/omitted = walk-in. */
  contact_company_id: z.string().uuid().nullish(),
  /** Display name override for walk-in (e.g. a name the cashier types). */
  walk_in_name: z.string().trim().min(1).max(200).nullish(),
});

/** Find or create the walk-in contact company (pre-approved customer). Idempotent. */
async function ensureWalkInCompany(c: Q, uid: string): Promise<string> {
  const existing = await c.query<{ id: string }>(
    `SELECT id::text FROM perfume.contact_companies WHERE source = 'walk_in_store' AND archived_at IS NULL LIMIT 1`
  );
  if (existing.rows[0]) return existing.rows[0].id;
  const r = await c.query<{ id: string }>(
    `INSERT INTO perfume.contact_companies (name, role, status, source, approved_at, created_by)
     VALUES ('Walk-in (store)', 'customer', 'active', 'walk_in_store', now(), $1::uuid) RETURNING id::text`,
    [uid]
  );
  return r.rows[0]!.id;
}

export async function createStoreSale(
  c: pg.PoolClient,
  uid: string,
  input: z.infer<typeof storeSaleSchema>
) {
  // Scope to ScentsX first (perfume.* RLS uses is_owner(), not operating_company_id — safe to scope early).
  const co = await scopeToScentsx(c);

  // Resolve the contact company (walk-in or registered customer).
  const companyId = input.contact_company_id ?? await ensureWalkInCompany(c, uid);
  // Every counter customer — the walk-in company or one registered at the counter a minute ago — gets its ScentsX customer link (existing
  // link engine) and is screened against the OFAC list once (existing screening engine) before the sale; the invoice engine's sanctions
  // check then passes. A match is never skipped: a possible match blocks the sale in invoiceSalesOrder until cleared.
  {
    const customerId = await ensureScentsxCustomerLink(c, uid, companyId);
    const screened = (await c.query(`SELECT 1 FROM scentsx.sanctions_screenings WHERE customer_id = $1::uuid LIMIT 1`, [customerId])).rowCount;
    if (!screened) await screenParty(c, uid, { kind: "customer", id: customerId });
  }

  // Create the sales order at the store location.
  const customerName = input.walk_in_name?.trim() || "Walk-in (store)";
  const order = await createOrder(c, uid, {
    company_id: companyId,
    customer_name: customerName,
    customer_email: null,
    customer_phone: null,
    ship_to: null,
    terms: null,
    notes: null,
    location_code: input.location_code ?? undefined,
    order_date: new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }),
  });

  // Duty-free store: the export choice is recorded on the order (the invoice engine reads it; nothing defaults it).
  if (await isDutyFreeStore(c, input.location_code)) {
    if (input.for_export == null) throw new StoreSaleError("Duty-free store — mark the sale For export or Stays in the USA", 422);
    await c.query(`UPDATE perfume.sales_orders SET sale_for_export = $2 WHERE id = $1::uuid`, [order.id, input.for_export]);
  } else if (input.for_export === true) {
    throw new StoreSaleError("Only a duty-free store sells for export at the counter", 422);
  }

  // Add order lines.
  for (const line of input.lines) {
    await addOrderLine(c, uid, order.id, {
      item_id: line.item_id,
      description: null,
      upc: null,
      qty: line.qty,
      unit_price_cents: line.unit_price_cents,
      price_override_reason: line.price_override_reason,
    });
  }

  // Ship all lines (stock move + COGS).
  await shipAll(c, uid, order.id, input.location_code ?? undefined);

  // Invoice with retail channel → 4010; taxDecision + addTexasSalesTax called inside invoiceSalesOrder.
  const inv = await invoiceSalesOrder(c, uid, order.id, "retail");

  // Post the invoice → Dr A/R, Cr 4010, Cr 2100 (must be before payment — payment requires status = 'sent').
  const sent = await sendDraftInvoice(c, {
    invoiceId: inv.invoice_id,
    operatingCompanyId: co,
    userId: uid,
    mode: "historical_backfill",
  });
  if (!sent.ok) {
    const e = sent as { error: string; message?: string };
    throw new StoreSaleError(`Invoice could not be posted: ${e.message ?? e.error}`, 422);
  }

  // Read the invoice total (subtotal + tax) and customer id.
  const invRow = await c.query<{ total_cents: string; customer_id: string }>(
    `SELECT (subtotal_cents + coalesce(tax_cents, 0))::bigint::text AS total_cents, customer_id::text
       FROM accounting.invoices WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
    [inv.invoice_id, co]
  );
  const totalCents = Number(invRow.rows[0]!.total_cents);
  const customerId = invRow.rows[0]!.customer_id;

  if (input.payment.amount_cents < totalCents) {
    throw new StoreSaleError(
      `Tender ${input.payment.amount_cents} ¢ is less than invoice total ${totalCents} ¢`,
      400
    );
  }
  const changeCents = input.payment.amount_cents - totalCents;

  // Record payment: Dr bank, Cr A/R — closes the invoice.
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const doc: CustomerPaymentDocument = {
    row: {
      operating_company_id: co,
      customer_id: customerId,
      payment_method: input.payment.method,
      payment_date: today,
      reference: input.payment.reference ?? null,
      amount_cents: totalCents,
      deposited_to_account_id: input.payment.bank_account_id,
      notes: "Store sale",
      created_by_user_id: uid,
      is_sample_data: false,
    },
    applications: [{ invoice_id: inv.invoice_id, amount_cents: totalCents }],
    validate_application: async (application) => {
      const r = await c.query<{ status: string }>(
        `SELECT status FROM accounting.invoices WHERE id = $1::uuid AND operating_company_id = $2::uuid AND customer_id = $3::uuid LIMIT 1`,
        [application.invoice_id, co, customerId]
      );
      const row = r.rows[0];
      if (!row) return { code: 404, error: "invoice_not_found" };
      if (!["sent", "partial"].includes(row.status)) return { code: 409, error: "invoice_not_open_for_payment" };
      return null;
    },
    skip_context: {},
    audit: { action: "store_sale.payment", module: "scentsx" },
    spine: { event_type: "payment.customer_created" as AccountingSpineEvent, entity_type: "customer" },
  };
  await recordCustomerPaymentInClientTx(c, doc);

  return {
    order_id: order.id,
    order_number: order.number,
    invoice_id: inv.invoice_id,
    invoice_display_id: inv.display_id,
    total_cents: totalCents,
    tax_cents: inv.tax_cents,
    tax_reason: inv.tax_reason,
    change_cents: changeCents,
  };
}
