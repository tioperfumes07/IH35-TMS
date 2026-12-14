/**
 * ROUND 162.3 — one Google business listing per company, judged by googlePlaceVerdict() and stored by the engine's own route.
 * No Google call and no database: the search and the client are fakes. The guard scripts/verify-google-place-accept-rule.mjs
 * runs here too, so a widened accept rule fails the suite.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type pg from "pg";
import { googlePlaceVerdict } from "./contact-match.rules.js";
import type { ProspectRow } from "./google-prospects.js";
import { ACCEPT_SCORE, engineGooglePlace, pickListing, queryOf, rowsOf, SHOW_SCORE, takeLookup } from "./research-engine-google-place.service.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const ID = "11111111-1111-4111-8111-111111111111";
const listing = (o: Partial<ProspectRow> = {}): ProspectRow => ({ place_id: "ChIJabcdefghijkl", name: "Perfumeria Rosales", address: "Calle 1 100, Reynosa, Tamps., Mexico",
  city: "Reynosa", state: "Tamps.", zip: "88500", country: "MX", phone: "899 123 4567", phone_intl: "+52 899 123 4567", website: null,
  maps_uri: "https://maps.google.com/?cid=1", business_status: "OPERATIONAL", primary_type: "store", types: [], rating: null, rating_count: null, hours: null, ...o });
const co = { id: ID, name: "Perfumeria Rosales", website: null, domain: null, phone: null, other_phones: [], address: null, city: "Reynosa", state: null,
  zip: null, country: "MX", google_place_id: null, maps_uri: null };

describe("googlePlaceVerdict (ROUND 162.3 accept rule)", () => {
  it("a different site with no phone match is never accepted, even same name + same city", () => {
    const v = googlePlaceVerdict({ name: "Acme Perfumes", website: "acmeperfumes.com", city: "Laredo" }, { name: "Acme Perfumes", website: "https://acme2.com", city: "Laredo" });
    expect(v.accept).toBe(false);
  });
  it("accepts by site, by phone (last 8), by name + city", () => {
    expect(googlePlaceVerdict({ name: "X", emails: ["a@acme.com"] }, { name: "Y", website: "https://www.acme.com/c" }).by).toBe("site");
    expect(googlePlaceVerdict({ name: "X", phones: ["(956) 712-3456"] }, { name: "Y", phone: "+1 956-712-3456" }).by).toBe("phone");
    expect(googlePlaceVerdict({ name: "Perfumeria Rosales", city: "Reynosa" }, { name: "Perfumería Rosales", city: "Reynosa" }).by).toBe("name_city");
  });
  it("another trade or a trade-words-only name is queued", () => {
    expect(googlePlaceVerdict({ name: "Rosales Hnos", city: "Reynosa" }, { name: "Rosales Hnos", city: "Reynosa", primary_type: "restaurant" }).accept).toBe(false);
    expect(googlePlaceVerdict({ name: "Perfume Outlet", city: "Laredo" }, { name: "Perfume Outlet", city: "Laredo" }).accept).toBe(false);
  });
  it("a permanently closed listing that matches is not accepted but keeps its match (a note)", () => {
    const v = googlePlaceVerdict({ name: "Acme", website: "acme.com" }, { name: "Acme", website: "https://acme.com", business_status: "CLOSED_PERMANENTLY" });
    expect(v).toMatchObject({ accept: false, by: "site", closed: true });
  });
});

describe("the engine's google-place lookup", () => {
  it("asks '<name> <city>' and offers only blank fields, at the apply score when accepted", () => {
    expect(queryOf(co)).toBe("Perfumeria Rosales Reynosa");
    const pick = pickListing({ ...co, emails: [], phones: [] }, [listing()])!;
    expect(pick.verdict.accept).toBe(true);
    const rows = rowsOf({ ...co, phone: "899 000 0000" }, pick.row, pick.verdict, "evidence/x/01-google-place.json");
    expect(rows.map((r) => r.kind)).not.toContain("phone");
    expect(rows.map((r) => r.kind)).toEqual(expect.arrayContaining(["address", "zip", "google_place_id", "maps_uri"]));
    expect(rows.every((r) => r.score === ACCEPT_SCORE && r.source_type === "google_place" && r.found_by === "engine")).toBe(true);
  });
  it("a listing the rule does not accept is offered at the owner's score, never the apply score", () => {
    const pick = pickListing({ ...co, city: "Monterrey", emails: [], phones: [] }, [listing()])!;
    const rows = rowsOf({ ...co, city: "Monterrey" }, pick.row, pick.verdict, null);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.score === SHOW_SCORE && r.decision === "queued")).toBe(true);
  });
  it("a closed listing is stored rejected and noted, never offered to fill", async () => {
    const sql: string[] = [];
    const client = { query: async (q: string) => { sql.push(q);
      if (q.includes("FROM perfume.contact_companies")) return { rows: [co], rowCount: 1 };
      if (q.includes("FROM perfume.contact_people")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 }; } } as unknown as pg.PoolClient;
    const out = await engineGooglePlace(async (fn) => fn(client), ID, { company_id: ID },
      { take: () => true, search: async () => ({ rows: [listing({ business_status: "CLOSED_PERMANENTLY" })], requests: 1, raw: [] }) });
    expect(out.verdict).toMatchObject({ closed: true, accept: false });
    const insert = sql.find((q) => q.includes("INSERT INTO perfume.research_candidates"));
    expect(insert).toBeTruthy();
    expect(sql.some((q) => q.includes("INSERT INTO perfume.lead_events"))).toBe(true);
    expect(sql.some((q) => /UPDATE perfume\.contact_companies/.test(q))).toBe(false);
  });
  it("stops at the daily cap", () => {
    const day = new Date("2030-01-01T00:00:00Z");
    expect(takeLookup(day, 2)).toBe(true);
    expect(takeLookup(day, 2)).toBe(true);
    expect(takeLookup(day, 2)).toBe(false);
  });
  it("guard verify-google-place-accept-rule passes", () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/verify-google-place-accept-rule.mjs")], { cwd: ROOT, encoding: "utf8" });
    expect(r.status, r.stderr || r.stdout).toBe(0);
  }, 60_000);
});
