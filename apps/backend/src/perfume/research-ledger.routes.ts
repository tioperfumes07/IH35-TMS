/**
 * Contact Match Engine ledger routes — /api/v1/perfume/research/* (ROUND 133.3, PR-A). Owner + desk user only, like
 * every perfume route (RLS perfume.is_owner() underneath). Insert, read and the owner's decision: nothing here changes a
 * candidate's stored value or source, or removes a row (tools/guards/research-ledger-append-only.mjs). Applying a value
 * to a company field is fill-blank only (scripts/verify-research-decide-fill-blank.mjs).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "./desk.routes.js";
import { engineAllowed } from "./research-engine.routes.js";
import { ENGINE_ACTOR, ENGINE_ROLE } from "./research-engine.service.js";
import { listResearchStatus, statusQuery } from "./research-status.service.js";
import { doubleCodeBody, queueDoubleCountryCodes } from "./double-country-code.service.js";
import { drainBody, drainQueue } from "./drain-queue.service.js";
import { cardsQuery, listQueueCards } from "./research-queue-cards.service.js";
import { attemptsBody, candidatesBody, decideQueueCandidate, insertAttempts, insertCandidates, ledgerSummary, listForCompany, listQueue, queueDecideBody, queueListQuery,
  QueueDecideError, ROUTE_ONLY_SOURCE_TYPES, redecideBody, redecideQueue } from "./research-ledger.service.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}

/**
 * ROUND 152.3: the two insert routes also accept the research engine's own login (role ResearchEngine, switch on). For the engine
 * every row must say found_by "engine"; the table's policy holds the same. No other route in this file accepts it.
 */
async function ownerOrEngine(req: FastifyRequest, reply: FastifyReply): Promise<{ uid: string; engine: boolean } | null> {
  if (String(req.user?.role ?? "") !== ENGINE_ROLE) { const uid = await ownerOnly(req, reply); return uid ? { uid, engine: false } : null; }
  if (!requireAuth(req, reply)) return null;
  const uid = req.user!.uuid;
  if (!(await engineAllowed(uid))) { void reply.code(403).send({ error: "engine_switched_off" }); return null; }
  return { uid, engine: true };
}

const RL_READ = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_WRITE = { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } } as const;
const RL_BULK = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } }, bodyLimit: 4 * 1024 * 1024 } as const;
const companyParams = z.object({ id: z.string().uuid() });

export async function registerPerfumeResearchLedgerRoutes(app: FastifyInstance): Promise<void> {
  // Found facts, up to 500 per call. The same fact from the same page is stored once (counted back as a duplicate).
  app.post("/api/v1/perfume/research/candidates", RL_BULK, async (req, reply) => {
    const who = await ownerOrEngine(req, reply); if (!who) return;
    const b = candidatesBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", issues: b.error.issues.slice(0, 20) });
    if (b.data.candidates.some((r) => ROUTE_ONLY_SOURCE_TYPES.has(r.source_type)))
      return reply.code(400).send({ error: "route_only_source", message: "A Google business listing is stored only by POST /api/v1/perfume/research/engine/google-place, which judges it first." });
    if (who.engine && b.data.candidates.some((r) => r.found_by !== ENGINE_ACTOR || r.decision === "applied"))
      return reply.code(400).send({ error: "engine_rows_only", message: 'The engine sends its own rows (found_by "engine"), queued or rejected; a value is applied only through fill-blank.' });
    return withCurrentUser(who.uid, (c) => insertCandidates(c, b.data.candidates, who.engine ? ENGINE_ACTOR : who.uid));
  });
  // Search and page-read attempts, up to 500 per call.
  app.post("/api/v1/perfume/research/attempts", RL_BULK, async (req, reply) => {
    const who = await ownerOrEngine(req, reply); if (!who) return;
    const b = attemptsBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", issues: b.error.issues.slice(0, 20) });
    return withCurrentUser(who.uid, (c) => insertAttempts(c, b.data.attempts));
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
  // ROUND 143.3: every company the owner works with, by research status — found / not public / not finished — with the methods
  // tried and still owed, the counts of found values, and what is still blank.
  app.get("/api/v1/perfume/research/status", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = statusQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error", message: q.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => listResearchStatus(c, q.data));
  });
  // ROUND 136.1 (PR-D): the review queue — "Needs your eye" (queued) and "Rejected", highest score first.
  app.get("/api/v1/perfume/research/candidates", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = queueListQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error", message: q.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => listQueue(c, q.data));
  });
  // ROUND 167.1: "Needs your eye" as one card per company — one address line, same-as-on-file values never shown.
  app.get("/api/v1/perfume/research/candidates/cards", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = cardsQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error", message: q.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => listQueueCards(c, q.data));
  });
  // ROUND 179.1: drain the queue by the round's rules (blank field + own source + evidence on the company's own domain -> applied;
  // gone / same as on file / duplicate -> rejected with the reason; the rest stays queued, counted by reason). dry_run is the default.
  // Owner only. The engine measures the same thing read-only through GET /research/engine/drain-preview (its session is confined
  // to /research/engine/*, engine-session-scope.ts).
  app.post("/api/v1/perfume/research/drain", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = drainBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => drainQueue(c, uid, b.data));
  });
  // ROUND 180.3: numbers on file under two country codes -> one queued question each. dry_run is the default; no profile is written.
  app.post("/api/v1/perfume/research/double-country-codes", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = doubleCodeBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => queueDoubleCountryCodes(c, uid, "cc3", b.data));
  });
  // ROUND 140.3: look at every queued value again against what is on file now. Decision and reason only — no profile field
  // is written. dry_run (the default) returns the counts and changes nothing.
  app.post("/api/v1/perfume/research/redecide", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = redecideBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => redecideQueue(c, uid, b.data));
  });
  // The owner's decision on one candidate: apply (fill-blank; 409 with the value on file when the field is not blank), reject, or re-open.
  app.post("/api/v1/perfume/research/candidates/:id/decide", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = companyParams.safeParse(req.params ?? {}); if (!p.success) return reply.code(400).send({ error: "invalid_id" });
    const b = queueDecideBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => decideQueueCandidate(c, uid, p.data.id, b.data)); }
    catch (e) {
      if (e instanceof QueueDecideError) {
        const status = e.code === "not_found" ? 404 : e.code === "site_not_proven" || e.code === "our_own_value" || e.code === "field_not_blank" || e.code === "bad_state" ? 409 : 400;
        return reply.code(status).send({ error: e.code, message: e.message, ...(e.code === "field_not_blank" ? { on_file: e.on_file } : {}) });
      }
      throw e;
    }
  });
}
