/**
 * owner-data-repair.routes.ts — LEAD 443.260.5 (b) / OWNER RULING 443.261 (CC-2): production data repairs run from the
 * app under the OWNER's session — never a seat holding a raw writer credential (Lead 443.237 (b), 1:50 PM "the owner has
 * no writer credential to run scripts. Make it an engine API route").
 *
 * Each repair has TWO routes (LEAD 2026-11-30, owner "i follow your recommendations"; OWNER RULING 443.288-A "a dry run needs no AUTH"):
 *   POST <path>/preview — Owner only · NO AUTH · the repair runs with dryRun hard-coded true (never read from the request) inside
 *        a preview database scope, per repair: "read_only" (the dry run only reads — every transaction opens BEGIN READ ONLY, so
 *        PostgreSQL refuses any write) or "rollback" (card-credit, header-boundaries, align: the dry run SIMULATES the real postings
 *        to prove TB 0, so every transaction runs and is then ROLLED BACK, never committed, after-commit queue discarded). Either way a
 *        preview cannot change the books even if a repair service mishandled its dry-run flag. Returns exactly what the run would do.
 *   POST <path>          — Owner only · ALWAYS requires its AUTH-<NNN> on main OPEN and unexpired · no dry_run field (a request
 *        carrying dry_run is refused 400 → "use /preview"), so no user-controlled value decides whether the AUTH check runs
 *        (CodeQL js/user-controlled-bypass, CI-F03b). Idempotent (a rerun does nothing) · audited · full result JSON returned.
 * The work is THE same service the ops script calls, so the fork rehearsal is the route's rehearsal.
 *   POST /api/v1/fuel/statement-discounts/card-credit-repair            AUTH-453 (B: batches of 25, $0.00 / TB 0 per tx;
 *        max_batches per call, default 4 — the API sits behind Cloudflare's 100 s origin timeout, so the owner repeats the
 *        call until live_statement_discount_jes_left = 0; every batch commits on its own, so even a cut-off call is safe)
 *   POST /api/v1/driver-finance/settlements/header-boundaries-repair    AUTH-454 (the 5 stale headers, metadata only)
 *   POST /api/v1/accounting/expense-families/align-repair               AUTH-457 (OWNER RULING 443.288-A: statement card
 *        differences left on a load their receipt no longer belongs to follow the receipt through THE family engine)
 *   POST /api/v1/driver-finance/settlements/stuck-close-repair          AUTH-476 (CC-1 E1 2026-11-12: re-trigger
 *        postFinalLoadSettlementsGl for loads 13711/13727/13729 whose trip_closed_at fired but GL post failed silently)
 *   POST /api/v1/accounting/expenses/stranded-je-repair                 AUTH-477 (CC-1 E2 2026-11-12: reverse JEs for 5 voided
 *        expense docs whose 'fuel_event' postings were left live before ACCT-F4431310; verify-void-is-whole 10→1)
 *   POST /api/v1/driver-finance/settlements/header-backlink-restamp     AUTH-478 (CC-1 SETL-HEADER-05-RESTAMP 2026-11-12: backfill
 *        accounting_bill_id on closed settlements posted before SETL-HEADER-05 landed; linkage-signal only, no GL/amounts)
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { appendCrudAudit } from "../audit/crud-audit.js";
import { inPreviewDatabaseScope, withLuciaBypass, type PreviewDatabaseMode } from "../auth/db.js";
import { requireAuth } from "../auth/session-middleware.js";
import { assertCompanyMembership } from "../_helpers/company-membership-guard.js";
import { assertOwnerAuthorizationOpen, OwnerAuthorizationError } from "../lib/owner-authorization-runtime.js";
import { CardCreditRepairRefused, runStatementCardCreditRepair, type RunInTx } from "../fuel/statement-card-credit-repair.service.js";
import { repairStaleSettlementHeadersInClientTx, SettlementHeaderRepairRefused } from "../driver-finance/settlement-header-repair.service.js";
import { alignExpenseFamiliesInClientTx, ExpenseFamilyAlignRefused } from "./expense-family-align-repair.service.js";
import { repairStuckSettlementClose, StuckCloseRepairRefused } from "./settlement-stuck-close-repair.service.js";
import { repairStrandedExpenseJes, StrandedJeRepairRefused } from "./expense-stranded-je-repair.service.js";
import { restampSettlementHeaderBacklinks, BacklinkRestampRefused } from "../driver-finance/settlement-header-backlink-restamp.service.js";

/** No dry_run: .strict() refuses it, so an old "dry run" call can never become a real run on the run route. */
const body = z.object({ operating_company_id: z.string().uuid() }).strict();
const cardCreditBody = z.object({ operating_company_id: z.string().uuid(), max_batches: z.number().int().min(1).max(10).default(4) }).strict();

function ownerOnly(req: FastifyRequest, reply: FastifyReply) {
  if (!requireAuth(req, reply)) return null;
  const user = req.user;
  if (!user || String(user.role ?? "") !== "Owner") {
    reply.code(403).send({ error: "owner_only", detail: "a production data repair runs only under the owner's session" });
    return null;
  }
  return user;
}

function refused(reply: FastifyReply, e: unknown) {
  if (e instanceof OwnerAuthorizationError) return reply.code(409).send({ error: "owner_authorization_not_open", auth_id: e.authId, detail: e.reason });
  if (e instanceof CardCreditRepairRefused || e instanceof SettlementHeaderRepairRefused || e instanceof ExpenseFamilyAlignRefused || e instanceof StuckCloseRepairRefused || e instanceof StrandedJeRepairRefused || e instanceof BacklinkRestampRefused) {
    return reply.code(409).send({ error: "repair_refused_rolled_back", detail: e.message });
  }
  throw e;
}

/** A transaction scoped to the company (the repairs that take a client). */
function companyTx<T>(companyId: string, actor: string, fn: (client: never) => Promise<T>) {
  return withLuciaBypass(async (client) => {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SELECT set_config('app.operating_company_id', $1::text, true)", [companyId]);
    return fn(client as never);
  }, { actorUserId: actor });
}

type Body = { operating_company_id: string; max_batches?: number };
type Repair = {
  path: string; auth: string; ref: string; action: string; schema: z.ZodType<Body>;
  /** THE repair service; dryRun is passed by the route — true on /preview (hard-coded), false on the run route. */
  work: (b: Body, actor: string, dryRun: boolean) => Promise<Record<string, unknown>>;
  /** How the /preview runs: read_only (the dry run only reads) or rollback (the dry run simulates its postings, then everything is rolled back). */
  preview: PreviewDatabaseMode;
  /** What the audit row of a real run records — null when the repair writes its own audit row inside its transaction (or none). */
  auditOf: ((result: Record<string, unknown>, b: Body) => Record<string, unknown>) | null;
};

const REPAIRS: Repair[] = [
  { path: "/api/v1/fuel/statement-discounts/card-credit-repair", auth: "AUTH-453", ref: "443.260.5", action: "accounting.statement_card_credit_repair.run", schema: cardCreditBody,
    work: (b, actor, dryRun) => {
      const runInTx: RunInTx = (fn) => companyTx(b.operating_company_id, actor, fn as never);
      return runStatementCardCreditRepair(runInTx, { companyId: b.operating_company_id, actorUserId: actor, dryRun, maxBatches: b.max_batches ?? 4 }) as never;
    },
    preview: "rollback", auditOf: (r) => ({ batches: (r.batches as unknown[]).length, documents: r.documents_this_run, cents: r.cents_this_run, left: r.live_statement_discount_jes_left, tb: r.tb }) },
  { path: "/api/v1/driver-finance/settlements/header-boundaries-repair", auth: "AUTH-454", ref: "443.260.5", action: "driver_finance.settlement_header_repair.run", schema: body,
    work: (b, actor, dryRun) => companyTx(b.operating_company_id, actor, (c) => repairStaleSettlementHeadersInClientTx(c, { companyId: b.operating_company_id, actorUserId: actor, dryRun, expect: 5 })) as never,
    preview: "rollback", auditOf: null },
  { path: "/api/v1/accounting/expense-families/align-repair", auth: "AUTH-457", ref: "443.288-A", action: "accounting.expense_family_align_repair.run", schema: body,
    // The audit row is written INSIDE the repair's transaction (all-or-nothing with the move), as before.
    work: (b, actor, dryRun) => companyTx(b.operating_company_id, actor, async (c) => {
      const result = await alignExpenseFamiliesInClientTx(c, { companyId: b.operating_company_id, actorUserId: actor, dryRun });
      if (!dryRun) {
        await appendCrudAudit(c, actor, "accounting.expense_family_align_repair.run", {
          owner_auth_id: "AUTH-457", operating_company_id: b.operating_company_id, children_moved: result.children_moved,
          cents: result.cents_moved, left: result.misplaced_left, tb: result.tb_after,
        }, "info", "443.288-A");
      }
      return result;
    }) as never,
    preview: "rollback", auditOf: null },
  { path: "/api/v1/driver-finance/settlements/stuck-close-repair", auth: "AUTH-476", ref: "CC-1-E1-2026-11-12", action: "driver_finance.settlement_stuck_close_repair.run", schema: body,
    work: (b, actor, dryRun) => repairStuckSettlementClose({ companyId: b.operating_company_id, actorUserId: actor, dryRun }) as never,
    preview: "read_only", auditOf: (r) => ({ found: r.found, retried: r.retried, posted: r.posted, still_open: r.still_open }) },
  { path: "/api/v1/accounting/expenses/stranded-je-repair", auth: "AUTH-477", ref: "CC-1-E2-2026-11-12", action: "accounting.expense_stranded_je_repair.run", schema: body,
    work: (b, actor, dryRun) => repairStrandedExpenseJes({ companyId: b.operating_company_id, actorUserId: actor, dryRun }) as never,
    preview: "read_only", auditOf: (r) => ({ found_stranded: r.found_stranded, reversed: r.reversed, still_stranded: r.still_stranded }) },
  { path: "/api/v1/driver-finance/settlements/header-backlink-restamp", auth: "AUTH-478", ref: "CC-1-SETL-HEADER-05-RESTAMP-2026-11-12", action: "driver_finance.settlement_header_backlink_restamp.run", schema: body,
    work: (b, actor, dryRun) => restampSettlementHeaderBacklinks({ companyId: b.operating_company_id, actorUserId: actor, dryRun }) as never,
    preview: "read_only", auditOf: (r) => ({ found: r.found, restamped: r.restamped }) },
];

const RL = { config: { rateLimit: { max: 3, timeWindow: "1 minute" } } } as const;
const RL_PREVIEW = { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } } as const;

export async function registerOwnerDataRepairRoutes(app: FastifyInstance) {
  for (const r of REPAIRS) {
    // PREVIEW — no AUTH (OWNER RULING 443.288-A). dryRun is the literal `true`; the database refuses every write in this scope.
    app.post(`${r.path}/preview`, RL_PREVIEW, async (req, reply) => {
      const user = ownerOnly(req, reply);
      if (!user) return reply;
      const parsed = r.schema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: "validation_error", details: parsed.error.flatten() });
      await assertCompanyMembership(user.uuid, parsed.data.operating_company_id);
      try {
        return await inPreviewDatabaseScope(r.preview, () => r.work(parsed.data, user.uuid, true));
      } catch (e) {
        req.log.warn({ err: e, route: req.url }, "owner data repair preview refused or failed");
        return refused(reply, e);
      }
    });
    // RUN — ALWAYS requires the AUTH; nothing in the request can skip it.
    app.post(r.path, RL, async (req, reply) => {
      const user = ownerOnly(req, reply);
      if (!user) return reply;
      const parsed = r.schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        const asksDryRun = req.body && typeof req.body === "object" && "dry_run" in (req.body as object);
        return reply.code(400).send(asksDryRun
          ? { error: "use_preview", detail: `a dry run is POST ${r.path}/preview (no AUTH needed); this route always runs for real and needs ${r.auth}` }
          : { error: "validation_error", details: parsed.error.flatten() });
      }
      const b = parsed.data;
      await assertCompanyMembership(user.uuid, b.operating_company_id);
      try {
        assertOwnerAuthorizationOpen(r.auth);
        const result = await r.work(b, user.uuid, false);
        const audit = r.auditOf;
        if (audit) {
          await withLuciaBypass((client) => appendCrudAudit(client as never, user.uuid, r.action, {
            owner_auth_id: r.auth, operating_company_id: b.operating_company_id, ...audit(result, b),
          }, "info", r.ref), { actorUserId: user.uuid });
        }
        return result;
      } catch (e) {
        // The repair ran in its own transaction (rolled back on throw); log it, then answer 409 by name or rethrow.
        req.log.warn({ err: e, route: req.url }, "owner data repair refused or failed");
        return refused(reply, e);
      }
    });
  }
}
