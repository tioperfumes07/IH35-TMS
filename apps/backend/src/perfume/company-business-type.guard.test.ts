// Guard COMPANY-BUSINESS-TYPE-182.1: one business type per company from a closed set, the vendor side wins a disagreement, a brand is
// never offered (except Perfumes Plus), and no list that goes to someone who buys from us carries one.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { BUSINESS_TYPES, businessTypeSummary, contactsForList, countryKey, forListQuery } from "./company-business-type.service.js";

const DIR = __dirname;
const SQL = readFileSync(resolve(DIR, "../../../../db/migrations/202617950900_perfume_company_business_type.sql"), "utf8").replace(/--[^\n]*/g, "");
const SET = ["brand", "distributor", "trader", "duty_free", "comercializadora", "retailer_department_store", "wholesale"];

const person = (n: number, over: object = {}) => ({
  company_id: `c${n}`, contact_code: 90000 + n, company: `Company ${n}`, business_type: "distributor", type_source: "app", never_offer: false, country: "US", status: "active",
  person_id: `p${n}`, person: `Person ${n}`, email: `sales${n}@example.com`, opted_out: false, bounced: false, ...over });
function client(rows: object[]) {
  const calls: string[] = [];
  return { calls, c: { query: async (sql: string) => { calls.push(sql); return { rows, rowCount: rows.length }; } } as unknown as pg.PoolClient };
}
const query = (q: object) => forListQuery.parse(q);

describe("COMPANY-BUSINESS-TYPE-182.1", () => {
  it("the set is closed: the same seven values in the code and in the database check", () => {
    expect([...BUSINESS_TYPES]).toEqual(SET);
    const check = /CHECK \(business_type IS NULL OR business_type IN \(([^)]*)\)\)/.exec(SQL)![1]!;
    expect([...check.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(SET);
    const made = [...SQL.slice(SQL.indexOf("FUNCTION perfume.business_type_of_label"), SQL.indexOf("FUNCTION perfume.business_type_of(")).matchAll(/THEN '([a-z_]+)'/g)].map((m) => m[1]);
    expect(new Set(made)).toEqual(new Set(SET));
  });

  it("an unknown type, an unknown side or no side is refused", () => {
    for (const q of [{ side: "customer", types: "exporter" }, { side: "customer", types: "distributor,guess" }, { side: "supplier" }, {}]) expect(forListQuery.safeParse(q).success).toBe(false);
    expect(query({ side: "vendor", types: " distributor, trader,distributor " }).types).toEqual(["distributor", "trader"]);
    expect(query({ side: "vendor" }).types).toEqual([]);
  });

  it("the backfill takes the vendor side first and keeps the customer value in the history row", () => {
    expect(SQL).toContain("perfume.business_type_of_label(coalesce(nullif(btrim(vendor_type), ''), nullif(btrim(customer_type), '')))");
    expect(SQL).toMatch(/'vendor_type', t\.vendor_type, 'customer_type', t\.customer_type, 'disagree', t\.disagree/);
    expect(SQL).toContain("WHERE t.disagree OR t.id IN (SELECT id FROM u)");
  });

  it("the migration writes only the two new columns and removes nothing", () => {
    const sets = [...SQL.matchAll(/UPDATE perfume\.contact_companies(?: co)? SET ([a-z_]+) = [^\n]*/g)].map((m) => m[1]);
    expect(sets).toEqual(["business_type", "never_offer"]);
    expect(SQL).not.toMatch(/\bDELETE FROM|\bTRUNCATE|DROP (?:TABLE|COLUMN)|NEW\.(?:vendor|customer)_type :=|updated_at/);
  });

  it("type_source is CC-1's column, never a third one", () => {
    expect(SQL).not.toMatch(/ADD COLUMN[^;]*_source/);
    expect(readFileSync(join(DIR, "company-business-type.service.ts"), "utf8")).toMatch(/THEN co\.vendor_type_source ELSE co\.customer_type_source END AS type_source/);
  });

  it("every brand except Perfumes Plus is never_offer, at the backfill and on every later write", () => {
    expect(SQL).toContain("WHERE business_type = 'brand' AND name NOT ILIKE '%perfumes plus%' AND NOT never_offer");
    expect(SQL).toMatch(/IF NEW\.business_type = 'brand' AND NEW\.name NOT ILIKE '%perfumes plus%' THEN\s+NEW\.never_offer := true;/);
    expect(SQL).toMatch(/BEFORE INSERT OR UPDATE OF vendor_type, customer_type, business_type, never_offer, name/);
  });

  const mixed = [person(1), person(2, { business_type: "brand", never_offer: true }), person(3, { business_type: "brand", never_offer: true, company_id: "c2" }),
    person(4, { business_type: "brand", company: "Perfumes Plus" }), person(5, { business_type: "wholesale", country: "México" }), person(6, { business_type: null, type_source: null })];

  it.each(["customer", "both"] as const)("side=%s returns no never_offer company and says how many contacts were left out", async (side) => {
    const r = await contactsForList(client(mixed).c, query({ side }));
    expect(r.contacts.map((x) => x.person_id)).toEqual(["p1", "p4", "p5", "p6"]);
    expect(r.never_offer_excluded).toBe(2);
    const brands = await contactsForList(client(mixed).c, query({ side, types: "brand" }));
    expect([brands.contacts.map((x) => x.person_id), brands.never_offer_excluded]).toEqual([["p4"], 2]);
    expect((await contactsForList(client(mixed).c, query({ side, types: "distributor" }))).never_offer_excluded).toBe(0);
  });

  it("side=vendor lists the brands we buy from", async () => {
    const r = await contactsForList(client(mixed).c, query({ side: "vendor", types: "brand" }));
    expect([r.contacts.map((x) => x.person_id), r.never_offer_excluded]).toEqual([["p2", "p3", "p4"], 0]);
  });

  it("the side is the company's role, the types offered are that side's, and the country matches by code or name", async () => {
    const t = client(mixed);
    const r = await contactsForList(t.c, query({ side: "customer", types: "wholesale", country: "MX" }));
    expect(t.calls[0]).toContain("co.role IN ($1, 'both')");
    expect(r.contacts).toEqual([{ company_id: "c5", contact_code: 90005, company: "Company 5", person_id: "p5", person: "Person 5", email: "sales5@example.com", business_type: "wholesale", type_source: "app", country: "México" }]);
    const all = await contactsForList(client(mixed).c, query({ side: "customer" }));
    expect(all.types_on_side).toEqual([{ business_type: "brand", contacts: 1 }, { business_type: "distributor", contacts: 1 }, { business_type: "wholesale", contacts: 1 }]);
    expect(all.no_type).toBe(1);
    for (const group of [["US", "USA", "United States", "Estados Unidos"], ["MX", "Mexico", "México"], ["GB", "UK", "United Kingdom"], ["AE", "UAE", "United Arab Emirates"], ["HK", "Hong Kong", "Hong Kong SAR"], ["DE", "Germany"], ["CZ", "Czech Republic"], ["ES", "Spain", "España"]])
      expect(new Set(group.map(countryKey)).size, group.join()).toBe(1);
    expect(countryKey("Not verified")).toBe("not verified");
    expect(countryKey(null)).toBeNull();
  });

  it("who cannot be emailed is left out and counted", async () => {
    const r = await contactsForList(client([person(1), person(2, { opted_out: true }), person(3, { bounced: true }), person(4, { status: "do_not_email" }), person(5, { email: "x@hkgdutyfree.com" })]).c, query({ side: "customer" }));
    expect([r.count, r.not_mailable_excluded]).toEqual([1, 4]);
  });

  it("the owner's route is owner only, and the engine's is counts only", async () => {
    const routes = readFileSync(join(DIR, "contacts.routes.ts"), "utf8");
    const at = routes.indexOf('app.get("/api/v1/perfume/contacts/for-list"');
    expect(at).toBeGreaterThan(-1);
    expect(routes.slice(at, at + 200)).toContain("await ownerOnly(req, reply); if (!uid) return;");
    const g = (over: object) => ({ role: "both", vendor_type: null, customer_type: null, business_type: null, never_offer: false, disagree: false, excepted: false, n: 1, ...over });
    const s = await businessTypeSummary(client([g({ vendor_type: "Brand direct", business_type: "brand", never_offer: true, n: 3 }), g({ vendor_type: "Brand direct", business_type: "brand", excepted: true }),
      g({ vendor_type: "Exporter", customer_type: "Trader", disagree: true, n: 2 }), g({ n: 5 })]).c);
    expect(s).toMatchObject({ companies: 11, never_offer: 3, brands_not_flagged: 0, old_types_disagree: 2, no_business_type: { no_old_type: 5, old_type_not_in_the_set: 2 } });
    expect(s.by_business_type.brand).toBe(4);
  });

  // Needs a LOCAL scratch Postgres: BUSINESS_TYPE_PROOF_DATABASE=<db name>. Runs the migration twice and rolls back.
  it.skipIf(!process.env.BUSINESS_TYPE_PROOF_DATABASE)("the migration on a real database: backfill, history, closed set, later writes", () => {
    const r = spawnSync("psql", ["-d", process.env.BUSINESS_TYPE_PROOF_DATABASE!, "-v", "ON_ERROR_STOP=1", "-At", "-f", join(DIR, "company-business-type.db-proof.sql")], { encoding: "utf8" });
    expect(`${r.stdout}${r.stderr}`).not.toContain("PROOF FAILED");
    expect(r.stdout).toContain("BUSINESS TYPE PROOF OK");
    expect(r.status).toBe(0);
  });
});
