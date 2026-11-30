/**
 * ScentsX store sale routes — L.62.1 + L.64.1 (owner 2026-11-29).
 * POST /api/v1/scentsx/store-sale — POS register sale: one atomic chain.
 * GET  /api/v1/scentsx/store-sale/price — preview item price for customer + location.
 * GET  /api/v1/scentsx/store-sale/tax — preview tax decision for location + customer.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "../perfume/desk.routes.js";
import { ScentsxLinkInvalid, ScentsxNotSetUp } from "./links.service.js";
import { createStoreSale, StoreSaleError, storeSaleSchema, storeSalePrice, storeSaleTax } from "./store-sale.service.js";
import { z } from "zod";
import { ScentsxTaxRefused } from "./sales-tax.service.js";
import { saleChainRefusal } from "./invoices.routes.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}
const RL_WRITE = { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } } as const;

const RL_READ = { config: { rateLimit: { max: 240, timeWindow: "1 minute" } } } as const;
const priceQuery = z.object({ item_id: z.string().uuid(), company_id: z.string().uuid().optional(), qty: z.coerce.number().int().min(1).max(10_000).optional() });
const taxQuery = z.object({ company_id: z.string().uuid().optional(), location_code: z.string().min(1).max(40), for_export: z.enum(["true", "false"]).optional() });

export function registerStoreSaleRoutes(app: FastifyInstance) {
  // The store price of an item: the customer's price level, else the Retail level (never the supplier cost).
  app.get("/api/v1/scentsx/store-sale/price", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = priceQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, async (c) => ({ price: await storeSalePrice(c, q.data.item_id, q.data.company_id ?? null, q.data.qty ?? 1) }));
  });
  // Texas sales tax for this customer (walk-in = taxed 8.25 %), the same decision the invoice engine makes.
  app.get("/api/v1/scentsx/store-sale/tax", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = taxQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    try { return await withCurrentUser(uid, async (c) => ({ tax: await storeSaleTax(c, q.data.company_id ?? null, q.data.location_code, q.data.for_export == null ? null : q.data.for_export === "true") })); }
    catch (e) { if (e instanceof ScentsxTaxRefused) return reply.code(409).send({ error: "tax_refused", message: e.message }); throw e; }
  });

  app.post("/api/v1/scentsx/store-sale", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply);
    if (!uid) return;
    const parsed = storeSaleSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: "invalid_input", issues: parsed.error.issues });
    try {
      const result = await withCurrentUser(uid, (c) => createStoreSale(c, uid, parsed.data));
      return reply.send({ ok: true, result });
    } catch (e) {
      if (e instanceof StoreSaleError) return reply.code(e.code).send({ error: "store_sale_failed", message: e.message });
      if (e instanceof ScentsxTaxRefused) return reply.code(409).send({ error: "tax_refused", message: e.message });
      if (e instanceof ScentsxNotSetUp) return reply.code(409).send({ error: "scentsx_not_set_up", message: (e as Error).message });
      if (e instanceof ScentsxLinkInvalid) return reply.code(400).send({ error: "invalid", message: (e as Error).message });
      // Not enough stock at the store, a price under the minimum, a bad pick — the reason, never a 500.
      const refused = saleChainRefusal(reply, e); if (refused) return refused;
      throw e;
    }
  });
}
