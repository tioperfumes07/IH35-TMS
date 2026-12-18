/** ROUND 180.2 — the phone sweep over HTTP and on a stand-in database that records every statement. No database, no network. */
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const A = "00000000-0000-4000-8000-00000000000a", B = "00000000-0000-4000-8000-00000000000b", OWNER = "91f6d7d8-0f3a-4c2d-8e1b-2c3d4e5f6071";
const h = vi.hoisted(() => ({ sent: [] as string[], ledger: [] as Array<Record<string, unknown>>, lists: [] as unknown[], place: {} as Record<string, unknown>,
  file: {} as { phone: string | null; list: string[] }, known: false, person: vi.fn(), company: vi.fn() }));
const client = { query: async (sql: string, args: unknown[] = []) => {
  const s = sql.replace(/\s+/g, " ").trim(); h.sent.push(s);
  if (/^INSERT INTO perfume\.research_candidates/.test(s)) { if (h.known) return { rows: [], rowCount: 0 };
    const rows = JSON.parse(String(args[0])) as Array<Record<string, unknown>>; h.ledger.push(...rows); return { rows: [], rowCount: rows.length }; }
  if (/UNION ALL/.test(s)) return { rows: h.lists };
  if (/^SELECT co\.country/.test(s)) return { rows: [h.place] };
  if (/FOR UPDATE$/.test(s)) return { rows: [h.file] };
  return { rows: [{ id: A, ok: true }, { id: B, ok: true }], rowCount: 2 };
} };
vi.mock("../auth/db.js", () => ({ withCurrentUser: async (_u: string, fn: (c: typeof client) => Promise<unknown>) => fn(client) }));
vi.mock("../auth/session-middleware.js", () => ({ requireAuth: (req: { user?: unknown }, reply: { code: (n: number) => { send: (b: unknown) => void } }) => {
  if (!req.user) { reply.code(401).send({ error: "unauthorized" }); return false; } return true; } }));
vi.mock("./company-people.service.js", async (o) => ({ ...(await o<typeof import("./company-people.service.js")>()), updatePerson: h.person }));
vi.mock("./company-details.service.js", async (o) => ({ ...(await o<typeof import("./company-details.service.js")>()), updateCompanyDetails: h.company }));

import { registerPerfumeContactsRoutes } from "./contacts.routes.js";
import { registerPerfumeResearchEngineRoutes } from "./research-engine.routes.js";
import { changeOf, judgePhones, sourceOf, sweepPhoneRegions } from "./phone-sweep.service.js";
import { parsePhoneNumberFromString } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/max/metadata";
import { resolvePhoneRegion } from "./phone-e164.js";

const URL = "/api/v1/perfume/contacts/phones/resolve-regions";
const NONE = { country: null, state: null, city: null, website: null };
const MEX = { ...NONE, country: "Mexico" };
const person = (...phones: string[]) => ({ record_type: "person" as const, record_id: B, name: "Jane Roe", company_id: A, company: "Acme", contact_code: 30001, sources: ["cel phone contacts"] as string[], phones });
const run = (dry_run: boolean, full = false) => sweepPhoneRegions(client as unknown as Parameters<typeof sweepPhoneRegions>[0], OWNER, { dry_run, full });
const onFile = (...phones: string[]) => { h.lists = [person(...phones)]; h.file = { phone: null, list: phones }; };
const writes = () => h.sent.filter((s) => !/^SELECT\b/i.test(s));
async function build(role: string | null): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  app.decorateRequest("user", null);
  app.addHook("preHandler", async (req) => { (req as unknown as { user: unknown }).user = role ? { uuid: OWNER, role } : null; });
  await registerPerfumeContactsRoutes(app); await registerPerfumeResearchEngineRoutes(app);
  return app;
}

describe("PHONE-SWEEP-180.2", () => {
  let app: FastifyInstance | undefined;
  beforeEach(() => { h.sent.length = 0; h.ledger.length = 0; h.known = false; h.place = MEX; h.person.mockReset(); h.company.mockReset(); onFile("+1 55 5455 4796", "+1 234"); });
  afterEach(async () => { await app?.close(); app = undefined; });

  it("a dry run writes zero ledger rows and zero profile updates, and it is what an empty body gets", async () => {
    app = await build("Owner");
    const res = await app.inject({ method: "POST", url: URL, payload: {} });
    expect(res.json()).toMatchObject({ dry_run: true, scanned: 2, distinct_numbers: 2, applied: 1, changed_cc_only: 1, queued_malformed: 1, by_region: { MX: 1, US: 0, CA: 0 }, written: null });
    expect(writes()).toEqual([]);
    expect([h.ledger.length, h.person.mock.calls.length, h.company.mock.calls.length]).toEqual([0, 0, 0]);
  });
  it("the engine's route is always a dry run", async () => {
    app = await build("ResearchEngine");
    const res = await app.inject({ method: "GET", url: "/api/v1/perfume/research/engine/phone-regions?dry_run=false" });
    expect([res.statusCode, res.json().dry_run, writes()]).toEqual([200, true, []]);
  });
  it("a session that is not the owner's is refused with 403 and nothing is read", async () => {
    for (const role of ["Dispatcher", "ResearchEngine"]) {
      app = await build(role);
      const res = await app.inject({ method: "POST", url: URL, payload: { dry_run: false } });
      expect([res.statusCode, res.json().error, h.sent.length]).toEqual([403, "owner_only", 0]);
      await app.close();
    }
  });
  it("certain, but digits or words on file would be lost -> queued, never applied", async () => {
    for (const stored of ["+1 (305) 555-0100 ext 123", "+521 55 1988 6253", "whatsapp: +52 917 892 3078", "+44 0 20 7946 0958"]) {
      const v = resolvePhoneRegion(stored, MEX);
      if (v.decision === "certain") expect([stored, changeOf(stored, v)]).toEqual([stored, null]);
      expect(judgePhones(person(stored), MEX)[0]!.action, stored).toMatch(/^queued_/);
    }
    onFile("+521 55 1988 6253");
    expect((await run(false)).written).toMatchObject({ ledger_queued: 1, phones_applied: 0 });
    expect(h.ledger).toMatchObject([{ decision: "queued", source_type: "numbering_plan", found_by: "engine" }]);
    expect(h.person).not.toHaveBeenCalled();
  });
  it("one number stored under two codes on one record is queued: applying it would drop one of them", () => {
    expect(judgePhones(person("+1 55 5455 4796", "+52 55 5455 4796"), MEX).map((r) => r.action)).toEqual(["queued_review", "queued_review"]);
  });
  it("an ambiguous or malformed number is queued with its reason and never reaches a profile", async () => {
    // 180.1e: a stored +52 or +1 that works now wins, so the both-plans case is the bare digits.
    const both = "954 791 6050";
    expect(resolvePhoneRegion(both, NONE).decision).toBe("ambiguous");
    h.place = NONE; onFile(both, "+1 234");
    await run(false);
    expect(h.ledger.map((r) => [r.value, r.decision, r.reason])).toEqual([
      [both, "queued", `ROUND 180.2: on file "${both}"; valid in both plans; no geography on the record`],
      ["+1 234", "queued", 'ROUND 180.2: on file "+1 234"; valid in no plan']]);
    expect(h.person).not.toHaveBeenCalled();
    expect(judgePhones(person(both), { ...NONE, state: "FL" })[0]).toMatchObject({ action: "applied", e164: "+19547916050", change: "country_code_added" });
  });
  it("applied: the ledger row names the plan, the other numbers stay as they are, only the code changes", async () => {
    await run(false);
    expect(h.ledger.find((r) => r.decision === "applied")).toMatchObject({ kind: "phone", value: "+525554554796", person_id: B, source_url: "libphonenumber:MX:numbering plan" });
    expect(h.person.mock.calls.map((x) => x.slice(2))).toEqual([[B, { phones: ["+525554554796", "+1 234"] }]]);
    expect(writes().filter((s) => /UPDATE perfume|DELETE/i.test(s))).toEqual([]);
  });
  it("a fact already in the ledger, or a number changed meanwhile, is not written", async () => {
    h.known = true;
    expect((await run(false)).written).toMatchObject({ phones_applied: 0, records_refused: 1 });
    h.known = false; h.file = { phone: null, list: ["+1 55 5455 4797"] };
    expect((await run(false)).written).toMatchObject({ phones_applied: 0, records_refused: 1 });
    expect(h.person).not.toHaveBeenCalled();
  });
  it("a number whose area code is a +1 territory (345 Cayman, 721 Sint Maarten) never reaches applied", async () => {
    const territory = ["+1 345 949 1234", "+1 (721) 542 1234", "3459491234", "721 542 1234"];
    // 180.1e: a stored +52 the number is valid under is a Mexican number and keeps its code.
    expect(resolvePhoneRegion("+52 721 542 1234", NONE)).toMatchObject({ decision: "certain", region: "MX", e164: "+527215421234" });
    for (const stored of territory) {
      expect(parsePhoneNumberFromString(`+1${stored.replace(/\D/g, "").slice(-10)}`, metadata)?.country, stored).toMatch(/^(KY|SX)$/);
      for (const place of [NONE, MEX, { ...NONE, country: "USA" }, { ...NONE, country: "Cayman Islands" }, { ...NONE, country: "Sint Maarten" }]) {
        const [row] = judgePhones(person(stored), place);
        expect([stored, row!.action], JSON.stringify(place)).not.toEqual([stored, "applied"]);
      }
    }
    // The resolver (180.1c) is the one place a territory is decided; the sweep never second-guesses it.
    // 180.1e: a stored +1 that is valid for Cayman decides Cayman (certain, the territory, never Mexico); the sweep still queues it.
    expect(resolvePhoneRegion("+1 345 949 1234", NONE)).toMatchObject({ decision: "certain", region: "KY" });
    expect(resolvePhoneRegion("345 949 1234", NONE).decision).not.toBe("certain");
    // Owner ruling 180.1c: 664 is Tijuana, never Montserrat.
    expect(judgePhones(person("+1 664 491 2345"), NONE)[0]).toMatchObject({ action: "applied", e164: "+526644912345", region: "MX" });
    h.place = NONE; onFile(...territory);
    expect((await run(false)).written).toMatchObject({ phones_applied: 0 });
    expect(h.person).not.toHaveBeenCalled();
    expect(h.ledger.every((r) => r.decision === "queued")).toBe(true);
  });
  it("full: every row, with its source, in place of the 20 examples; a value with no origin says unknown", async () => {
    const many = Array.from({ length: 30 }, (_, i) => `+1 305 555 ${String(100 + i).padStart(4, "0")}`);
    h.lists = [person(...many), { ...person("+1 55 5455 4796"), record_id: A, sources: [] }];
    const out = await run(true, true) as unknown as { rows: Array<Record<string, unknown>>; examples?: unknown; scanned: number; written: unknown };
    expect(out.rows).toHaveLength(31); expect(out.scanned).toBe(31); expect(out.examples).toBeUndefined(); expect(out.written).toBeNull();
    expect(Object.keys(out.rows[0]!).sort()).toEqual(["action", "basis", "change", "company", "contact_code", "e164", "person", "reason", "record_id", "record_type", "region", "source", "stored"]);
    expect(out.rows[0]).toMatchObject({ contact_code: 30001, company: "Acme", person: "Jane Roe", source: "cel phone contacts" });
    expect(out.rows[30]).toMatchObject({ source: "unknown" });
    expect(writes()).toEqual([]);
    expect(sourceOf([])).toBe("unknown"); expect(sourceOf([null, " "])).toBe("unknown");
    expect(sourceOf(["Research", "Master Database import", "Research"])).toBe("Master Database import; research");
    app = await build("Owner");
    const res = await app.inject({ method: "POST", url: URL, payload: { full: true } });
    expect(res.json()).toMatchObject({ dry_run: true }); expect(res.json().rows).toHaveLength(31);
    await app.close(); app = await build("ResearchEngine");
    const eng = await app.inject({ method: "GET", url: "/api/v1/perfume/research/engine/phone-regions?full=1" });
    expect(eng.json().rows).toHaveLength(31); expect(eng.json().dry_run).toBe(true);
    expect(writes()).toEqual([]);
  });

  it("the source comes from the company's source_kind and the person's origins, with the owner's three labels", async () => {
    const { loadSweepRecords } = await import("./phone-sweep.service.js");
    h.sent.length = 0; await loadSweepRecords(client);
    const q = h.sent.at(-1)!;
    expect(q).toMatch(/co\.source_kind/); expect(q).toMatch(/perfume\.contact_origins o/);
    expect(q).toContain("'Phone contact' THEN 'cel phone contacts'");
    expect(q).toContain("'Email & phone (Master Database)' THEN 'Master Database import'");
    expect(q).toContain("THEN 'Research'");
  });

  it("already right -> nothing; scanned is the sum of the actions", async () => {
    h.place = NONE; onFile("+13055550102", "(305) 555-0100", "+1 305 555 0101");
    const r = await run(true);
    expect(r).toMatchObject({ already_right: 1, applied: 2, applied_by_change: { country_code_changed: 0, country_code_added: 1, format_only: 1 } });
    expect(r.already_right + r.applied + r.queued_review + r.queued_ambiguous + r.queued_malformed).toBe(r.scanned);
  });
});
