/**
 * ScentsX store sale routes — L.62.1 (owner 2026-11-29).
 * POST /api/v1/scentsx/store-sale — POS register sale: one atomic chain.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "../perfume/desk.routes.js";
import { ScentsxLinkInvalid, ScentsxNotSetUp } from "./links.service.js";
import { createStoreSale, StoreSaleError, storeSaleSchema } from "./store-sale.service.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}
const RL_WRITE = { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } } as const;

export function registerStoreSaleRoutes(app: FastifyInstance) {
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
      if (e instanceof ScentsxNotSetUp) return reply.code(409).send({ error: "scentsx_not_set_up", message: (e as Error).message });
      if (e instanceof ScentsxLinkInvalid) return reply.code(400).send({ error: "invalid", message: (e as Error).message });
      throw e;
    }
  });
}
