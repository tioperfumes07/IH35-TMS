// Guard COMPANY-TYPE-SOURCE-181.1: a company's type always says who set it, a bulk write fills blanks only and is traceable per
// company, and the owner's correction replaces a type while history keeps the old one.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { bulkSetTypeSchema, correctCompanyType, correctTypeSchema, TYPE_SOURCES, typesBySource, typesBySourceSchema } from "./company-type-source.service.js";
import { bulkSetCompanyType } from "./leads.service.js";

const DIR = __dirname;
const MIGRATION = readFileSync(resolve(DIR, "../../../../db/migrations/202617950000_perfume_company_type_source.sql"), "utf8").replace(/--[^\n]*/g, "");
const ROUTES = readFileSync(join(DIR, "leads.routes.ts"), "utf8");
const USER = "00000000-0000-4000-8000-00000000000a";
const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";

type Call = { sql: string; args: unknown[] };
function client(answer: (sql: string) => unknown[]) {
  const calls: Call[] = [];
  const c = { query: async (sql: string, args: unknown[] = []) => { calls.push({ sql, args }); const rows = answer(sql); return { rows, rowCount: rows.length }; } };
  return { c: c as unknown as pg.PoolClient, calls, updates: () => calls.filter((x) => x.sql.startsWith("UPDATE")), events: () => calls.filter((x) => x.sql.includes("perfume.lead_events")) };
}
const coppel = { name: "Coppel", role: "customer", previous: "Retail-distributor", previous_source: "inferred" };
const correcting = (co: object | null, inCatalog = true) => client((s) => (s.startsWith("SELECT name") ? (co ? [co] : []) : s.includes("catalog_values") ? (inCatalog ? [{}] : []) : []));
const ruling = { company_id: A, kind: "customer_type" as const, value: "Retail-department store", reason: "owner 12-18" };

describe("COMPANY-TYPE-SOURCE-181.1", () => {
  it("the sources are owner, app, inferred — in the code and in both database checks", () => {
    expect([...TYPE_SOURCES]).toEqual(["owner", "app", "inferred"]);
    for (const col of ["vendor_type_source", "customer_type_source"])
      expect(MIGRATION).toContain(`CHECK (${col} IS NULL OR ${col} IN ('owner', 'app', 'inferred'))`);
  });

  it("the migration marks rows that have a type 'app', and writes no type value and no updated_at", () => {
    const sets = [...MIGRATION.matchAll(/UPDATE perfume\.contact_companies SET ([\s\S]*?)\s+WHERE ([\s\S]*?);/g)].map((m) => [m[1], m[2]!.replace(/\s+/g, " ")]);
    expect(sets).toEqual(["vendor_type", "customer_type"].map((k) => [`${k}_source = 'app'`, `nullif(btrim(${k}), '') IS NOT NULL AND ${k}_source IS NULL`]));
  });

  it("bulk set refuses a request with no source, or an unknown one", () => {
    const b = { kind: "vendor_type", value: "Trader" };
    expect(bulkSetTypeSchema.safeParse(b).success).toBe(false);
    expect(bulkSetTypeSchema.safeParse({ ...b, source: "guess" }).success).toBe(false);
    for (const source of TYPE_SOURCES) expect(bulkSetTypeSchema.safeParse({ ...b, source }).success).toBe(true);
    expect(ROUTES).toContain("bulkSetTypeSchema.safeParse(req.body");
  });

  it.each([["vendor_type", [A, B]], ["customer_type", [A, B]], ["vendor_type", undefined], ["customer_type", undefined]] as const)(
    "bulk set %s (ids: %s) still carries IS NULL and writes the source beside the type", async (kind, ids) => {
      const t = client((s) => (s.startsWith("UPDATE") ? [{ id: A }, { id: B }] : []));
      expect(await bulkSetCompanyType(t.c, USER, kind, "Trader", "inferred", ids ? [...ids] : undefined)).toEqual({ updated: 2 });
      const [u] = t.updates();
      expect(t.updates()).toHaveLength(1);
      expect(u!.sql).toContain(`AND ${kind} IS NULL`);
      expect(u!.sql).toContain(`${kind} = $1, ${kind}_source = $2`);
      expect(u!.args.slice(0, 2)).toEqual(["Trader", "inferred"]);
    });

  it("bulk set logs one event per company, on the company's id and never the user's", async () => {
    const t = client((s) => (s.startsWith("UPDATE") ? [{ id: A }, { id: B }] : []));
    await bulkSetCompanyType(t.c, USER, "vendor_type", "Trader", "inferred", [A, B]);
    const rows = t.events().flatMap((e) => JSON.parse(String(e.args[0])) as Array<Record<string, unknown>>);
    expect(rows.map((r) => [r.entity, r.entity_id, r.company_id])).toEqual([["company", A, A], ["company", B, B]]);
    for (const r of rows) expect(r.detail).toEqual({ kind: "vendor_type", value: "Trader", source: "inferred", previous: null });
    expect(t.events()[0]!.args[1]).toBe(USER);
  });

  it("bulk set that changes nothing logs nothing", async () => {
    const t = client(() => []);
    expect(await bulkSetCompanyType(t.c, USER, "vendor_type", "Trader", "app", [A])).toEqual({ updated: 0 });
    expect(t.events()).toHaveLength(0);
  });

  it("correct-type replaces the type, writes owner, and records the previous value on the company", async () => {
    const t = correcting(coppel);
    const r = await correctCompanyType(t.c, USER, ruling);
    expect(r).toMatchObject({ value: "Retail-department store", source: "owner", previous: "Retail-distributor" });
    expect(t.updates()).toHaveLength(1);
    expect(t.updates()[0]!.sql).toContain("SET customer_type = $2, customer_type_source = 'owner'");
    expect(t.updates()[0]!.args).toEqual([A, "Retail-department store"]);
    const [entity, entityId, companyId, action, detail, , by] = t.events()[0]!.args;
    expect([entity, entityId, companyId, action, by]).toEqual(["company", A, A, "type_corrected", USER]);
    expect(JSON.parse(String(detail))).toEqual({ kind: "customer_type", value: "Retail-department store", source: "owner", previous: "Retail-distributor", previous_source: "inferred", reason: "owner 12-18" });
  });

  it.each([
    ["an unknown company", null, true, ruling, "not_found"],
    ["a blank type (bulk set fills those)", { ...coppel, previous: null }, true, ruling, "no_type_on_file"],
    ["a value that is not in Catalogs", coppel, false, ruling, "not_in_list"],
    ["Brand direct on a customer", { ...coppel, role: "both" }, true, { ...ruling, kind: "vendor_type" as const, value: "Brand direct" }, "brand_direct_vendor_only"],
  ])("correct-type refuses %s and writes nothing", async (_n, co, inCatalog, body, code) => {
    const t = correcting(co, inCatalog);
    await expect(correctCompanyType(t.c, USER, body)).rejects.toMatchObject({ code });
    expect(t.updates()).toHaveLength(0);
    expect(t.events()).toHaveLength(0);
  });

  it("correct-type needs a reason, and both routes are owner only", () => {
    expect(correctTypeSchema.safeParse({ ...ruling, reason: " " }).success).toBe(false);
    for (const p of ['app.post("/api/v1/perfume/companies/correct-type"', 'app.get("/api/v1/perfume/companies/types-by-source"']) {
      const at = ROUTES.indexOf(p);
      expect(at).toBeGreaterThan(-1);
      expect(ROUTES.slice(at, at + 200)).toContain("await ownerOnly(req, reply); if (!uid) return;");
    }
  });

  it("types-by-source lists company ids and names for one source, and only a known source", async () => {
    const row = { company_id: A, contact_code: 30027, name: "Coppel", kind: "customer_type", value: "Retail-distributor", archived: false };
    const t = client(() => [row]);
    expect(await typesBySource(t.c, "inferred")).toEqual({ source: "inferred", count: 1, companies: [row] });
    expect(t.calls[0]!.sql).toContain("t.source = $1");
    expect(t.calls[0]!.args).toEqual(["inferred"]);
    expect(typesBySourceSchema.safeParse({}).success).toBe(false);
    expect(typesBySourceSchema.safeParse({ source: "guess" }).success).toBe(false);
  });

  it("every file that writes a company type writes its source too", () => {
    const writers = readdirSync(DIR).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).filter((f) => {
      const s = readFileSync(join(DIR, f), "utf8");
      return /(?:UPDATE|INSERT INTO) perfume\.contact_companies/.test(s)
        && /(?<!(?:WHERE|AND|WHEN) (?:\w+\.)?)(?:vendor|customer)_type = (?:coalesce|\$\d|')|INSERT INTO perfume\.contact_companies \([^)]*(?:vendor|customer)_type/.test(s);
    });
    expect(writers).toEqual(expect.arrayContaining(["company-merge.service.ts", "contacts.import.ts", "contacts.service.ts", "vendor-company.service.ts"]));
    for (const f of writers) expect(readFileSync(join(DIR, f), "utf8"), f).toMatch(/_type_source|\$\{k\}_source/);
  });

  it("an import never replaces a type the owner ruled", () => {
    expect(readFileSync(join(DIR, "contacts.import.ts"), "utf8")).toMatch(/vendor_type = 'Brand direct',[\s\S]{0,200}WHERE id = \$1 AND vendor_type_source IS DISTINCT FROM 'owner'/);
  });
});
