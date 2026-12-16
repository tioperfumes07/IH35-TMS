import { describe, expect, it } from "vitest";
import { isEmailName, mayPromote, promoteEmailNamedCompany } from "./email-named-company.js";
import { ENGINE_ACTOR, engineFillBlank } from "./research-engine.service.js";
import { updateCompanyDetails } from "./company-details.service.js";

// ROUND 175.2 — a company NAMED AFTER AN EMAIL takes its verified business name; every other trade name is never renamed (175.1).
type Row = { name: string | null; legal_name: string | null; legal_name_source: string | null };
const db = (row: Row | null) => {
  const ran: Array<{ sql: string; params: unknown[] }> = [];
  const c = { query: async (sql: string, params: unknown[] = []) => {
    ran.push({ sql, params });
    if (/^\s*SELECT name, legal_name, legal_name_source FROM perfume\.contact_companies/.test(sql)) return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    return { rows: [], rowCount: 1 };
  } } as never;
  return { c, ran };
};

describe("isEmailName / mayPromote — the same test as name LIKE '%@%'", () => {
  it("an @ anywhere is a name made from an email; only a verified, non-email legal name may replace it", () => {
    expect(isEmailName("_contabilidad.perfumeria@gmail.com")).toBe(true);
    expect(isEmailName("JPA Duty Free")).toBe(false);
    expect(mayPromote("x@gmail.com", "Perfumeria La Rosa SA de CV", "registry")).toBe(true);
    expect(mayPromote("JPA Duty Free", "JPA INTERNATIONAL, LLC", "registry")).toBe(false);
    expect(mayPromote("x@gmail.com", "y@gmail.com", "owner")).toBe(false);
    expect(mayPromote("x@gmail.com", "Some LLC", "directory")).toBe(false);
    expect(mayPromote("x@gmail.com", "  ", "mail")).toBe(false);
  });
});

describe("promoteEmailNamedCompany", () => {
  it("an email-named company with a verified legal name takes it; the old email is kept in the history row", async () => {
    const { c, ran } = db({ name: "_contabilidad.perfumeria@gmail.com", legal_name: "Perfumeria La Rosa SA de CV", legal_name_source: "registry" });
    expect(await promoteEmailNamedCompany(c, "u", "c1", "engine")).toMatchObject({ promoted: true, from: "_contabilidad.perfumeria@gmail.com", to: "Perfumeria La Rosa SA de CV" });
    const upd = ran.find((r) => /^\s*UPDATE/.test(r.sql))!.sql;
    expect(upd).toMatch(/SET name = legal_name/); expect(upd).toMatch(/name LIKE '%@%'/);
    const ev = ran.find((r) => /lead_events/.test(r.sql))!;
    expect(ev.params[3]).toBe("engine_filled_blank");
    expect(JSON.parse(ev.params[4] as string)).toMatchObject({ field: "name", from: "_contabilidad.perfumeria@gmail.com" });
  });
  it("the owner's write leaves a 'renamed' row (the name check then never asks again)", async () => {
    const { c, ran } = db({ name: "ventas@x.com", legal_name: "X Trading LLC", legal_name_source: "owner" });
    await promoteEmailNamedCompany(c, "u", "c1", "owner");
    expect(ran.find((r) => /lead_events/.test(r.sql))!.params[3]).toBe("renamed");
  });
  it("a trade name is never renamed; no verified legal name, no rename", async () => {
    for (const row of [{ name: "JPA Duty Free", legal_name: "JPA INTERNATIONAL, LLC", legal_name_source: "registry" },
      { name: "x@gmail.com", legal_name: null, legal_name_source: null }, { name: "x@gmail.com", legal_name: "y@gmail.com", legal_name_source: "owner" }]) {
      const { c, ran } = db(row);
      expect((await promoteEmailNamedCompany(c, "u", "c1", "owner")).promoted).toBe(false);
      expect(ran.some((r) => /^\s*UPDATE/.test(r.sql))).toBe(false);
    }
  });
});

describe("engineFillBlank — a found company name on an email-named company", () => {
  it("fills the legal name, then the company takes it as its name", async () => {
    const ran: string[] = [];
    const c = { query: async (sql: string) => {
      ran.push(sql);
      if (/FROM perfume\.research_candidates WHERE id = \$1::uuid FOR UPDATE/.test(sql)) return { rows: [{ id: "k1", company_id: "c1", kind: "company_name",
        value: "Perfumeria La Rosa SA de CV", score: 92, decision: "queued", found_by: ENGINE_ACTOR, source_url: "https://example.gob.mx/x", source_type: "registry" }], rowCount: 1 };
      if (/SELECT legal_name AS on_file/.test(sql)) return { rows: [{ on_file: null }], rowCount: 1 };
      if (/SELECT company_id::text FROM perfume\.research_candidates/.test(sql)) return { rows: [{ company_id: "c1" }], rowCount: 1 };
      if (/^\s*SELECT name, legal_name, legal_name_source/.test(sql)) return { rows: [{ name: "_contabilidad.perfumeria@gmail.com", legal_name: "Perfumeria La Rosa SA de CV", legal_name_source: "registry" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    } } as never;
    const out = await engineFillBlank(c, "u", "k1");
    expect(out).toMatchObject({ wrote: true, field: "legal_name", renamed: { from: "_contabilidad.perfumeria@gmail.com", to: "Perfumeria La Rosa SA de CV" } });
    expect(ran.findIndex((s) => /SET legal_name = \$2/.test(s))).toBeLessThan(ran.findIndex((s) => /SET name = legal_name/.test(s)));
  });
});

describe("updateCompanyDetails — the owner saves a legal name", () => {
  it("on an email-named company it becomes the name; on a trade-named company the name is untouched", async () => {
    for (const [name, renamed] of [["x@gmail.com", true], ["JPA Duty Free", false]] as const) {
      const ran: string[] = [];
      const c = { query: async (sql: string) => {
        ran.push(sql);
        if (/^\s*SELECT phone, other_phones/.test(sql)) return { rows: [{ legal_name: null }], rowCount: 1 };
        if (/^\s*SELECT name, legal_name, legal_name_source/.test(sql)) return { rows: [{ name, legal_name: "X Trading LLC", legal_name_source: "owner" }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      } } as never;
      const out = await updateCompanyDetails(c, "u", "c1", { legal_name: "X Trading LLC" });
      expect(ran.some((s) => /SET name = legal_name/.test(s))).toBe(renamed);
      expect("renamed" in out).toBe(renamed);
    }
  });
});
