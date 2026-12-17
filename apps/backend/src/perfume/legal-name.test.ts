import { ownPageProofAnswer } from "./own-page-proof.fake.js";
import { describe, expect, it } from "vitest";
import { companyDisplayName, legalNameSourceOf, sameCompanyName } from "./company-display-name.js";
import { CompanyDetailsError, updateCompanyDetails } from "./company-details.service.js";
import { redecideName } from "./research-ledger.service.js";
import { ENGINE_ACTOR, engineFillBlank } from "./research-engine.service.js";

// ROUND 175.1 — owner 12-16-2026: "you can have both names, jpa international, llc dba jpa duty free, the doing business as."
describe("companyDisplayName — the one rule", () => {
  it("legal dba trade when they differ; the one name otherwise", () => {
    expect(companyDisplayName("JPA Duty Free", "JPA INTERNATIONAL, LLC")).toBe("JPA INTERNATIONAL, LLC dba JPA Duty Free");
    expect(companyDisplayName("JPA Duty Free", null)).toBe("JPA Duty Free");
    expect(companyDisplayName("Vanity Trading Inc.", "VANITY TRADING INC")).toBe("Vanity Trading Inc.");
    expect(companyDisplayName("", "JPA INTERNATIONAL, LLC")).toBe("JPA INTERNATIONAL, LLC");
    expect(companyDisplayName("JPA Duty Free", "   ")).toBe("JPA Duty Free");
  });
  it("sources: own site / social, registry, the owner's mail — nothing else is evidence for a legal name", () => {
    expect(["own_site", "own_social", "registry", "owner_mail", "tenant_page", "linkedin", "google_place", null].map(legalNameSourceOf))
      .toEqual(["own_site", "own_site", "registry", "mail", null, null, null, null]);
    expect(sameCompanyName("Jpa Duty-Free", "JPA DUTY FREE")).toBe(true);
  });
});

describe("redecideName — a found company name against both names", () => {
  const co = { archived: false, merged_into: null };
  it("the trade name or the legal name -> confirms; no legal name -> Apply fills it; a different legal name -> both shown", () => {
    // ROUND 175.3: the trade name written another way is rejected "same name, different spelling" (a registry's form is not).
    expect(redecideName("JPA DUTY FREE", "JPA Duty Free", null, co)).toMatchObject({ decision: "rejected", reason: "same name, different spelling" });
    expect(redecideName("Jpa International LLC", "JPA Duty Free", "JPA INTERNATIONAL, LLC", co).decision).toBe("applied");
    expect(redecideName("JPA INTERNATIONAL, LLC", "JPA Duty Free", null, co)).toMatchObject({ decision: "queued", reason: expect.stringMatching(/legal name beside the trade name/) });
    expect(redecideName("Other Corp", "JPA Duty Free", "JPA INTERNATIONAL, LLC", co).reason).toMatch(/legal name on file JPA INTERNATIONAL, LLC/);
  });
});

describe("updateCompanyDetails — the legal name is fill-blank", () => {
  const db = (cur: Record<string, unknown>, ran: string[]) => ({ query: async (sql: string) => {
    ran.push(sql);
    if (/^\s*SELECT phone, other_phones/.test(sql)) return { rows: [cur], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  } }) as never;
  it("a blank legal name is filled, with the owner as the source", async () => {
    const ran: string[] = [];
    await updateCompanyDetails(db({ legal_name: null }, ran), "u", "c1", { legal_name: "JPA INTERNATIONAL, LLC" });
    const upd = ran.find((s) => s.startsWith("UPDATE perfume.contact_companies"))!;
    expect(upd).toMatch(/legal_name = \$\d/); expect(upd).toMatch(/legal_name_source = \$\d/); expect(upd).not.toMatch(/\bname = \$/.source.replace("\\b", "[ ,]"));
  });
  it("a different legal name on file is refused (409 field_not_blank), and so is clearing it; the same name another way is no change", async () => {
    await expect(updateCompanyDetails(db({ legal_name: "JPA INTERNATIONAL, LLC" }, []), "u", "c1", { legal_name: "Other Corp" }))
      .rejects.toMatchObject({ code: "field_not_blank" });
    await expect(updateCompanyDetails(db({ legal_name: "JPA INTERNATIONAL, LLC" }, []), "u", "c1", { legal_name: null }))
      .rejects.toBeInstanceOf(CompanyDetailsError);
    const ran: string[] = [];
    expect(await updateCompanyDetails(db({ legal_name: "JPA INTERNATIONAL, LLC" }, ran), "u", "c1", { legal_name: "Jpa International LLC" })).toEqual({ changed: 0 });
    expect(ran.some((s) => s.startsWith("UPDATE"))).toBe(false);
  });
});

describe("engineFillBlank — company_name fills legal_name, never name", () => {
  const run = async (cand: Record<string, unknown>, onFile: string | null) => {
    const ran: Array<{ sql: string; params: unknown[] }> = [];
    const c = { query: async (sql: string, params: unknown[] = []) => {
      ran.push({ sql, params });
      const proof = ownPageProofAnswer(sql, "jpadutyfree.com"); if (proof) return proof;
      if (/FROM perfume\.research_candidates WHERE id = \$1::uuid FOR UPDATE/.test(sql)) return { rows: [{ id: "k1", company_id: "c1", kind: "company_name", value: "JPA INTERNATIONAL, LLC",
        score: 90, decision: "queued", found_by: ENGINE_ACTOR, source_url: "https://jpadutyfree.com/about", source_type: "own_site", ...cand }], rowCount: 1 };
      if (/SELECT legal_name AS on_file/.test(sql)) return { rows: [{ on_file: onFile }], rowCount: 1 };
      if (sql.startsWith("UPDATE perfume.contact_companies")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    } } as never;
    const out = await engineFillBlank(c, "u", "k1");
    return { out, ran };
  };
  it("a blank legal name is filled with its source; the trade name column is never in the statement", async () => {
    const { out, ran } = await run({}, null);
    expect(out).toMatchObject({ wrote: true, field: "legal_name", decision: "applied" });
    const upd = ran.find((r) => r.sql.startsWith("UPDATE perfume.contact_companies"))!;
    expect(upd.sql).toMatch(/SET legal_name = \$2, legal_name_source = \$3/);
    expect(upd.sql).not.toMatch(/SET name|, name =/);
    expect(upd.params).toEqual(["c1", "JPA INTERNATIONAL, LLC", "own_site"]);
  });
  it("a legal name on file is never replaced; a source that is not evidence is left to the owner", async () => {
    const a = await run({}, "Other Corp");
    expect(a.out).toMatchObject({ wrote: false, decision: "queued" });
    expect(a.ran.some((r) => r.sql.startsWith("UPDATE perfume.contact_companies"))).toBe(false);
    const b = await run({ source_type: "tenant_page" }, null);
    expect(b.out).toMatchObject({ wrote: false, decision: "queued" });
    expect(b.ran.some((r) => r.sql.startsWith("UPDATE perfume.contact_companies"))).toBe(false);
  });
});
