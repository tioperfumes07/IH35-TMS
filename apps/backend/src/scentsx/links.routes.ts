/**
 * SCENTSX B3a routes — ScentsX LLC's company summary and the perfume <-> engine links (customers, vendors,
 * documents). Owner 2026-11-26 20:13 / 20:16 CT; design https://claude.ai/artifact/VQ83ogvJyPpVoop1FNKJXC.
 * Same gate as the TIO Perfumes desk: Owner role AND perfume.desk_users. Links are voided, never deleted.
 */
import { itemBooks, itemBooksQuery, makeItemsSchema, makeScentsxItems, repairMergedItemLinks, syncScentsxItemAccounts } from "./item-links.service.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { pendingStockMoves, postPendingStockMoves } from "./stock-move-poster.service.js";
import { billableLines, invoiceSalesOrder } from "./sales-invoice.service.js";
import { creditExposure } from "./credit-exposure.service.js";
import { salesReport } from "./sales-report.service.js";
import { agingQuery, agingReport, customerAccount } from "./receivables.service.js";
import { createReturn, listReturns, returnableLines, returnSchema } from "./returns.service.js";
import { receiveVendorInvoice, receiveVendorInvoiceSchema } from "./receive-vendor-invoice.service.js";
import { PoInvalid } from "../perfume/purchases.service.js";
import { billablePoLines, billPurchaseOrder, creditVendorReturn, purchaseBillSchema, purchaseOrderBills, vendorReturnCreditSchema } from "./purchase-bill.service.js";
import { payablesAging, payablesQuery, ScentsxVendorNotOnBooks, vendorAccount } from "./payables.service.js";
import { inventoryTieOut } from "./inventory-tieout.service.js";
import { allSubledgerTieOuts } from "./subledger-tieout.service.js";
import ExcelJS from "exceljs";
import { budgetVsActual, copyFromActuals, getBudget, getBudgetYtdKpi, netIncomeSign, listBudgets, setBudgetLines, spreadEvenly, upsertBudget, voidBudget } from "./budget.service.js";
import { accountMapSchema, itemAccountMap, itemPostingAccounts, setCategoryAccounts, setItemAccounts } from "./item-accounts.service.js";
import { hasExportProof, hasResaleCertificate, partyStatus, screenParty } from "./sanctions.service.js";
import { listScentsxBankAccounts, lookupInvoiceByNumber, shipperExport, shipperExportSchema } from "./shipper-export.service.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "../perfume/desk.routes.js";
import { generalLedger, glQuery } from "./general-ledger.service.js";
import { salesTaxLiability, salesTaxQuery, ScentsxSalesTaxNotMapped, addTexasSalesTax, ScentsxTaxRefused } from "./sales-tax.service.js";
import {
  createLink, eligibleForScentsxCustomer, listDocumentLinks, scopeToScentsx, listLinks, scentsxAccountRegister, scentsxChart, scentsxSummary, updateCompanyFacts, ScentsxLinkInvalid, ScentsxLinkNotFound, ScentsxNotSetUp, voidLink, type LinkKind,
} from "./links.service.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}

const RL_READ = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_WRITE = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const uuid = z.string().uuid();
const KIND = { customer: "customer-links", vendor: "vendor-links" } as const;

function fail(reply: FastifyReply, e: unknown) {
  if (e instanceof ScentsxNotSetUp) return reply.code(409).send({ error: "scentsx_not_set_up", message: e.message });
  if (e instanceof ScentsxLinkInvalid) return reply.code(400).send({ error: "invalid", message: e.message });
  if (e instanceof ScentsxLinkNotFound) return reply.code(404).send({ error: "not_found" });
  if (e instanceof ScentsxVendorNotOnBooks) return reply.code(409).send({ error: "vendor_not_on_books", message: e.message, supplier_name: e.supplierName });
  // Sales tax refused (store without a rate, duty-free, posted invoice …): a plain message, never a 500.
  if (e instanceof ScentsxTaxRefused) return reply.code(409).send({ error: "tax_refused", message: e.message });
  throw e;
}

export async function registerScentsxLinkRoutes(app: FastifyInstance) {
  // Receivables — CONTROL's Aging Balance Report / Customer Account Status / Invoice History (owner 2026-11-27 13:50 CT). Read only;
  // payments are recorded and voided through the existing /api/v1/accounting/payments engine.
  app.get("/api/v1/scentsx/receivables/aging", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = agingQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query", message: q.error.issues[0]?.message ?? "Bad aging query" });
    try { return await withCurrentUser(uid, (c) => agingReport(c, q.data)); } catch (e) { return fail(reply, e); }
  });
  // Bank accounts for the shipper export / returns refund UI
  app.get("/api/v1/scentsx/bank-accounts", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, async (c) => ({ banks: await listScentsxBankAccounts(c) })); } catch (e) { return fail(reply, e); }
  });
  // Invoice lookup by display number (CONTROL Returns / Shipper Export screen)
  app.get("/api/v1/scentsx/invoices/lookup", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const { number } = req.query as { number?: string };
    if (!number || number.trim().length < 2) return reply.code(400).send({ error: "number_required", message: "Provide at least 2 characters of the invoice number." });
    try { return await withCurrentUser(uid, async (c) => ({ invoices: await lookupInvoiceByNumber(c, number.trim()) })); } catch (e) { return fail(reply, e); }
  });
  // Shipper export — L.62.2: credit memo for tax only + immediate customer refund (existing engines)
  app.post("/api/v1/scentsx/invoices/:id/shipper-export", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = shipperExportSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid", message: b.error.issues[0]?.message ?? "Bad input" });
    try { return reply.code(201).send(await withCurrentUser(uid, (c) => shipperExport(c, uid, id.data, b.data))); } catch (e) { return fail(reply, e); }
  });
  // Sales returns — CONTROL Returns (migration 202617080100): credit memo(s) through the one credit-memo writer + restock at shipped cost.
  app.get("/api/v1/scentsx/returns", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, async (c) => ({ returns: await listReturns(c) })); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/invoices/:id/returnable", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => returnableLines(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  // "Add Texas sales tax" — adds a tax line at 8.25% of the invoice subtotal; refuses if the customer
  // has a resale cert on file. The posting engine reads tax_cents from the header to post to 2100.
  app.post("/api/v1/scentsx/invoices/:id/add-texas-sales-tax", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return reply.code(201).send(await withCurrentUser(uid, (c) => addTexasSalesTax(c, uid, id.data))); } catch (e) {
      if (e instanceof ScentsxTaxRefused) return reply.code(409).send({ error: "tax_refused", message: e.message });
      if (e instanceof ScentsxSalesTaxNotMapped) return reply.code(409).send({ error: "sales_tax_account_not_mapped", message: e.message });
      return fail(reply, e);
    }
  });
  app.post("/api/v1/scentsx/returns", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = returnSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid", message: b.error.issues[0]?.message ?? "Bad return" });
    try { return reply.code(201).send(await withCurrentUser(uid, (c) => createReturn(c, uid, b.data))); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/scentsx/purchase-orders/:id/vendor-credit", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = vendorReturnCreditSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid", message: b.error.issues[0]?.message ?? "Bad credit" });
    try { return reply.code(201).send(await withCurrentUser(uid, (c) => creditVendorReturn(c, uid, id.data, b.data))); } catch (e) { return fail(reply, e); }
  });
  // Payables — A/P aging by vendor + vendor account (read only; bills are paid / voided through /api/v1/accounting/bills/:id/pay | void).
  app.get("/api/v1/scentsx/payables/aging", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = payablesQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    try { return await withCurrentUser(uid, (c) => payablesAging(c, q.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/payables/vendors/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const q = payablesQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    try { return await withCurrentUser(uid, (c) => vendorAccount(c, id.data, q.data)); } catch (e) { return fail(reply, e); }
  });
  // Purchase bills (migration 202617120100): a received perfume PO billed through the one bill writer + poster (GRNI -> A/P).
  app.get("/api/v1/scentsx/purchase-orders/:id/billable", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, async (c) => ({ lines: await billablePoLines(c, id.data), bills: await purchaseOrderBills(c, id.data) })); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/scentsx/purchase-orders/:id/bill", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = purchaseBillSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid", message: b.error.issues[0]?.message ?? "Bad bill" });
    try { return reply.code(201).send(await withCurrentUser(uid, (c) => billPurchaseOrder(c, uid, id.data, b.data))); } catch (e) { return fail(reply, e); }
  });
  // L.62.0 — receive inventory straight from the vendor's invoice, no PO (owner 2026-11-29 15:01 CT).
  app.post("/api/v1/scentsx/receive-vendor-invoice", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = receiveVendorInvoiceSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid", message: b.error.issues[0]?.message ?? "Bad vendor invoice" });
    try { return reply.code(201).send(await withCurrentUser(uid, (c) => receiveVendorInvoice(c, uid, b.data))); } catch (e) {
      if (e instanceof PoInvalid) return reply.code(409).send({ error: "invalid", message: e.message });
      return fail(reply, e);
    }
  });
  app.get("/api/v1/scentsx/receivables/customers/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const q = agingQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query", message: q.error.issues[0]?.message ?? "Bad aging query" });
    try { return await withCurrentUser(uid, (c) => customerAccount(c, id.data, q.data)); } catch (e) { return fail(reply, e); }
  });
  // Item → Inventory / COGS accounts (owner 2026-11-27 08:10 CT, migration 202617050100).
  app.get("/api/v1/scentsx/item-accounts", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, (c) => itemAccountMap(c)); } catch (e) { return fail(reply, e); }
  });
  app.put("/api/v1/scentsx/item-accounts/category", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = accountMapSchema.extend({ category: z.string().trim().min(1).max(60) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, (c) => setCategoryAccounts(c, uid, b.data.category, b.data)); } catch (e) { return fail(reply, e); }
  });
  app.put("/api/v1/scentsx/item-accounts/item/:id", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    const b = accountMapSchema.safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, (c) => setItemAccounts(c, uid, id.data, b.data)); } catch (e) { return fail(reply, e); }
  });
  // M21 Items → books: each item's accounts + its ScentsX product (catalogs.items), and the bulk "Make ScentsX item".
  app.get("/api/v1/scentsx/item-books", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = itemBooksQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    try { return await withCurrentUser(uid, (c) => itemBooks(c, q.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/scentsx/item-books/make-items", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = makeItemsSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, (c) => makeScentsxItems(c, uid, b.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/scentsx/item-books/sync-accounts", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = z.object({ max: z.number().int().min(1).max(500).default(500) }).safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, (c) => syncScentsxItemAccounts(c, uid, b.data.max)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/scentsx/item-books/repair-merged", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, (c) => repairMergedItemLinks(c, uid)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/item-accounts/item/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => itemPostingAccounts(c, id.data)); } catch (e) { return fail(reply, e); }
  });

  app.get("/api/v1/scentsx/company", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, async (c) => ({ company: await scentsxSummary(c) })); } catch (e) { return fail(reply, e); }
  });

  app.patch("/api/v1/scentsx/company/facts", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = z.object({ fiscal_year_end: z.string().regex(/^\d{2}-\d{2}$/).optional().nullable(), formed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable() }).safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "invalid", issues: body.error.issues });
    try {
      return await withCurrentUser(uid, async (c) => {
        const co = await scentsxSummary(c);
        await updateCompanyFacts(c, co.id, body.data);
        return { company: await scentsxSummary(c) };
      });
    } catch (e) { return fail(reply, e); }
  });

  app.get("/api/v1/scentsx/accounts", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, async (c) => ({ accounts: await scentsxChart(c) })); } catch (e) { return fail(reply, e); }
  });

  // ROUND L.31 M11 — sales tax liability for a period (read only; scentsx/sales-tax.service.ts).
  app.get("/api/v1/scentsx/sales-tax/liability", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = salesTaxQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid", issues: q.error.issues });
    try { return await withCurrentUser(uid, (c) => salesTaxLiability(c, q.data)); } catch (e) {
      if (e instanceof ScentsxSalesTaxNotMapped) return reply.code(409).send({ error: "sales_tax_account_not_mapped", message: e.message });
      return fail(reply, e);
    }
  });
  // ROUND L.31 M16 remainder — the General Ledger (read only over posted lines; scentsx/general-ledger.service.ts).
  app.get("/api/v1/scentsx/general-ledger", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = glQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid", issues: q.error.issues });
    try { return await withCurrentUser(uid, (c) => generalLedger(c, q.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/accounts/:id/register", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, async (c) => ({ lines: await scentsxAccountRegister(c, id.data) })); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/sales-orders/:id/billing", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      return await withCurrentUser(uid, async (c) => {
        const lines = await billableLines(c, id.data);
        const invoices = await listDocumentLinks(c, { sales_order_id: id.data });
        const so = await c.query<{ company_id: string | null }>(`SELECT company_id::text FROM perfume.sales_orders WHERE id = $1::uuid`, [id.data]);
        const contact = so.rows[0]?.company_id ?? null;
        const link = contact ? await c.query<{ customer_id: string }>(`SELECT customer_id::text FROM scentsx.customer_links WHERE contact_company_id = $1::uuid AND voided_at IS NULL LIMIT 1`, [contact]) : null;
        const customerId = link?.rows[0]?.customer_id ?? null;
        const proofs = await c.query(
          `SELECT id::text, proof_kind, document_number, crossed_on::text, port, file_id::text, created_at FROM scentsx.export_proofs
            WHERE sales_order_id = $1::uuid AND voided_at IS NULL ORDER BY created_at`, [id.data]
        );
        return {
          lines, invoices, export_proofs: proofs.rows, export_proof_on_file: await hasExportProof(c, id.data),
          resale_certificate_on_file: contact ? await hasResaleCertificate(c, contact) : false,
          sanctions: customerId ? await partyStatus(c, { kind: "customer", id: customerId }) : null,
        };
      });
    } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/scentsx/sales-orders/:id/invoice", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id);
    const b = z.object({ channel: z.enum(["wholesale", "retail", "export"]).default("wholesale") }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, async (c) => ({ invoice: await invoiceSalesOrder(c, uid, id.data, b.data.channel) })); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/customers/:companyId/compliance", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { companyId?: string }).companyId);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      return await withCurrentUser(uid, async (c) => {
        await scopeToScentsx(c);
        const link = await c.query<{ customer_id: string }>(`SELECT customer_id::text FROM scentsx.customer_links WHERE contact_company_id = $1::uuid AND voided_at IS NULL LIMIT 1`, [id.data]);
        const customerId = link.rows[0]?.customer_id ?? null;
        return {
          customer_id: customerId,
          resale_certificate_on_file: await hasResaleCertificate(c, id.data),
          sanctions: customerId ? await partyStatus(c, { kind: "customer", id: customerId }) : await partyStatus(c, { kind: "contact_company", id: id.data }),
        };
      });
    } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/customers/:companyId/credit", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { companyId?: string }).companyId);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, async (c) => ({ credit: await creditExposure(c, id.data) })); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/inventory/tie-out", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const asOf = (req.query as { as_of?: string }).as_of;
    try { return await withCurrentUser(uid, async (c) => ({ tie_out: await inventoryTieOut(c, asOf) })); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/books/subledger-tieout", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, async (c) => ({ tie_out: await allSubledgerTieOuts(c) })); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/reports/sales", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = req.query as { by?: string; from?: string; to?: string; currency?: string };
    const by = q.by === "item" ? "item" : q.by === "customer" ? "customer" : q.by === "brand" ? "brand" : null;
    if (!by || !q.from || !q.to) return reply.code(400).send({ error: "invalid_query", message: "by=customer|item|brand, from and to (YYYY-MM-DD) are required" });
    const currency = q.currency === "MXN" ? "MXN" : q.currency === "USD" ? "USD" : undefined;
    try { return await withCurrentUser(uid, async (c) => ({ report: await salesReport(c, by, q.from!, q.to!, currency) })); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/stock-moves/pending", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, async (c) => ({ pending: (await pendingStockMoves(c)).count })); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/scentsx/stock-moves/post-pending", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, async (c) => ({ result: await postPendingStockMoves(c, { userId: uid, role: "Owner" }) })); } catch (e) { return fail(reply, e); }
  });

  // E2: contacts eligible for bulk "Make ScentsX customer" (have email, not yet linked).
  app.get("/api/v1/scentsx/customer-links/eligible", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const limit = Math.min(Number((req.query as { limit?: string }).limit ?? 500), 500);
    try { return await withCurrentUser(uid, (c) => eligibleForScentsxCustomer(c, limit)); } catch (e) { return fail(reply, e); }
  });

  for (const kind of ["customer", "vendor"] as LinkKind[]) {
    const base = `/api/v1/scentsx/${KIND[kind]}`;
    app.get(base, RL_READ, async (req, reply) => {
      const uid = await ownerOnly(req, reply); if (!uid) return;
      const q = z.object({ desk_id: uuid.optional(), engine_id: uuid.optional() }).safeParse(req.query ?? {});
      if (!q.success) return reply.code(400).send({ error: "invalid_query" });
      try { return await withCurrentUser(uid, async (c) => ({ links: await listLinks(c, kind, q.data) })); } catch (e) { return fail(reply, e); }
    });
    app.post(base, RL_WRITE, async (req, reply) => {
      const uid = await ownerOnly(req, reply); if (!uid) return;
      const b = z.object({ desk_id: uuid, engine_id: uuid }).safeParse(req.body ?? {});
      if (!b.success) return reply.code(400).send({ error: "invalid_body" });
      try {
        return await withCurrentUser(uid, async (c) => {
          const link = await createLink(c, uid, kind, b.data.desk_id, b.data.engine_id);
          // OFAC: a new ScentsX customer / vendor is screened the moment it is linked, once a list is loaded (design §8).
          const listed = await c.query(`SELECT 1 FROM scentsx.sanctions_list_loads LIMIT 1`);
          const screening = listed.rowCount ? await screenParty(c, uid, { kind, id: b.data.engine_id }) : null;
          return { link, screening };
        });
      } catch (e) { return fail(reply, e); }
    });
    app.post(`${base}/:id/void`, RL_WRITE, async (req, reply) => {
      const uid = await ownerOnly(req, reply); if (!uid) return;
      const id = uuid.safeParse((req.params as { id?: string }).id);
      const b = z.object({ reason: z.string().trim().min(3).max(500) }).safeParse(req.body ?? {});
      if (!id.success || !b.success) return reply.code(400).send({ error: "invalid_body" });
      try { return await withCurrentUser(uid, async (c) => ({ link: await voidLink(c, uid, kind, id.data, b.data.reason) })); } catch (e) { return fail(reply, e); }
    });
  }

  // ── Budgets ───────────────────────────────────────────────────────────────────────────────────
  app.get("/api/v1/scentsx/budgets", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, async (c) => ({ budgets: await listBudgets(c) })); } catch (e) { return fail(reply, e); }
  });

  // Static route — must be registered BEFORE /:id so "ytd-kpi" is not treated as a UUID.
  app.get("/api/v1/scentsx/budgets/ytd-kpi", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, async (c) => ({ kpi: await getBudgetYtdKpi(c) })); } catch (e) { return fail(reply, e); }
  });

  app.post("/api/v1/scentsx/budgets", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = z.object({ fiscal_year: z.number().int().min(2000).max(2100), name: z.string().trim().min(1).max(200), description: z.string().trim().max(500).nullable().optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, async (c) => ({ id: await upsertBudget(c, { ...b.data, created_by: uid }) })); } catch (e) { return fail(reply, e); }
  });

  app.get("/api/v1/scentsx/budgets/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      return await withCurrentUser(uid, async (c) => {
        const budget = await getBudget(c, id.data);
        if (!budget) return reply.code(404).send({ error: "not_found" });
        return { budget };
      });
    } catch (e) { return fail(reply, e); }
  });

  app.post("/api/v1/scentsx/budgets/:id/lines", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id);
    const b = z.object({ lines: z.array(z.object({ account_id: uuid, month: z.number().int().min(1).max(12), amount_cents: z.number().int(), note: z.string().max(500).nullable().optional() })).min(1).max(500) }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, async (c) => { await setBudgetLines(c, id.data, b.data.lines); return { ok: true }; }); } catch (e) { return fail(reply, e); }
  });

  app.post("/api/v1/scentsx/budgets/:id/void", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id);
    const b = z.object({ reason: z.string().trim().min(3).max(500) }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, async (c) => { await voidBudget(c, id.data, b.data.reason, uid); return { ok: true }; }); } catch (e) { return fail(reply, e); }
  });

  app.post("/api/v1/scentsx/budgets/:id/copy-from-actuals", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id);
    const b = z.object({ source_year: z.number().int().min(2000).max(2100).optional() }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, async (c) => copyFromActuals(c, id.data, b.data.source_year)); } catch (e) { return fail(reply, e); }
  });

  app.post("/api/v1/scentsx/budgets/:id/spread-evenly", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id);
    const b = z.object({ account_id: uuid, annual_cents: z.number().int() }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, async (c) => { await spreadEvenly(c, id.data, b.data.account_id, b.data.annual_cents); return { ok: true }; }); } catch (e) { return fail(reply, e); }
  });

  app.get("/api/v1/scentsx/budgets/:id/vs-actual", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, async (c) => ({ report: await budgetVsActual(c, id.data) })); } catch (e) { return fail(reply, e); }
  });

  app.get("/api/v1/scentsx/budgets/:id/vs-actual.xlsx", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    let report; try { report = await withCurrentUser(uid, (c) => budgetVsActual(c, id.data)); } catch (e) { return fail(reply, e); }

    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const wb = new ExcelJS.Workbook();
    wb.creator = "ScentsX TMS";
    const ws = wb.addWorksheet(`FY${report.fiscal_year} Budget vs Actual`);

    ws.columns = [
      { header: "Account #", width: 12 },
      { header: "Account Name", width: 36 },
      { header: "Type", width: 18 },
      ...MONTHS.map((m) => ({ header: `Budget ${m}`, width: 13 })),
      { header: "Budget Total", width: 14 },
      { header: "Actual Total", width: 14 },
      { header: "Variance $", width: 14 },
      { header: "Variance %", width: 11 },
    ];

    const USD = '"$"#,##0.00';
    const PCT = '0.00"%"';
    // Column indices for money formatting (1-indexed): months = 4..15, totals = 16,17,18; variance% = 19
    for (let i = 4; i <= 18; i++) ws.getColumn(i).numFmt = USD;
    ws.getColumn(19).numFmt = PCT;

    // QBO Budget vs. Actuals layout: one section per account type with its subtotal, then Net Income
    // (income adds, expense subtracts). Revenue and expense are never summed together.
    const TYPE_ORDER = ["Income", "OtherIncome", "CostOfGoodsSold", "Expense", "OtherExpense", "Asset", "Liability", "Equity"];
    const pctOf = (v: number, b: number) => (b !== 0 ? Math.round((v / Math.abs(b)) * 10000) / 100 : "");
    const sumRows = (rs: typeof report.rows, sign: (t: string) => number) => ({
      months: Array.from({ length: 12 }, (_, m) => rs.reduce((s2, r) => s2 + sign(r.account_type) * r.budget_by_month[m]!, 0)),
      budget: rs.reduce((s2, r) => s2 + sign(r.account_type) * r.budget_ytd, 0),
      actual: rs.reduce((s2, r) => s2 + sign(r.account_type) * r.actual_ytd, 0),
    });
    const types = [...new Set(report.rows.map((r) => r.account_type))].sort((x, y) => { const rank = (t: string) => { const i = TYPE_ORDER.indexOf(t); return i < 0 ? 99 : i; }; return rank(x) - rank(y); });
    for (const t of types) {
      const rs = report.rows.filter((r) => r.account_type === t);
      for (const row of rs) {
        ws.addRow([
          row.account_number, row.account_name, row.account_type,
          ...Array.from({ length: 12 }, (_, m) => row.budget_by_month[m]! / 100),
          row.budget_ytd / 100, row.actual_ytd / 100, row.variance_ytd / 100, row.variance_pct ?? "",
        ]);
      }
      const t1 = sumRows(rs, () => 1);
      const sub = ws.addRow(["", `Total ${t}`, "", ...t1.months.map((v) => v / 100), t1.budget / 100, t1.actual / 100, (t1.actual - t1.budget) / 100, pctOf(t1.actual - t1.budget, t1.budget)]);
      sub.font = { bold: true, name: "Arial" };
    }
    const ni = sumRows(report.rows, (t) => netIncomeSign(t));
    const niRow = ws.addRow(["", "Net Income", "", ...ni.months.map((v) => v / 100), ni.budget / 100, ni.actual / 100, (ni.actual - ni.budget) / 100, pctOf(ni.actual - ni.budget, ni.budget)]);
    niRow.font = { bold: true, name: "Arial" };

    ws.getRow(1).font = { bold: true, name: "Arial" };
    ws.views = [{ state: "frozen", ySplit: 1 }];

    const filename = `ScentsX Budget vs Actual FY${report.fiscal_year} ${report.as_of}.xlsx`;
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", `attachment; filename="${filename}"`)
      .send(buf);
  });

  app.get("/api/v1/scentsx/document-links", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = z.object({
      quote_id: uuid.optional(), sales_order_id: uuid.optional(), purchase_order_id: uuid.optional(),
      invoice_id: uuid.optional(), bill_id: uuid.optional(), journal_entry_id: uuid.optional(),
    }).refine((v) => Object.values(v).some(Boolean), { message: "one filter required" }).safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    try { return await withCurrentUser(uid, async (c) => ({ links: await listDocumentLinks(c, q.data) })); } catch (e) { return fail(reply, e); }
  });
}
