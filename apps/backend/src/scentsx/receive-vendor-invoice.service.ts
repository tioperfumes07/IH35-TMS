/**
 * L.62.0 — Receive inventory straight from the vendor's invoice, no purchase order (owner 2026-11-29 15:01 CT: "The purchase orders can be
 * converted to receive inventory but I don't always create purchase orders, so I work off the invoice I get from vendor").
 * CONTROL "Receive Inventory": Invoice no. · Date · Vendor · Item code | Description | Quantity | Rec. cost. QuickBooks: a bill with items.
 *
 * One save, one transaction, the existing engines only — no new posting math:
 *   1. a purchase record for the invoice (perfume.purchase_orders, note "Received from vendor invoice …") — the audit trail and the lots'
 *      purchase_order_id; the owner receiving approves it (your own approval amount still applies to anyone else);
 *   2. receivePurchase → stock in at the invoice cost (lots, stock moves → the poster: Dr Inventory / Cr GRNI);
 *   3. billPurchaseOrder with the vendor's invoice number → Dr GRNI / Cr A/P, freight-in / customs spread as landed cost.
 * The same vendor invoice number for the same vendor is refused (never received or billed twice).
 */
import type pg from "pg";
import { z } from "zod";
import { addPurchaseLine, approvePurchase, createPurchaseOrder, poApprovalOverCents, receivePurchase } from "../perfume/purchases.service.js";
import { billPurchaseOrder, purchaseBillSchema } from "./purchase-bill.service.js";
import { scopeToScentsx, ScentsxLinkInvalid } from "./links.service.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const receiveVendorInvoiceSchema = z.object({
  vendor_id: z.string().uuid(),
  vendor_invoice_number: z.string().trim().min(1).max(80),
  invoice_date: date,
  due_date: date.nullable().optional(),
  location_code: z.string().min(1).max(40),
  memo: z.string().trim().max(500).nullable().optional(),
  lines: z.array(z.object({
    item_id: z.string().uuid(),
    qty: z.number().int().min(1).max(1_000_000),
    unit_cost_cents: z.number().int().min(1).max(100_000_000_00),
    lot_code: z.string().trim().max(80).nullable().optional(),
  })).min(1).max(2000),
  charges: purchaseBillSchema.shape.charges,
});
export type ReceiveVendorInvoiceInput = z.infer<typeof receiveVendorInvoiceSchema>;

export async function receiveVendorInvoice(c: pg.PoolClient, uid: string, x: ReceiveVendorInvoiceInput) {
  const co = await scopeToScentsx(c);
  const dup = (await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM perfume.purchase_orders p
      WHERE p.vendor_id = $1::uuid AND p.archived_at IS NULL AND p.status <> 'cancelled'
        AND p.notes LIKE 'Received from vendor invoice ' || $2 || ' %'`, [x.vendor_id, x.vendor_invoice_number])).rows[0]!.n
    + (await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM accounting.bills b JOIN scentsx.vendor_links l ON l.vendor_id::text = b.vendor_id::text AND l.voided_at IS NULL
      WHERE b.operating_company_id = $1::uuid AND l.perfume_vendor_id = $2::uuid AND b.bill_number = $3 AND b.voided_at IS NULL AND b.revoked_at IS NULL`,
    [co, x.vendor_id, x.vendor_invoice_number])).rows[0]!.n;
  if (dup) throw new ScentsxLinkInvalid(`Invoice ${x.vendor_invoice_number} from this vendor is already received — open it instead of receiving it twice`);

  const po = await createPurchaseOrder(c, uid, {
    vendor_id: x.vendor_id, location_code: x.location_code, order_date: x.invoice_date, currency: "USD",
    terms: null, notes: `Received from vendor invoice ${x.vendor_invoice_number} (no purchase order)${x.memo?.trim() ? ` — ${x.memo.trim()}` : ""}`,
  } as never);
  const lineIds: Array<{ id: string; qty: number; cost: number; lot: string | null }> = [];
  for (const l of x.lines) {
    const r = await addPurchaseLine(c, uid, po.id, { item_id: l.item_id, qty: l.qty, unit_cost_cents: l.unit_cost_cents } as never);
    lineIds.push({ id: r.id, qty: l.qty, cost: l.unit_cost_cents, lot: l.lot_code ?? null });
  }
  // The owner receiving the invoice is the approval; the approval amount stays the control for every other receipt.
  if ((await poApprovalOverCents(c)) != null) await approvePurchase(c, uid, po.id, `Received from vendor invoice ${x.vendor_invoice_number}`);
  const received = await receivePurchase(c, uid, po.id, { location_code: x.location_code, lines: lineIds.map((l) => ({ line_id: l.id, qty: l.qty, lot_code: l.lot })) });
  const bill = await billPurchaseOrder(c, uid, po.id, {
    vendor_invoice_number: x.vendor_invoice_number, bill_date: x.invoice_date, due_date: x.due_date ?? null, memo: x.memo ?? null,
    lines: lineIds.map((l) => ({ po_line_id: l.id, qty: l.qty, unit_price_cents: l.cost })), charges: x.charges ?? [],
  } as never);
  return { purchase_order_id: po.id, purchase_number: po.number, units: received.units, lines: received.lines, bill };
}
