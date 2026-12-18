/**
 * The research engine's own routes — /api/v1/perfume/research/engine/* (ROUND 152.3). The engine logs in like a user (the
 * office password login) and its session carries role ResearchEngine. engineOnly() needs that session, that role, and the
 * switch on; the tables' policies ask the same again (migration 202617840900). The owner's routes here are the off switch and
 * the storing of the engine's password hash. No route in this file uses a bypass or a service secret.
 */
import { businessTypeSummary } from "./company-business-type.service.js";
import { queueDoubleCountryCodes } from "./double-country-code.service.js";
import { phoneSweepQuery, sweepPhoneRegions } from "./phone-sweep.service.js";
import { reversalBody, reverseSweepWrites } from "./phone-sweep-reversal.service.js";
import { auditCsv, runEmailCompanyAudit } from "./email-company-audit.service.js";
import { drainQueue } from "./drain-queue.service.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "./desk.routes.js";
import { engineEmailNamed, engineCompanyBody, enginePromoteEmailName, engineNameSummary, ENGINE_ERROR_STATUS, ENGINE_ROLE, EngineError, engineAddPerson, engineCandidateBody, engineCredentialBody, engineFillBlank, engineExport, engineExportQuery, engineQueued, engineQueuedQuery,
  engineSwitchBody, engineSwitchState, setEngineCredential, setEngineSwitch } from "./research-engine.service.js";
import { engineGooglePlace, engineGooglePlaceBody, GooglePlaceError } from "./research-engine-google-place.service.js";
import { GoogleProspectsNotConfigured } from "./google-prospects.js";
import { listRelations, proposalBody, proposeRelation, RelationError, RELATION_ERROR_STATUS } from "./company-relations.service.js";

/** True when this user is the engine AND its switch is on, asked of the database as that user. */
export async function engineAllowed(uid: string): Promise<boolean> {
  return withCurrentUser(uid, async (c) => (await c.query<{ ok: boolean }>("SELECT perfume.is_research_engine() AS ok")).rows[0]?.ok === true);
}
export async function engineOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== ENGINE_ROLE) { void reply.code(403).send({ error: "engine_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await engineAllowed(uid))) { void reply.code(403).send({ error: "engine_switched_off" }); return null; }
  return uid;
}
async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}
function refuse(reply: FastifyReply, e: unknown) {
  if (e instanceof EngineError) return reply.code(ENGINE_ERROR_STATUS[e.code]).send({ error: e.code, message: e.message });
  // The database said no (policy, trigger): a plain refusal, never a 500 that hides which rule held.
  const code = (e as { code?: string } | null)?.code;
  if (code === "42501" || code === "23505") return reply.code(409).send({ error: "refused_by_database", message: String((e as Error).message).slice(0, 300) });
  throw e;
}

const RL_READ = { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } } as const;
// The night's ceiling: one write per second on average. A runaway run answers 429.
const RL_ENGINE_WRITE = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_OWNER = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } } as const;

export async function registerPerfumeResearchEngineRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/v1/perfume/research/engine/fill-blank", RL_ENGINE_WRITE, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const b = engineCandidateBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => engineFillBlank(c, uid, b.data.candidate_id)); } catch (e) { return refuse(reply, e); }
  });
  app.post("/api/v1/perfume/research/engine/add-person", RL_ENGINE_WRITE, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const b = engineCandidateBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => engineAddPerson(c, uid, b.data.candidate_id)); } catch (e) { return refuse(reply, e); }
  });
  // ROUND 175.3: company_name candidates by decision / source and companies carrying a legal name (read only).
  // ROUND 175.2: a company named after an email takes its verified legal name (sweep), and the count before / after.
  app.post("/api/v1/perfume/research/engine/promote-email-name", RL_ENGINE_WRITE, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const b = engineCompanyBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => enginePromoteEmailName(c, uid, b.data.company_id)); } catch (e) { return refuse(reply, e); }
  });
  app.get("/api/v1/perfume/research/engine/email-named", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => engineEmailNamed(c));
  });
  app.get("/api/v1/perfume/research/engine/name-summary", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => engineNameSummary(c));
  });
  // ROUND 179.1: the queue drain measured read-only (always a dry run: nothing is decided or written). The owner drains.
  app.get("/api/v1/perfume/research/engine/drain-preview", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => drainQueue(c, uid, { dry_run: true }));
  });
  // ROUND 180.3: the double-country-code pass measured read-only (always a dry run). The owner's route stores the questions.
  app.get("/api/v1/perfume/research/engine/double-country-codes", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => queueDoubleCountryCodes(c, uid, "engine", { dry_run: true }));
  });
  // ROUND 180.7D: the reversal measured read-only — always a dry run, whatever the body says; the history is not readable by the engine.
  app.post("/api/v1/perfume/research/engine/phone-regions/reverse-preview", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const b = reversalBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => reverseSweepWrites(c, uid, { ...b.data, dry_run: true }));
  });
  // ROUND 182.1: how many live companies carry each business type, and from which old labels. Counts only, read only.
  app.get("/api/v1/perfume/research/engine/business-types", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => businessTypeSummary(c));
  });
  // ROUND 180.2: the phone sweep measured read-only (always a dry run). Only the owner's route can write.
  app.get("/api/v1/perfume/research/engine/phone-regions", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const q = phoneSweepQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error", message: q.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => sweepPhoneRegions(c, uid, { dry_run: true, full: q.data.full }));
  });
  // ROUND 180.7A: the e-mail to company assignment audit, read only. ?full=1 lists proven rows too; ?format=csv returns the list as a file.
  app.get("/api/v1/perfume/research/engine/email-company-audit", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const q = (req.query ?? {}) as Record<string, unknown>;
    const full = q.full === "1" || q.full === "true";
    const out = await withCurrentUser(uid, (c) => runEmailCompanyAudit(c, { full }));
    if (q.format === "csv") return reply.header("content-type", "text/csv; charset=utf-8").send(auditCsv(out.rows));
    return out;
  });
  app.get("/api/v1/perfume/research/engine/queued", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const q = engineQueuedQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error", message: q.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => engineQueued(c, q.data.company_id));
  });
  // ROUND 162.3: one Google business listing for one company, judged by the accept rule and stored in the ledger here.
  // Paid per call (Text Search Enterprise): the same 60-a-minute ceiling as the writes, and 1,000 a day (GOOGLE_PLACE_DAILY_CAP).
  app.post("/api/v1/perfume/research/engine/google-place", RL_ENGINE_WRITE, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const b = engineGooglePlaceBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    try {
      return await engineGooglePlace((fn) => withCurrentUser(uid, fn), uid, b.data);
    } catch (e) {
      if (e instanceof GooglePlaceError) return reply.code(e.code === "not_found" ? 404 : e.code === "cap_reached" ? 429 : 400).send({ error: e.code, message: e.message });
      if (e instanceof GoogleProspectsNotConfigured) return reply.code(503).send({ error: "google_places_key_missing", message: "GOOGLE_PLACES_API_KEY is not set on the API." });
      if (/^google_places_http_/.test(String((e as Error).message))) return reply.code(502).send({ error: "google_places_error", message: String((e as Error).message).slice(0, 400) });
      return refuse(reply, e);
    }
  });
  // ROUND 168.3: the engine PROPOSES that two companies are related (sister / same owner…); only the owner links. Never a merge.
  app.post("/api/v1/perfume/research/engine/relation-proposal", RL_ENGINE_WRITE, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const b = proposalBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => proposeRelation(c, b.data)); }
    catch (e) { if (e instanceof RelationError) return reply.code(RELATION_ERROR_STATUS[e.code]).send({ error: e.code, message: e.message }); return refuse(reply, e); }
  });
  // ROUND 172.3d: a company's live relations, read only (the engine's read policy) — so a proposal is never sent twice and the
  // backfilled pairs can be shown without the owner's session.
  app.get("/api/v1/perfume/research/engine/relations/:id", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const id = String((req.params as { id?: string }).id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return reply.code(400).send({ error: "validation_error", message: "A company id is required." });
    return { rows: await withCurrentUser(uid, (c) => listRelations(c, id)) };
  });
  // What is on file now (read only, paged): the engine decides against this, not against an old file.
  app.get("/api/v1/perfume/research/engine/export", RL_READ, async (req, reply) => {
    const uid = await engineOnly(req, reply); if (!uid) return;
    const q = engineExportQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error", message: q.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => engineExport(c, q.data));
  });
  // Who am I: lets the engine check its login and its switch before a run. Open to the engine even when switched off.
  app.get("/api/v1/perfume/research/engine/whoami", RL_READ, async (req, reply) => {
    if (!requireAuth(req, reply)) return reply;
    if (String(req.user?.role ?? "") !== ENGINE_ROLE) return reply.code(403).send({ error: "engine_only" });
    return { role: ENGINE_ROLE, enabled: await engineAllowed(req.user!.uuid) };
  });

  // ---- the owner's side: the switch, and the engine's password hash
  app.get("/api/v1/perfume/research/engine/switch", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return (await withCurrentUser(uid, (c) => engineSwitchState(c))) ?? reply.code(404).send({ error: "not_found" });
  });
  app.post("/api/v1/perfume/research/engine/switch", RL_OWNER, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = engineSwitchBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => setEngineSwitch(c, uid, b.data.enabled)); } catch (e) { return refuse(reply, e); }
  });
  app.post("/api/v1/perfume/research/engine/credential", RL_OWNER, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = engineCredentialBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: "password_hash must be an argon2id hash." });
    try { return await withCurrentUser(uid, (c) => setEngineCredential(c, b.data.password_hash)); } catch (e) { return refuse(reply, e); }
  });
}
