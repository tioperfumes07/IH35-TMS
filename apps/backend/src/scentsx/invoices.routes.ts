/**
 * ScentsX A/R Invoices. Owner + perfume desk only. Reads: list / page / customers. One write: POST /invoices/direct — the
 * direct invoice (owner 2026-11-30 11:11 CT), which runs the existing order → ship → invoice → post chain (direct-invoice.service).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "../perfume/desk.routes.js";
import { ScentsxLinkInvalid, ScentsxLinkNotFound, ScentsxNotSetUp } from "./links.service.js";
import { getScentsxInvoice, invoicesQuery, listScentsxInvoiceCustomers, listScentsxInvoices } from "./invoices.service.js";
import { createDirectInvoice, directInvoiceSchema } from "./direct-invoice.service.js";
import { ScentsxTaxRefused } from "./sales-tax.service.js";
import { InvInvalid } from "../perfume/inventory.service.js";
import { OrderInvalid } from "../perfume/orders.service.js";
import { AcctInvalid } from "../perfume/accounts.service.js";
import { DocCatalogInvalid } from "../perfume/doc-catalogs.service.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}
const RL_READ = { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } } as const;
const RL_WRITE = { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } } as const;
/** Every refusal the sale chain can raise, as a 400/409 with its reason (never a 500): not enough stock at the store, a price under
 *  the minimum without a reason, an unapproved customer, a tax code without its certificate, a bad terms / tax-code pick. */
export function saleChainRefusal(reply: FastifyReply, e: unknown) {
  if (e instanceof ScentsxTaxRefused) return reply.code(409).send({ error: "tax_refused", message: e.message });
  if (e instanceof InvInvalid || e instanceof OrderInvalid || e instanceof AcctInvalid || e instanceof DocCatalogInvalid) {
    return reply.code(400).send({ error: "invalid", message: (e as Error).message });
  }
  return null;
}
function fail(reply: FastifyReply, e: unknown) {
  if (e instanceof ScentsxNotSetUp) return reply.code(409).send({ error: "scentsx_not_set_up", message: e.message });
  if (e instanceof ScentsxLinkInvalid) return reply.code(400).send({ error: "invalid", message: e.message });
  if (e instanceof ScentsxLinkNotFound) return reply.code(404).send({ error: "not_found" });
  throw e;
}

export async function registerScentsxInvoiceRoutes(app: FastifyInstance) {
  app.get("/api/v1/scentsx/invoices", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const raw = req.query as Record<string, string | string[]>;
    const customer_ids = Array.isArray(raw["customer_ids[]"]) ? raw["customer_ids[]"] : raw["customer_ids[]"] ? [raw["customer_ids[]"]] : undefined;
    const q = invoicesQuery.safeParse({ ...raw, customer_ids }); if (!q.success) return reply.code(400).send({ error: "invalid", issues: q.error.issues });
    try { return await withCurrentUser(uid, (c) => listScentsxInvoices(c, q.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/invoices/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => getScentsxInvoice(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/invoice-customers", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return { customers: await withCurrentUser(uid, (c) => listScentsxInvoiceCustomers(c)) }; } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/scentsx/invoices/direct", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = directInvoiceSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid", issues: b.error.issues });
    try { return { invoice: await withCurrentUser(uid, (c) => createDirectInvoice(c, uid, b.data)) }; }
    catch (e) { return saleChainRefusal(reply, e) ?? fail(reply, e); }
  });
}
