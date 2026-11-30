/**
 * ScentsX direct invoice (owner 2026-11-30 11:11 CT: "sales does not have to go through sales order, we can just invoice, it should
 * have the same effect on inventory"). QuickBooks "+ Invoice": pick the customer, the store it ships from, the items — Save.
 *
 * NO new inventory or GL math. It runs the SAME atomic chain the store sale (store-sale.service.ts) runs, minus the payment:
 *   createOrder (the system's sales record behind the invoice) → addOrderLine × n → shipAll (stock out of the store + COGS)
 *   → invoiceSalesOrder (sales tax by store / resale certificate / export rules, sanctions check, revenue account by channel)
 *   → sendDraftInvoice (posts Dr A/R / Cr revenue / Cr sales tax). The invoice stays OPEN on A/R (receive payment later).
 * So a direct invoice relieves inventory and books COGS exactly as an order shipped and invoiced does, and links both ways
 * (invoice ↔ its sales record ↔ stock moves ↔ customer). All-or-nothing: any refusal (not enough stock, unapproved customer,
 * no resale certificate for a RESALE_EXEMPT code, sanctions match) rolls the whole invoice back.
 */
import type pg from "pg";
import { z } from "zod";
import { sendDraftInvoice } from "../accounting/invoice-send.service.js";
import { addOrderLine, createOrder, shipAll } from "../perfume/orders.service.js";
import { ensureScentsxCustomerLink, ScentsxLinkInvalid, scopeToScentsx } from "./links.service.js";
import { invoiceSalesOrder } from "./sales-invoice.service.js";
import { isDutyFreeStore } from "./sales-tax.service.js";
import { screenParty } from "./sanctions.service.js";

export const directInvoiceSchema = z.object({
  /** The customer (perfume contact company, approved as a customer). */
  contact_company_id: z.string().uuid(),
  /** The store / warehouse the goods leave from (inventory is relieved there). */
  location_code: z.string().min(1).max(40),
  /** wholesale → 4000, retail → 4010 (the same channel accounts the order invoice uses). */
  channel: z.enum(["wholesale", "retail"]).default("wholesale"),
  /** Duty-free store only: true = for export (no sales tax), false = stays in the USA (taxed). Required there, refused elsewhere. */
  for_export: z.boolean().nullish(),
  payment_terms_id: z.string().uuid().nullish(),
  tax_code_id: z.string().uuid().nullish(),
  memo: z.string().trim().max(4000).nullish(),
  lines: z.array(z.object({
    item_id: z.string().uuid(),
    qty: z.number().int().min(1).max(1_000_000),
    unit_price_cents: z.number().int().min(0).max(100_000_000),
    price_override_reason: z.string().trim().min(3).max(500).optional(),
  })).min(1).max(500),
});

export async function createDirectInvoice(c: pg.PoolClient, uid: string, x: z.infer<typeof directInvoiceSchema>) {
  const co = await scopeToScentsx(c);
  const company = (await c.query<{ name: string }>(
    `SELECT name FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL`, [x.contact_company_id])).rows[0];
  if (!company) throw new ScentsxLinkInvalid("customer not found");

  // The customer's ScentsX link (refused if not approved as a customer) and its OFAC screening — the same gate the store sale runs.
  const customerId = await ensureScentsxCustomerLink(c, uid, x.contact_company_id);
  if (!(await c.query(`SELECT 1 FROM scentsx.sanctions_screenings WHERE customer_id = $1::uuid LIMIT 1`, [customerId])).rowCount) {
    await screenParty(c, uid, { kind: "customer", id: customerId });
  }

  const dutyFree = await isDutyFreeStore(c, x.location_code);
  if (dutyFree && x.for_export == null) throw new ScentsxLinkInvalid("Duty-free store — mark the invoice For export or Stays in the USA");
  if (!dutyFree && x.for_export === true) throw new ScentsxLinkInvalid("Only a duty-free store sells for export without export proof — invoice the export from its sales order with the proof attached");

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const order = await createOrder(c, uid, {
    company_id: x.contact_company_id, customer_name: company.name, customer_email: null, customer_phone: null, ship_to: null,
    terms: null, notes: x.memo?.trim() ? `Direct invoice · ${x.memo.trim()}` : "Direct invoice",
    location_code: x.location_code, order_date: today, sale_for_export: dutyFree ? x.for_export : null,
    payment_terms_id: x.payment_terms_id ?? null, tax_code_id: x.tax_code_id ?? null,
  });
  for (const l of x.lines) {
    await addOrderLine(c, uid, order.id, { item_id: l.item_id, description: null, upc: null, qty: l.qty, unit_price_cents: l.unit_price_cents,
      ...(l.price_override_reason ? { price_override_reason: l.price_override_reason } : {}) });
  }
  // Stock leaves the store (refused when the store does not hold enough) and COGS posts — the shipment engine.
  await shipAll(c, uid, order.id, x.location_code);
  // Tax, sanctions, revenue account, terms → due date: the order-invoice engine.
  const inv = await invoiceSalesOrder(c, uid, order.id, x.channel);
  const sent = await sendDraftInvoice(c, { invoiceId: inv.invoice_id, operatingCompanyId: co, userId: uid, mode: "live_feed" });
  if (!sent.ok) {
    const e = sent as { error: string; message?: string };
    throw new ScentsxLinkInvalid(`the invoice could not be posted: ${e.message ?? e.error}`);
  }
  const total = (await c.query<{ t: string }>(
    `SELECT (subtotal_cents + coalesce(tax_cents, 0))::bigint::text AS t FROM accounting.invoices WHERE id = $1::uuid AND operating_company_id = $2::uuid`,
    [inv.invoice_id, co])).rows[0]!.t;
  return { invoice_id: inv.invoice_id, invoice_display_id: inv.display_id, order_id: order.id, order_number: order.number,
    total_cents: Number(total), tax_cents: inv.tax_cents, tax_reason: inv.tax_reason };
}
