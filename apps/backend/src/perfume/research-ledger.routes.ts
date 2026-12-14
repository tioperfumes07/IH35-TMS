/**
 * Contact Match Engine ledger routes — /api/v1/perfume/research/* (ROUND 133.3, PR-A). Owner + desk user only, like
 * every perfume route (RLS perfume.is_owner() underneath). Insert and read only: nothing here changes a stored value
 * or removes a row (tools/guards/research-ledger-append-only.mjs).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "./desk.routes.js";
import { attemptsBody, candidatesBody, insertAttempts, insertCandidates, ledgerSummary, listForCompany } from "./research-ledger.service.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}

const RL_READ = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_BULK = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } }, bodyLimit: 4 * 1024 * 1024 } as const;
const companyParams = z.object({ id: z.string().uuid() });

export async function registerPerfumeResearchLedgerRoutes(app: FastifyInstance): Promise<void> {
  // Found facts, up to 500 per call. The same fact from the same page is stored once (counted back as a duplicate).
  app.post("/api/v1/perfume/research/candidates", RL_BULK, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = candidatesBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", issues: b.error.issues.slice(0, 20) });
    return withCurrentUser(uid, (c) => insertCandidates(c, b.data.candidates, uid));
  });
  // Search and page-read attempts, up to 500 per call.
  app.post("/api/v1/perfume/research/attempts", RL_BULK, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = attemptsBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", issues: b.error.issues.slice(0, 20) });
    return withCurrentUser(uid, (c) => insertAttempts(c, b.data.attempts));
  });
  // Everything on file for one company: candidates with their decisions, and every attempt made.
  app.get("/api/v1/perfume/research/company/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = companyParams.safeParse(req.params ?? {}); if (!p.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => listForCompany(c, p.data.id));
  });
  // Counts by decision, finder, kind and method.
  app.get("/api/v1/perfume/research/summary", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => ledgerSummary(c));
  });
}
