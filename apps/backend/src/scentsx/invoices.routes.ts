/**
 * ScentsX A/R Invoices — read routes. Owner + perfume desk only. Every write (create / void / receive-payment) goes
 * through the existing accounting invoice and payment engines — these routes never write.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "../perfume/desk.routes.js";
import { ScentsxLinkInvalid, ScentsxLinkNotFound, ScentsxNotSetUp } from "./links.service.js";
import { getScentsxInvoice, invoicesQuery, listScentsxInvoiceCustomers, listScentsxInvoices } from "./invoices.service.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}
const RL_READ = { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } } as const;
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
}
