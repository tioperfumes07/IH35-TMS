/**
 * ROUND 147.2 — HTTP-level tests of the research engine's routes: the guard (session, Owner role, desk grant), the request check, the
 * arguments handed to the service, and the status code of each refusal. The services are replaced by spies; their own tests are in
 * research-status.test.ts, contacts-export.test.ts, website-status.test.ts and research-queue.test.ts. No database, no network.
 */
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  desk: true, calls: [] as string[],
  listResearchStatus: vi.fn(), exportCompanies: vi.fn(), exportArchivedCompanies: vi.fn(), contactsCompleteness: vi.fn(), setWebsiteStatus: vi.fn(), decideQueueCandidate: vi.fn(),
}));
const client = { query: async (sql: string) => { m.calls.push(sql); return { rows: [{ ok: m.desk }], rowCount: 1 }; } };

vi.mock("../auth/db.js", () => ({ withCurrentUser: async (_uid: string, fn: (c: typeof client) => Promise<unknown>) => fn(client) }));
// The session check, as session-middleware.ts has it (that module opens the session store on import, so it is stood in for here).
vi.mock("../auth/session-middleware.js", () => ({
  requireAuth: (req: { user?: unknown; session?: unknown }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
    if (!req.user || !req.session) { reply.code(401).send({ error: "unauthorized" }); return false; }
    return true;
  },
}));
vi.mock("./research-status.service.js", async (orig) => ({ ...(await orig<typeof import("./research-status.service.js")>()), listResearchStatus: m.listResearchStatus }));
vi.mock("./contacts-export.service.js", async (orig) => ({ ...(await orig<typeof import("./contacts-export.service.js")>()), exportCompanies: m.exportCompanies,
  exportArchivedCompanies: m.exportArchivedCompanies, contactsCompleteness: m.contactsCompleteness }));
vi.mock("./website-status.service.js", async (orig) => ({ ...(await orig<typeof import("./website-status.service.js")>()), setWebsiteStatus: m.setWebsiteStatus }));
vi.mock("./research-ledger.service.js", async (orig) => ({ ...(await orig<typeof import("./research-ledger.service.js")>()), decideQueueCandidate: m.decideQueueCandidate }));

import { registerPerfumeContactsRoutes } from "./contacts.routes.js";
import { registerPerfumeProfileRoutes } from "./profiles.routes.js";
import { registerPerfumeResearchLedgerRoutes } from "./research-ledger.routes.js";
import { QueueDecideError } from "./research-ledger.service.js";
import { WebsiteStatusError } from "./website-status.service.js";

const OWNER = "91f6d7d8-0f3a-4c2d-8e1b-2c3d4e5f6071";
const ID = "91f6d7d8-0f3a-4c2d-8e1b-2c3d4e5f6072";
type User = { uuid: string; role: string } | null;

async function build(user: User): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorateRequest("user", null);
  app.decorateRequest("session", null);
  app.addHook("preHandler", async (req) => {
    const r = req as unknown as { user: User; session: unknown };
    r.user = user; r.session = user ? { id: "s" } : null;
  });
  await registerPerfumeResearchLedgerRoutes(app);
  await registerPerfumeContactsRoutes(app);
  await registerPerfumeProfileRoutes(app);
  return app;
}

const ROUTES = [
  { method: "GET" as const, url: "/api/v1/perfume/research/status" },
  { method: "GET" as const, url: "/api/v1/perfume/contacts/companies/export" },
  { method: "GET" as const, url: "/api/v1/perfume/contacts/companies/export?records=1" },
  { method: "GET" as const, url: "/api/v1/perfume/contacts/companies/export?archived=1" },
  { method: "GET" as const, url: "/api/v1/perfume/contacts/completeness" },
  { method: "POST" as const, url: `/api/v1/perfume/companies/${ID}/website-status`, payload: { status: "dead" } },
  { method: "POST" as const, url: `/api/v1/perfume/research/candidates/${ID}/decide`, payload: { decision: "rejected", reason: "not the company", ledger_only: true } },
];
const spies = () => [m.listResearchStatus, m.exportCompanies, m.exportArchivedCompanies, m.contactsCompleteness, m.setWebsiteStatus, m.decideQueueCandidate];

describe("ROUND 147.2 — research engine routes over HTTP", () => {
  let app: FastifyInstance;
  beforeEach(() => { m.desk = true; m.calls.length = 0; for (const s of spies()) { s.mockReset(); s.mockResolvedValue({ ok: true }); } });
  afterEach(async () => { await app?.close(); });

  it("every route answers 401 with no session, and no service runs", async () => {
    app = await build(null);
    for (const r of ROUTES) expect((await app.inject(r)).statusCode, r.url).toBe(401);
    for (const s of spies()) expect(s).not.toHaveBeenCalled();
    expect(m.calls).toEqual([]);
  });

  it("every route answers 403 owner_only to a signed-in user who is not the Owner", async () => {
    app = await build({ uuid: OWNER, role: "Dispatcher" });
    for (const r of ROUTES) {
      const res = await app.inject(r);
      expect([res.statusCode, res.json().error], r.url).toEqual([403, "owner_only"]);
    }
    for (const s of spies()) expect(s).not.toHaveBeenCalled();
  });

  it("every route answers 403 to an Owner without the perfume desk grant", async () => {
    m.desk = false;
    app = await build({ uuid: OWNER, role: "Owner" });
    for (const r of ROUTES) {
      const res = await app.inject(r);
      expect([res.statusCode, res.json().error], r.url).toEqual([403, "perfume_desk_not_granted"]);
    }
    for (const s of spies()) expect(s).not.toHaveBeenCalled();
    expect(m.calls.every((q) => q.includes("perfume.is_owner()"))).toBe(true);
  });

  it("GET research/status: passes the checked query, and refuses an unknown status or an unknown key with 400", async () => {
    app = await build({ uuid: OWNER, role: "Owner" });
    m.listResearchStatus.mockResolvedValue({ rows: [], next_cursor: null });
    const ok = await app.inject({ method: "GET", url: "/api/v1/perfume/research/status?status=not_finished&limit=50" });
    expect(ok.statusCode).toBe(200);
    expect(m.listResearchStatus.mock.calls[0]![1]).toEqual({ status: "not_finished", limit: 50 });
    await app.inject({ method: "GET", url: "/api/v1/perfume/research/status" });
    expect(m.listResearchStatus.mock.calls[1]![1]).toEqual({ limit: 200 });
    for (const bad of ["status=done", "limit=0", "limit=2001", "page=2"]) {
      const res = await app.inject({ method: "GET", url: `/api/v1/perfume/research/status?${bad}` });
      expect([res.statusCode, res.json().error], bad).toEqual([400, "validation_error"]);
    }
    expect(m.listResearchStatus).toHaveBeenCalledTimes(2);
  });

  it("GET contacts/companies/export: plain and records=1 read live companies, archived=1 reads the set-aside ones", async () => {
    app = await build({ uuid: OWNER, role: "Owner" });
    expect((await app.inject({ method: "GET", url: "/api/v1/perfume/contacts/companies/export" })).statusCode).toBe(200);
    expect(m.exportCompanies.mock.calls[0]![1]).toEqual({ limit: 2000 });
    expect((await app.inject({ method: "GET", url: `/api/v1/perfume/contacts/companies/export?records=1&limit=500&cursor=${ID}` })).statusCode).toBe(200);
    expect(m.exportCompanies.mock.calls[1]![1]).toEqual({ records: "1", limit: 500, cursor: ID });
    expect(m.exportArchivedCompanies).not.toHaveBeenCalled();
    expect((await app.inject({ method: "GET", url: "/api/v1/perfume/contacts/companies/export?archived=1" })).statusCode).toBe(200);
    expect(m.exportArchivedCompanies.mock.calls[0]![1]).toEqual({ archived: "1", limit: 2000 });
    expect(m.exportCompanies).toHaveBeenCalledTimes(2);
  });

  it("GET contacts/companies/export: a wrong flag, cursor, limit or date is 400 and nothing is read", async () => {
    app = await build({ uuid: OWNER, role: "Owner" });
    for (const bad of ["records=yes", "archived=true", "cursor=abc", "limit=2001", "since=yesterday"]) {
      const res = await app.inject({ method: "GET", url: `/api/v1/perfume/contacts/companies/export?${bad}` });
      expect([res.statusCode, res.json().error], bad).toEqual([400, "validation_error"]);
    }
    expect(m.exportCompanies).not.toHaveBeenCalled();
    expect(m.exportArchivedCompanies).not.toHaveBeenCalled();
  });

  it("GET contacts/completeness: all companies, or one source kind; an empty source kind is 400", async () => {
    app = await build({ uuid: OWNER, role: "Owner" });
    m.contactsCompleteness.mockResolvedValue({ source_kind: null, total_live: 3, complete: 1 });
    const all = await app.inject({ method: "GET", url: "/api/v1/perfume/contacts/completeness" });
    expect([all.statusCode, all.json().total_live]).toEqual([200, 3]);
    expect(m.contactsCompleteness.mock.calls[0]![1]).toEqual({});
    await app.inject({ method: "GET", url: "/api/v1/perfume/contacts/completeness?source_kind=owner_phone" });
    expect(m.contactsCompleteness.mock.calls[1]![1]).toEqual({ source_kind: "owner_phone" });
    expect((await app.inject({ method: "GET", url: "/api/v1/perfume/contacts/completeness?source_kind=" })).statusCode).toBe(400);
    expect(m.contactsCompleteness).toHaveBeenCalledTimes(2);
  });

  it("POST companies/:id/website-status: stores a checked status; bad id, bad status and extra keys are 400", async () => {
    app = await build({ uuid: OWNER, role: "Owner" });
    const url = `/api/v1/perfume/companies/${ID}/website-status`;
    const ok = await app.inject({ method: "POST", url, payload: { status: "parked", checked_at: "2026-12-14T10:00:00Z", detail: "for sale page" } });
    expect(ok.statusCode).toBe(200);
    expect(m.setWebsiteStatus.mock.calls[0]!.slice(1)).toEqual([OWNER, ID, { status: "parked", checked_at: "2026-12-14T10:00:00Z", detail: "for sale page" }]);
    expect((await app.inject({ method: "POST", url: "/api/v1/perfume/companies/not-an-id/website-status", payload: { status: "dead" } })).json().error).toBe("invalid_id");
    for (const payload of [{ status: "gone" }, {}, { status: "dead", website: "" }, { status: "dead", checked_at: "today" }]) {
      const res = await app.inject({ method: "POST", url, payload });
      expect([res.statusCode, res.json().error], JSON.stringify(payload)).toEqual([400, "validation_error"]);
    }
    expect(m.setWebsiteStatus).toHaveBeenCalledTimes(1);
  });

  it("POST companies/:id/website-status: unknown company is 404, a company with no website is 409", async () => {
    app = await build({ uuid: OWNER, role: "Owner" });
    const url = `/api/v1/perfume/companies/${ID}/website-status`;
    m.setWebsiteStatus.mockRejectedValueOnce(new WebsiteStatusError("not_found", "Company not found."));
    expect((await app.inject({ method: "POST", url, payload: { status: "dead" } })).statusCode).toBe(404);
    m.setWebsiteStatus.mockRejectedValueOnce(new WebsiteStatusError("no_website", "No website on file."));
    const res = await app.inject({ method: "POST", url, payload: { status: "dead" } });
    expect([res.statusCode, res.json().error]).toEqual([409, "no_website"]);
  });

  it("POST research/candidates/:id/decide with ledger_only: passes the flag; needs a reason; never with overwrite", async () => {
    app = await build({ uuid: OWNER, role: "Owner" });
    const url = `/api/v1/perfume/research/candidates/${ID}/decide`;
    m.decideQueueCandidate.mockResolvedValue({ id: ID, decision: "applied", wrote: false });
    const ok = await app.inject({ method: "POST", url, payload: { decision: "applied", reason: "already on file", ledger_only: true } });
    expect([ok.statusCode, ok.json().wrote]).toEqual([200, false]);
    expect(m.decideQueueCandidate.mock.calls[0]!.slice(1)).toEqual([OWNER, ID, { decision: "applied", reason: "already on file", ledger_only: true }]);
    for (const payload of [{ decision: "applied", ledger_only: true }, { decision: "queued", reason: "  ", ledger_only: true },
      { decision: "applied", reason: "x", ledger_only: true, overwrite: true }, { decision: "superseded", reason: "x" }, { decision: "rejected", note: "x" }]) {
      const res = await app.inject({ method: "POST", url, payload });
      expect([res.statusCode, res.json().error], JSON.stringify(payload)).toEqual([400, "validation_error"]);
    }
    expect((await app.inject({ method: "POST", url: "/api/v1/perfume/research/candidates/7/decide", payload: { decision: "rejected" } })).json().error).toBe("invalid_id");
    expect(m.decideQueueCandidate).toHaveBeenCalledTimes(1);
  });

  it("POST research/candidates/:id/decide: each refusal of the service has its own status code", async () => {
    app = await build({ uuid: OWNER, role: "Owner" });
    const url = `/api/v1/perfume/research/candidates/${ID}/decide`;
    const send = () => app.inject({ method: "POST", url, payload: { decision: "applied", reason: "confirm", ledger_only: true } });
    for (const [code, status] of [["not_found", 404], ["bad_state", 409], ["not_applicable", 400], ["value_not_accepted", 400]] as const) {
      m.decideQueueCandidate.mockRejectedValueOnce(new QueueDecideError(code, "refused"));
      const res = await send();
      expect([res.statusCode, res.json().error], code).toEqual([status, code]);
    }
    m.decideQueueCandidate.mockRejectedValueOnce(new QueueDecideError("field_not_blank", "A value is on file.", "+1 555 0100"));
    const res = await send();
    expect([res.statusCode, res.json().on_file]).toEqual([409, "+1 555 0100"]);
  });
});
