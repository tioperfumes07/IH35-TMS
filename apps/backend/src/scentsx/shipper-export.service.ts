/**
 * SCENTSX Shipper Export — L.62.2 (owner 2026-11-29 14:59 CT).
 * When a customer exports purchased goods from the US, they are exempt from Texas sales tax.
 * This service reverses the sales tax on an issued invoice: credit memo Dr 2100/tax_account Cr A/R,
 * applied to the invoice; then an immediate customer refund. No merchandise is credited. No new tables.
 * Tracking: credit_memos.notes contains "SHIPPER-EXPORT:{{invoice_id}}" — queries for duplicates use it.
 */
import type pg from "pg";
import { z } from "zod";
import { createCreditMemoInClientTx } from "../accounting/credit-memo-create.service.js";
import { createCustomerRefundInClientTx, REFUND_METHODS } from "../accounting/customer-refunds.service.js";
import { addExportProof } from "./sanctions.service.js";
import { scopeToScentsx, ScentsxLinkInvalid, ScentsxLinkNotFound } from "./links.service.js";

export const shipperExportSchema = z.object({
  bank_account_id: z.string().uuid(),
  method: z.enum(REFUND_METHODS),
  reference: z.string().trim().max(80).nullish(),
  // Export proof (all optional — walk-in with no file is allowed)
  file_id: z.string().uuid().nullish(),
  proof_kind: z.enum(["broker_export_certification", "foreign_import_papers", "bill_of_lading_outside_us"]).optional(),
  document_number: z.string().trim().max(80).nullish(),
  crossed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  port: z.string().trim().max(80).nullish(),
  notes: z.string().trim().max(2000).nullish(),
});

export async function shipperExport(c: pg.PoolClient, uid: string, invoiceId: string, x: z.infer<typeof shipperExportSchema>) {
  const co = await scopeToScentsx(c);

  // Load invoice + tax totals (FOR UPDATE to serialise concurrent exports on the same invoice)
  const inv = (await c.query<{
    id: string; number: string | null; status: string; customer_id: string;
    tax_cents: string; tax_account_id: string | null; so_id: string | null;
  }>(
    `SELECT i.id::text, i.display_id AS number, i.status, i.customer_id::text,
            coalesce(sum(il.line_total_cents) FILTER (WHERE il.line_type = 'tax'), 0)::text AS tax_cents,
            (array_agg(il.account_id::text) FILTER (WHERE il.line_type = 'tax'))[1] AS tax_account_id,
            (SELECT sol.order_id::text FROM scentsx.sales_order_invoice_lines oil
               JOIN perfume.sales_order_lines sol ON sol.id = oil.so_line_id
              WHERE oil.invoice_id = i.id LIMIT 1) AS so_id
       FROM accounting.invoices i
       LEFT JOIN accounting.invoice_lines il ON il.invoice_id = i.id AND il.soft_deleted_at IS NULL
      WHERE i.id = $1::uuid AND i.operating_company_id = $2::uuid
      GROUP BY i.id FOR UPDATE OF i`,
    [invoiceId, co])).rows[0];
  if (!inv) throw new ScentsxLinkNotFound("Invoice not found on ScentsX.");
  if (!["sent", "partial", "paid"].includes(inv.status))
    throw new ScentsxLinkInvalid(`Invoice is ${inv.status} — only an issued invoice takes a shipper export.`);

  const taxCents = Number(inv.tax_cents);
  if (taxCents <= 0) throw new ScentsxLinkInvalid("This invoice has no sales tax to refund.");

  // Guard: one shipper export per invoice
  const dup = (await c.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM accounting.credit_memos
      WHERE operating_company_id = $1::uuid AND related_invoice_id = $2::uuid
        AND notes ILIKE 'SHIPPER-EXPORT:%' AND voided_at IS NULL`, [co, invoiceId])).rows[0]!;
  if (Number(dup.n) > 0) throw new ScentsxLinkInvalid("A shipper export has already been processed for this invoice.");

  const date = (await c.query<{ d: string }>(`SELECT (now() AT TIME ZONE 'America/Chicago')::date::text d`)).rows[0]!.d;

  // §3.323(e) wait: enforce minimum wait from export date when crossed_on is provided.
  // Border-Mexico stores (Webb/Hidalgo/El Paso TX + San Diego/Imperial CA counties) → 24 h (1 day).
  // All other stores → 7 days.
  if (x.crossed_on) {
    const BORDER_LOCATION_CODES = new Set(["011", "008", "005", "012", "018", "019", "229"]);
    const soRow = inv.so_id
      ? (await c.query<{ loc: string | null }>(
          `SELECT location_code AS loc FROM perfume.sales_orders WHERE id = $1::uuid`,
          [inv.so_id])).rows[0]
      : null;
    const locationCode = soRow?.loc ?? null;
    const isBorder = locationCode ? BORDER_LOCATION_CODES.has(locationCode) : false;
    const minWaitDays = isBorder ? 1 : 7;

    const exportMs = new Date(x.crossed_on + "T00:00:00Z").getTime();
    const todayMs = new Date(date + "T00:00:00Z").getTime();
    const daysSince = Math.floor((todayMs - exportMs) / 86_400_000);
    if (daysSince < minWaitDays) {
      const waitLabel = isBorder ? "24 hours" : "7 days";
      const earliest = new Date(exportMs + minWaitDays * 86_400_000).toISOString().slice(0, 10);
      throw new ScentsxLinkInvalid(
        `§3.323(e): refund not yet allowed — ${waitLabel} must elapse after export date ${x.crossed_on}. Earliest: ${earliest}.`
      );
    }
  }

  // Tax account: use the invoice's own tax account (2100 by default)
  const taxAccountId = inv.tax_account_id ?? (await c.query<{ id: string }>(
    `SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = '2100' AND deactivated_at IS NULL AND coalesce(is_postable, true) LIMIT 1`,
    [co])).rows[0]?.id;
  if (!taxAccountId) throw new ScentsxLinkInvalid("Account 2100 (Sales Tax Payable) is missing or not postable.");

  // Open balance check — apply credit to invoice if balance covers it
  const open = Number((await c.query<{ o: string }>(
    `SELECT (total_cents - accounting.invoice_applied_cents_as_of($1::uuid, 'infinity'::date)
            - coalesce((SELECT sum(applied_cents) FROM accounting.credit_memo_applications WHERE invoice_id = $1::uuid AND voided_at IS NULL), 0))::text o
       FROM accounting.invoices WHERE id = $1::uuid`, [invoiceId])).rows[0]!.o);

  // 1. Credit memo for tax only (Dr 2100, Cr A/R)
  const memoResult = await createCreditMemoInClientTx(c as never, {
    operatingCompanyId: co, userId: uid,
    input: {
      customer_id: inv.customer_id, issue_date: date, amount_cents: taxCents,
      reason: "other", account_id: taxAccountId,
      notes: `SHIPPER-EXPORT:${invoiceId} — tax refund on invoice ${inv.number ?? ""} — USMCA exempt`,
      related_invoice_id: invoiceId, apply_to_invoice: open >= taxCents,
    },
  });
  if ("error" in memoResult) throw new ScentsxLinkInvalid(`Credit memo refused: ${String((memoResult as { error: unknown }).error)}`);
  const creditMemoId = String((memoResult.data as { id: string }).id);

  // 2. Immediate customer refund (Dr A/R credit, Cr bank/cash)
  const refundResult = await createCustomerRefundInClientTx(c as never, {
    operatingCompanyId: co, userId: uid,
    input: {
      credit_memo_id: creditMemoId, bank_account_id: x.bank_account_id,
      amount_cents: taxCents, refund_date: date, method: x.method,
      reference: x.reference ?? null,
      memo: `Shipper export tax refund — ${inv.number ?? ""}`,
    },
  });
  if ("error" in refundResult) throw new ScentsxLinkInvalid(`Refund refused: ${String((refundResult as { error: unknown }).error)}`);
  const refundId = String((refundResult.data as { id: string }).id);

  // 3. Export proof (optional — walk-in with no file is allowed)
  let exportProofId: string | null = null;
  if (x.file_id && inv.so_id) {
    const proof = await addExportProof(c, uid, {
      sales_order_id: inv.so_id, invoice_id: invoiceId,
      proof_kind: x.proof_kind ?? "broker_export_certification",
      document_number: x.document_number ?? null, crossed_on: x.crossed_on ?? null,
      port: x.port ?? null, file_id: x.file_id, notes: x.notes ?? null,
    });
    exportProofId = String((proof as { id: string }).id);
  }

  return { credit_memo_id: creditMemoId, refund_id: refundId, export_proof_id: exportProofId, tax_refunded_cents: taxCents };
}

/** Company bank accounts (for the shipper export / returns refund UI). */
export async function listScentsxBankAccounts(c: pg.PoolClient) {
  const co = await scopeToScentsx(c);
  return (await c.query<{ id: string; name: string; account_type: string; account_number: string | null }>(
    `SELECT b.id::text, b.account_name AS name, b.account_type, a.account_number
       FROM banking.bank_accounts b LEFT JOIN catalogs.accounts a ON a.id = b.ledger_account_id
      WHERE b.operating_company_id = $1::uuid AND b.is_active = true AND b.deactivated_at IS NULL
      ORDER BY a.account_number NULLS LAST, b.account_name`, [co])).rows;
}

/** Find an issued invoice by its display number (for the CONTROL Returns / Shipper Export screen lookup). */
export async function lookupInvoiceByNumber(c: pg.PoolClient, number: string) {
  await scopeToScentsx(c);
  const rows = (await c.query<{
    id: string; number: string | null; customer: string | null; date: string; total_cents: string; tax_cents: string; status: string;
  }>(
    `SELECT i.id::text, i.display_id AS number, cu.customer_name AS customer, i.issue_date::text AS date,
            i.total_cents::text, coalesce(sum(il.line_total_cents) FILTER (WHERE il.line_type = 'tax'), 0)::text AS tax_cents,
            i.status
       FROM accounting.invoices i
       LEFT JOIN mdata.customers cu ON cu.id = i.customer_id
       LEFT JOIN accounting.invoice_lines il ON il.invoice_id = i.id AND il.soft_deleted_at IS NULL
      WHERE i.operating_company_id = scentsx.company_id()
        AND i.display_id ILIKE $1 AND i.display_id IS NOT NULL
      GROUP BY i.id, cu.customer_name
      ORDER BY i.issue_date DESC LIMIT 10`,
    [`%${number.replace(/[%_]/g, "\\$&")}%`])).rows;
  return rows.map((r) => ({ ...r, total_cents: Number(r.total_cents), tax_cents: Number(r.tax_cents) }));
}
