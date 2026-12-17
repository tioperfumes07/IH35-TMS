/**
 * ROUND 152.3 — the research engine's own login: what its routes and its service let it do. The database's side of the same rules
 * (policies and triggers of migration 202617840900) is proved by scripts/perfume-research/tests/engine_identity_db_proof.sql, which
 * the last test here runs when ENGINE_PROOF_DATABASE names a LOCAL database. No production call anywhere in this file.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ engineOn: true, desk: true, sql: [] as { sql: string; args: unknown[] }[], answer: (_sql: string, _args: unknown[]): unknown[] => [] }));
const client = {
  query: async (sql: string, args: unknown[] = []) => {
    m.sql.push({ sql, args });
    if (sql.includes("perfume.is_research_engine()")) return { rows: [{ ok: m.engineOn }], rowCount: 1 };
    if (sql.includes("perfume.is_owner()")) return { rows: [{ ok: m.desk }], rowCount: 1 };
    const rows = m.answer(sql, args);
    return { rows, rowCount: rows.length };
  },
};
vi.mock("../auth/db.js", () => ({ withCurrentUser: async (_uid: string, fn: (c: typeof client) => Promise<unknown>) => fn(client) }));
vi.mock("../auth/session-middleware.js", () => ({
  requireAuth: (req: { user?: unknown; session?: unknown }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
    if (!req.user || !req.session) { reply.code(401).send({ error: "unauthorized" }); return false; }
    return true;
  },
}));

import { engineSessionMayCall } from "../auth/engine-session-scope.js";
import { registerPerfumeResearchEngineRoutes } from "./research-engine.routes.js";
import { registerPerfumeResearchLedgerRoutes } from "./research-ledger.routes.js";
import { bandOf, blankOnFile, engineAddPerson, engineCredentialBody, engineFillBlank, EngineError } from "./research-engine.service.js";

const ENGINE = "91f6d7d8-0f3a-4c2d-8e1b-2c3d4e5f6071";
const OWNER = "91f6d7d8-0f3a-4c2d-8e1b-2c3d4e5f6072";
const CAND = "91f6d7d8-0f3a-4c2d-8e1b-2c3d4e5f6073";
const CO = "91f6d7d8-0f3a-4c2d-8e1b-2c3d4e5f6074";
type User = { uuid: string; role: string } | null;
const pg = client as never;

async function build(user: User): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorateRequest("user", null); app.decorateRequest("session", null);
  app.addHook("preHandler", async (req) => { (req as unknown as { user: User }).user = user; (req as unknown as { session: unknown }).session = user ? { id: "s" } : null; });
  await registerPerfumeResearchEngineRoutes(app);
  await registerPerfumeResearchLedgerRoutes(app);
  return app;
}
const cand = (over: Record<string, unknown> = {}) => ({ id: CAND, company_id: CO, kind: "phone", value: "+1 305 555 0100", score: 90, decision: "queued", found_by: "engine", source_url: "https://x.example/contact", ...over });
/** A scripted database: the candidate, the value on file, and whatever else a test names. */
function script(c: Record<string, unknown> | null, onFile: unknown, extra: (sql: string) => unknown[] | null = () => null) {
  m.answer = (sql) => {
    const x = extra(sql); if (x) return x;
    if (sql.includes("FROM perfume.research_candidates WHERE id = $1::uuid FOR UPDATE")) return c ? [c] : [];
    if (sql.includes("AS on_file FROM perfume.contact_companies")) return [{ on_file: onFile }];
    if (sql.startsWith("UPDATE perfume.contact_companies")) return [{}];
    if (sql.includes("FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE")) return [{}];
    if (sql.includes("INSERT INTO perfume.contact_people")) return [{ id: "91f6d7d8-0f3a-4c2d-8e1b-2c3d4e5f6075" }];
    return [];
  };
}
const ran = (part: string) => m.sql.filter((q) => q.sql.includes(part));

beforeEach(() => { m.engineOn = true; m.desk = true; m.sql = []; m.answer = () => []; });

describe("score bands and the blank rule", () => {
  it(">= 80 fills, 50-79 waits for the owner, under 50 is rejected", () => {
    expect([100, 80, 79, 50, 49, 0, null].map(bandOf)).toEqual(["apply", "apply", "queue", "queue", "reject", "reject", "reject"]);
  });
  it("blank is NULL, empty or Not verified; anything else is a value", () => {
    expect([null, undefined, "", "  ", "Not verified", " not VERIFIED "].every(blankOnFile)).toBe(true);
    expect(["+1 305 555 0100", "n/a", "0"].some(blankOnFile)).toBe(false);
  });
});

describe("engineFillBlank", () => {
  it("fills a blank field, writes one history row and marks the candidate applied by the engine", async () => {
    script(cand(), null);
    const r = await engineFillBlank(pg, ENGINE, CAND);
    expect(r).toMatchObject({ decision: "applied", wrote: true, field: "phone" });
    const upd = ran("UPDATE perfume.contact_companies SET phone = $2");
    expect(upd).toHaveLength(1);
    expect(upd[0]!.sql).toContain("lower(btrim(phone)) = 'not verified'"); // the blank rule is in the statement itself
    const hist = ran("INSERT INTO perfume.lead_events");
    expect(hist).toHaveLength(1);
    expect(hist[0]!.args).toEqual(expect.arrayContaining(["company", CO, "engine_filled_blank", ENGINE]));
    expect(JSON.parse(String(hist[0]!.args[4]))).toMatchObject({ field: "phone", to: "+1 305 555 0100", candidate_id: CAND, score: 90 });
    expect(ran("UPDATE perfume.research_candidates SET decision")[0]!.args).toEqual([CAND, "applied", expect.stringContaining("filled the blank phone"), "engine"]);
  });
  it("fills a field that says Not verified", async () => {
    script(cand({ kind: "website", value: "https://x.example" }), "Not verified");
    expect(await engineFillBlank(pg, ENGINE, CAND)).toMatchObject({ wrote: true, field: "website" });
  });
  it("never overwrites: a filled field is left alone and the candidate stays queued with the reason", async () => {
    script(cand(), "+1 786 555 0000");
    const r = await engineFillBlank(pg, ENGINE, CAND);
    expect(r).toMatchObject({ decision: "queued", wrote: false });
    expect(ran("UPDATE perfume.contact_companies")).toHaveLength(0);
    expect(ran("INSERT INTO perfume.lead_events")).toHaveLength(0);
    expect(ran("UPDATE perfume.research_candidates SET decision")[0]!.args.slice(1, 4)).toEqual(["queued", expect.stringContaining("fills blank fields only"), "engine"]);
  });
  it("the same value on file is a confirmation: nothing written, no history", async () => {
    script(cand(), "+1 305 555 0100");
    expect(await engineFillBlank(pg, ENGINE, CAND)).toMatchObject({ decision: "applied", wrote: false });
    expect(ran("UPDATE perfume.contact_companies")).toHaveLength(0);
  });
  it("refuses a score under 80, a value someone else found, a decided value, and a kind that is not a field", async () => {
    for (const [over, code] of [[{ score: 79 }, "score_too_low"], [{ score: null }, "score_too_low"], [{ found_by: "cc3" }, "bad_state"], [{ decision: "rejected" }, "bad_state"],
      [{ kind: "linkedin" }, "not_applicable"], [{ kind: "belongs_to_company" }, "not_applicable"]] as const) {
      m.sql = []; script(cand(over), null);
      await expect(engineFillBlank(pg, ENGINE, CAND)).rejects.toMatchObject({ code });
      expect(ran("UPDATE perfume.contact_companies")).toHaveLength(0);
    }
    script(null, null);
    await expect(engineFillBlank(pg, ENGINE, CAND)).rejects.toBeInstanceOf(EngineError);
  });
  it("sends no DELETE and touches no table but companies, the ledger and history", async () => {
    script(cand(), null);
    await engineFillBlank(pg, ENGINE, CAND);
    for (const q of m.sql) {
      expect(q.sql).not.toMatch(/\bDELETE\b/i);
      // ROUND 180.3b/c: it also READS the people's e-mails (whose page is it) and the settings row (our own identity) — reads only.
      const allowed = ["perfume.research_candidates", "perfume.contact_companies", "perfume.lead_events", ...(/^\s*SELECT\b/i.test(q.sql) ? ["perfume.contact_people", "perfume.settings"] : [])];
      expect(q.sql.match(/perfume\.[a-z_]+/g)!.every((t) => allowed.includes(t))).toBe(true);
    }
  });
});

describe("engineAddPerson", () => {
  const person = cand({ kind: "person_name", value: "Luis  Mora" });
  it("adds name (+ the one title of the same page), found_in engine, with a history row", async () => {
    script(person, null, (sql) => sql.includes("kind = 'person_title'") ? [{ value: "Buyer" }] : sql.includes("count(*)::text AS n") ? [{ n: "1" }] : null);
    const r = await engineAddPerson(pg, ENGINE, CAND);
    expect(r).toMatchObject({ decision: "applied", wrote: true });
    const ins = ran("INSERT INTO perfume.contact_people");
    expect(ins[0]!.sql).toContain("(company_id, name, title, found_in, created_by) VALUES ($1::uuid, $2, $3, 'engine', $4::uuid)");
    expect(ins[0]!.args).toEqual([CO, "Luis Mora", "Buyer", ENGINE]);
    expect(ran("INSERT INTO perfume.lead_events")[0]!.args).toEqual(expect.arrayContaining(["person", "engine_added_person", ENGINE]));
  });
  it("takes no title when the page named two people", async () => {
    script(person, null, (sql) => sql.includes("kind = 'person_title'") ? [{ value: "Buyer" }] : sql.includes("count(*)::text AS n") ? [{ n: "2" }] : null);
    await engineAddPerson(pg, ENGINE, CAND);
    expect(ran("INSERT INTO perfume.contact_people")[0]!.args[2]).toBeNull();
  });
  it("never adds a second person with a name the company already has", async () => {
    script(person, null, (sql) => sql.startsWith("SELECT name FROM perfume.contact_people") ? [{ name: "luis mora" }] : null);
    expect(await engineAddPerson(pg, ENGINE, CAND)).toMatchObject({ decision: "applied", wrote: false });
    expect(ran("INSERT INTO perfume.contact_people")).toHaveLength(0);
  });
  it("refuses a candidate that is not a person's name, or a score under 80", async () => {
    script(cand(), null); await expect(engineAddPerson(pg, ENGINE, CAND)).rejects.toMatchObject({ code: "not_applicable" });
    script({ ...person, score: 60 }, null); await expect(engineAddPerson(pg, ENGINE, CAND)).rejects.toMatchObject({ code: "score_too_low" });
  });
});

describe("routes: who may call what", () => {
  const post = (app: FastifyInstance, url: string, payload: unknown) => app.inject({ method: "POST", url, payload: payload as never });
  it("fill-blank and add-person: no session 401, the owner 403, the engine with the switch off 403", async () => {
    for (const url of ["/api/v1/perfume/research/engine/fill-blank", "/api/v1/perfume/research/engine/add-person"]) {
      expect((await post(await build(null), url, { candidate_id: CAND })).statusCode).toBe(401);
      expect((await post(await build({ uuid: OWNER, role: "Owner" }), url, { candidate_id: CAND })).json()).toEqual({ error: "engine_only" });
      m.engineOn = false;
      const off = await post(await build({ uuid: ENGINE, role: "ResearchEngine" }), url, { candidate_id: CAND });
      expect([off.statusCode, off.json()]).toEqual([403, { error: "engine_switched_off" }]);
      m.engineOn = true;
    }
  });
  it("fill-blank: the engine's call reaches the service; a refusal has its own status; a database refusal is 409, not 500", async () => {
    const app = await build({ uuid: ENGINE, role: "ResearchEngine" });
    script(cand(), null);
    expect((await post(app, "/api/v1/perfume/research/engine/fill-blank", { candidate_id: CAND })).json()).toMatchObject({ wrote: true });
    script(cand({ score: 60 }), null);
    expect((await post(app, "/api/v1/perfume/research/engine/fill-blank", { candidate_id: CAND })).statusCode).toBe(409);
    expect((await post(app, "/api/v1/perfume/research/engine/fill-blank", { candidate_id: "x" })).statusCode).toBe(400);
    script(cand(), null, (sql) => { if (sql.startsWith("UPDATE perfume.contact_companies")) throw Object.assign(new Error("research engine: phone already has a value"), { code: "42501" }); return null; });
    const r = await post(app, "/api/v1/perfume/research/engine/fill-blank", { candidate_id: CAND });
    expect([r.statusCode, r.json().error]).toEqual([409, "refused_by_database"]);
  });
  it("the switch and the credential are the owner's: the engine is refused", async () => {
    const engine = await build({ uuid: ENGINE, role: "ResearchEngine" });
    expect((await post(engine, "/api/v1/perfume/research/engine/switch", { enabled: true })).json()).toEqual({ error: "owner_only" });
    expect((await post(engine, "/api/v1/perfume/research/engine/credential", { password_hash: "x" })).json()).toEqual({ error: "owner_only" });
    const owner = await build({ uuid: OWNER, role: "Owner" });
    m.answer = (sql) => (sql.startsWith("UPDATE perfume.engine_switch") ? [{}] : []);
    expect((await post(owner, "/api/v1/perfume/research/engine/switch", { enabled: false })).json()).toEqual({ enabled: false });
    expect((await post(owner, "/api/v1/perfume/research/engine/credential", { password_hash: "a plain password" })).statusCode).toBe(400);
  });
  it("the credential route takes an argon2id hash and never a password", () => {
    expect(engineCredentialBody.safeParse({ password_hash: "$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm8" }).success).toBe(true);
    expect(engineCredentialBody.safeParse({ password_hash: "Correct-Horse-9-Battery" }).success).toBe(false);
    expect(engineCredentialBody.safeParse({ password: "x" }).success).toBe(false);
  });
  it("ledger inserts accept the engine for its own rows only; the owner's read and decide routes do not accept it", async () => {
    const app = await build({ uuid: ENGINE, role: "ResearchEngine" });
    const row = { company_id: CO, kind: "phone", value: "+1 305 555 0100", source_type: "own_site", source_url: "https://x.example/", found_by: "engine", score: 60 };
    m.answer = (sql) => (sql.includes("WHERE id = ANY($1::uuid[])") ? [{ id: CO }] : sql.startsWith("INSERT INTO perfume.research_") ? [{}] : []);
    const ok = await post(app, "/api/v1/perfume/research/candidates", { candidates: [row] });
    expect(ok.statusCode).toBe(200);
    expect(ran("INSERT INTO perfume.research_candidates")[0]!.args[1]).toBe("engine"); // decided_by is the engine, never a user id
    expect((await post(app, "/api/v1/perfume/research/candidates", { candidates: [{ ...row, found_by: "cc3" }] })).json().error).toBe("engine_rows_only");
    expect((await post(app, "/api/v1/perfume/research/candidates", { candidates: [{ ...row, decision: "applied" }] })).json().error).toBe("engine_rows_only");
    expect((await post(app, "/api/v1/perfume/research/attempts", { attempts: [{ company_id: CO, method: "own_site" }] })).statusCode).toBe(200);
    for (const [method, url] of [["GET", "/api/v1/perfume/research/summary"], ["GET", "/api/v1/perfume/research/candidates"], ["GET", `/api/v1/perfume/research/company/${CO}`],
      ["POST", `/api/v1/perfume/research/candidates/${CAND}/decide`], ["POST", "/api/v1/perfume/research/redecide"]] as const) {
      expect((await app.inject({ method, url, payload: {} })).json(), url).toEqual({ error: "owner_only" });
    }
    m.engineOn = false;
    expect((await post(app, "/api/v1/perfume/research/candidates", { candidates: [row] })).json()).toEqual({ error: "engine_switched_off" });
  });
});

describe("an engine session is good for its research routes only", () => {
  it("allows its inserts, its own routes, who-am-I and logout", () => {
    for (const u of ["/api/v1/perfume/research/candidates", "/api/v1/perfume/research/attempts", "/api/v1/perfume/research/engine/fill-blank",
      "/api/v1/perfume/research/engine/queued?company_id=x", "/api/v1/perfume/research/engine/export?limit=500", "/api/v1/auth/me", "/api/v1/auth/logout"]) expect(engineSessionMayCall(u), u).toBe(true);
  });
  it("refuses mailings, prices, contacts, the owner's research reads and the rest of the app", () => {
    for (const u of ["/api/v1/perfume/mail/runs", "/api/v1/perfume/price-lists", "/api/v1/perfume/contacts?q=a", "/api/v1/perfume/companies/x/details",
      "/api/v1/perfume/research/summary", "/api/v1/perfume/research/candidates/x/decide", "/api/v1/perfume/research/engineX", "/api/v1/identity/users",
      "/api/v1/loads", "/api/v1/accounting/journal-entries", "/"]) expect(engineSessionMayCall(u), u).toBe(false);
  });
});

describe("the guard and the database proof", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
  it("tools/guards/engine-identity-blank-only.mjs passes, and its self-test refuses every widened input", () => {
    const r = spawnSync("node", ["tools/guards/engine-identity-blank-only.mjs"], { cwd: root, encoding: "utf8" });
    expect(`${r.stdout}${r.stderr}`).toContain("engine-identity-blank-only OK");
    expect(r.status).toBe(0);
    const t = spawnSync("node", ["tools/guards/engine-identity-blank-only.mjs", "--self-test"], { cwd: root, encoding: "utf8" });
    expect(`${t.stdout}${t.stderr}`).toContain("self-test OK");
    expect(t.status).toBe(0);
  });
  // Needs a LOCAL Postgres with the perfume migrations: ENGINE_PROOF_DATABASE=<db name>. It inserts test rows and rolls back.
  it.skipIf(!process.env.ENGINE_PROOF_DATABASE)("policies and triggers: blank only, no delete, no other table, switch off refuses", () => {
    const r = spawnSync("psql", ["-d", process.env.ENGINE_PROOF_DATABASE!, "-v", "ON_ERROR_STOP=1", "-At", "-f", "scripts/perfume-research/tests/engine_identity_db_proof.sql"], { cwd: root, encoding: "utf8" });
    expect(`${r.stdout}${r.stderr}`).not.toContain("PROOF FAILED");
    expect(r.stdout).toContain("ENGINE IDENTITY PROOF OK");
    expect(r.status).toBe(0);
  });
});
