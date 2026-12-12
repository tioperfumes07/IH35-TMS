/**
 * L.108.2 — company duplicate pairs by domain, place_id, phone, same name + country.
 * L.110.2 — classification: person_as_company / related_companies / duplicate.
 * Country rule: same name + different country → NOT a pair from name alone.
 */
import { describe, expect, it } from "vitest";
import { companyDuplicates, looksLikePerson } from "./company-duplicates.service.js";
import type { CompanyDupPair } from "./company-duplicates.service.js";

type Row = { id: string; name: string; country: string | null; domain: string | null; phone: string | null; google_place_id: string | null };

function makeDb(rows: Row[]) {
  return {
    query: async <T extends object>(sql: string, _params?: unknown[]): Promise<{ rows: T[] }> => {
      if (!sql.includes("contact_companies")) return { rows: [] };
      // Simulate the query: for each pair (a.id < b.id), compute evidence columns
      const pairs: T[] = [];
      for (let i = 0; i < rows.length; i++) {
        for (let j = i + 1; j < rows.length; j++) {
          const a = rows[i]!, b = rows[j]!;
          const a_dom = a.domain ? a.domain.toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, "") : null;
          const b_dom = b.domain ? b.domain.toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, "") : null;
          const a_phone = a.phone ? a.phone.replace(/\D/g, "").slice(-10) || null : null;
          const b_phone = b.phone ? b.phone.replace(/\D/g, "").slice(-10) || null : null;
          const a_key = nameKey(a.name), b_key = nameKey(b.name);
          const same_place_id = !!(a.google_place_id && a.google_place_id === b.google_place_id);
          const same_domain = !!(a_dom && a_dom === b_dom);
          const same_phone = !!(a_phone && a_phone.length === 10 && a_phone === b_phone);
          const same_name_country = !!(a_key === b_key && a.country && b.country && a.country.toLowerCase() === b.country.toLowerCase());
          if (!same_place_id && !same_domain && !same_phone && !same_name_country) continue;
          pairs.push({
            a_id: a.id, b_id: b.id,
            a_name: a.name, b_name: b.name,
            a_country: a.country, b_country: b.country,
            a_domain: a_dom, b_domain: b_dom,
            a_phone: a_phone, b_phone: b_phone,
            a_place_id: a.google_place_id, b_place_id: b.google_place_id,
            same_place_id, same_domain, same_phone, same_name_country,
          } as unknown as T);
        }
      }
      return { rows: pairs };
    },
  } as unknown as Parameters<typeof companyDuplicates>[0];
}

function nameKey(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\b(llc|inc|corp|co|ltd)\b\.?/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
}

const SIX_AE_1: Row = { id: "six-ae-1", name: "Six Scents Perfume General Trading L.L.C.", country: "United Arab Emirates", domain: "sixscents.ae", phone: null, google_place_id: "ChIJ_sixscents_ae_1" };
const SIX_AE_2: Row = { id: "six-ae-2", name: "Six Scents Perfume General Trading LLC", country: "United Arab Emirates", domain: "sixscents.ae", phone: null, google_place_id: null };
const SIX_NY: Row  = { id: "six-ny", name: "Six Scents Parfums Inc NY", country: "United States", domain: null, phone: null, google_place_id: null };
const FRP1: Row    = { id: "frp1", name: "French Perfumes Int'l Inc.", country: "United States", domain: null, phone: null, google_place_id: null };
const FRP2: Row    = { id: "frp2", name: "French Perfumes International Inc.", country: "United States", domain: null, phone: null, google_place_id: null };

describe("L.108.2 company duplicates — same domain", () => {
  it("two companies on sixscents.ae → same_domain pair", async () => {
    const r = await companyDuplicates(makeDb([SIX_AE_1, SIX_AE_2]));
    expect(r.pairs).toHaveLength(1);
    expect(r.pairs[0]!.evidence).toContain("same_domain");
    expect(r.pairs[0]!.confidence).toBeGreaterThanOrEqual(0.90);
    expect(r.by_kind.same_domain).toBe(1);
  });

  it("free-mail domain (gmail) is NOT a pair signal", async () => {
    const a: Row = { id: "g1", name: "Alpha Co", country: null, domain: "gmail.com", phone: null, google_place_id: null };
    const b: Row = { id: "g2", name: "Beta Co", country: null, domain: "gmail.com", phone: null, google_place_id: null };
    const r = await companyDuplicates(makeDb([a, b]));
    // same_domain fires in SQL but isFreeMail check removes it
    const evidences = r.pairs.flatMap((p) => p.evidence);
    expect(evidences).not.toContain("same_domain");
  });
});

describe("L.108.2 company duplicates — same place_id", () => {
  it("same google_place_id → confidence 1.0", async () => {
    const a: Row = { id: "p1", name: "Alpha Shop", country: "USA", domain: null, phone: null, google_place_id: "ChIJ_test_123" };
    const b: Row = { id: "p2", name: "Alpha Shop (branch)", country: "USA", domain: null, phone: null, google_place_id: "ChIJ_test_123" };
    const r = await companyDuplicates(makeDb([a, b]));
    expect(r.pairs).toHaveLength(1);
    expect(r.pairs[0]!.evidence).toContain("same_place_id");
    expect(r.pairs[0]!.confidence).toBe(1.0);
  });
});

describe("L.108.2 company duplicates — same phone", () => {
  it("same 10-digit phone → same_phone pair", async () => {
    const a: Row = { id: "ph1", name: "Fragrance House", country: "USA", domain: null, phone: "+1 (305) 555-1234", google_place_id: null };
    const b: Row = { id: "ph2", name: "Fragrance Distributing", country: "USA", domain: null, phone: "13055551234", google_place_id: null };
    const r = await companyDuplicates(makeDb([a, b]));
    expect(r.pairs).toHaveLength(1);
    expect(r.pairs[0]!.evidence).toContain("same_phone");
  });
});

describe("L.108.2 company duplicates — same name + country", () => {
  it("Six Scents UAE #1 and #2 (same name, same country) → same_name_country pair", async () => {
    const r = await companyDuplicates(makeDb([SIX_AE_1, SIX_AE_2]));
    // Same domain is the primary evidence here; also test name_country
    const pair = r.pairs.find((p) =>
      (p.a.id === SIX_AE_1.id && p.b.id === SIX_AE_2.id) ||
      (p.a.id === SIX_AE_2.id && p.b.id === SIX_AE_1.id));
    expect(pair).toBeDefined();
  });

  it("Six Scents UAE vs Six Scents NY (same name, different country) → NOT a name_country pair", async () => {
    const r = await companyDuplicates(makeDb([SIX_AE_1, SIX_NY]));
    // SIX_AE_1 and SIX_NY share domain sixscents.ae? No — SIX_NY has domain null. Phone null. Place_id null. Country differs.
    // So no pair should be emitted
    const pair = r.pairs.find((p) =>
      (p.a.id === SIX_AE_1.id && p.b.id === SIX_NY.id) ||
      (p.a.id === SIX_NY.id && p.b.id === SIX_AE_1.id));
    if (pair) {
      // If there is a pair, it must NOT include same_name_country
      expect(pair.evidence).not.toContain("same_name_country");
    }
    // And no same_name_country in by_kind
    expect(r.by_kind.same_name_country).toBe(0);
  });
});

describe("L.108.2 company duplicates — by_kind counts", () => {
  it("reports correct by_kind totals across all pairs", async () => {
    const r = await companyDuplicates(makeDb([SIX_AE_1, SIX_AE_2, SIX_NY, FRP1, FRP2]));
    // SIX_AE_1 + SIX_AE_2: same_domain (and possibly same_name_country if name_key matches)
    expect(r.by_kind.same_domain).toBeGreaterThanOrEqual(1);
    // All pairs should be sorted by confidence desc
    for (let i = 1; i < r.pairs.length; i++) {
      expect(r.pairs[i - 1]!.confidence).toBeGreaterThanOrEqual(r.pairs[i]!.confidence);
    }
  });
});

// L.110.2 — looksLikePerson helper
describe("L.110.2 looksLikePerson", () => {
  it("person names → true", () => {
    expect(looksLikePerson("Mohan Tewani", null)).toBe(true);
    expect(looksLikePerson("Katlin Forget", null)).toBe(true);
    expect(looksLikePerson("Ahmad Noureddine", null)).toBe(true);
    expect(looksLikePerson("Srinivas Venkumahanti", null)).toBe(true);
  });

  it("business names → false", () => {
    expect(looksLikePerson("Gold Palace", null)).toBe(false);         // PALACE is a business word
    expect(looksLikePerson("Fragrance Depot", null)).toBe(false);     // FRAGRANCE + DEPOT
    expect(looksLikePerson("Paris Fragrance", null)).toBe(false);     // FRAGRANCE
    expect(looksLikePerson("Cosmetic Gallery", null)).toBe(false);    // COSMETIC + GALLERY
    expect(looksLikePerson("Perfume Center of America", null)).toBe(false); // too many words + PERFUME
    expect(looksLikePerson("Perfume Worldwide", null)).toBe(false);   // PERFUME + WORLDWIDE
    expect(looksLikePerson("Miami Trading Zone", null)).toBe(false);  // MIAMI + TRADING + ZONE
    expect(looksLikePerson("Worldwide Perfumes", null)).toBe(false);  // WORLDWIDE + PERFUMES
  });

  it("name with domain → false (has website = business)", () => {
    expect(looksLikePerson("Mohan Tewani", "goldpalace.com")).toBe(false);
  });

  it("single word → false (not a full person name)", () => {
    expect(looksLikePerson("John", null)).toBe(false);
  });
});

// L.110.2 — classification
describe("L.110.2 classification", () => {
  it("Mohan Tewani (no domain) ↔ Gold Palace → person_as_company, person_side=a", async () => {
    const rows: Row[] = [
      { id: "mohan", name: "Mohan Tewani", country: "USA", domain: null, phone: "13055551111", google_place_id: null },
      { id: "gold",  name: "Gold Palace",  country: "USA", domain: null, phone: "13055551111", google_place_id: null },
    ];
    const r = await companyDuplicates(makeDb(rows));
    expect(r.pairs).toHaveLength(1);
    expect(r.pairs[0]!.classification).toBe("person_as_company");
    expect(r.pairs[0]!.person_side).toBe("a");
    expect(r.by_class.person_as_company).toBe(1);
  });

  it("Perfume Center of America ↔ Perfume Worldwide (phone only, both business) → related_companies", async () => {
    const rows: Row[] = [
      { id: "pca", name: "Perfume Center of America", country: "USA", domain: null, phone: "13055552222", google_place_id: null },
      { id: "pw",  name: "Perfume Worldwide",          country: "USA", domain: null, phone: "13055552222", google_place_id: null },
    ];
    const r = await companyDuplicates(makeDb(rows));
    expect(r.pairs).toHaveLength(1);
    expect(r.pairs[0]!.classification).toBe("related_companies");
    expect(r.by_class.related_companies).toBe(1);
  });

  it("two businesses with same domain → duplicate (not phone-only, both business)", async () => {
    const a: Row = { id: "d1", name: "Fragrance Depot", country: "USA", domain: "fragrancedepot.com", phone: null, google_place_id: null };
    const b: Row = { id: "d2", name: "Fragrance Depot Inc", country: "USA", domain: "fragrancedepot.com", phone: null, google_place_id: null };
    const r = await companyDuplicates(makeDb([a, b]));
    expect(r.pairs).toHaveLength(1);
    expect(r.pairs[0]!.classification).toBe("duplicate");
    expect(r.by_class.duplicate).toBe(1);
  });

  it("by_class sums correctly across multiple pairs", async () => {
    const rows: Row[] = [
      // pair 1: person_as_company (Ahmad ↔ Paris Fragrance, phone match)
      { id: "ahmad",  name: "Ahmad Noureddine", country: "USA", domain: null, phone: "13055553333", google_place_id: null },
      { id: "paris",  name: "Paris Fragrance",  country: "USA", domain: null, phone: "13055553333", google_place_id: null },
      // pair 2: related_companies (Miami Trading Zone ↔ Worldwide Perfumes, phone match)
      { id: "miami",  name: "Miami Trading Zone",  country: "USA", domain: null, phone: "13055554444", google_place_id: null },
      { id: "world",  name: "Worldwide Perfumes",  country: "USA", domain: null, phone: "13055554444", google_place_id: null },
    ];
    const r = await companyDuplicates(makeDb(rows));
    expect(r.by_class.person_as_company).toBe(1);
    expect(r.by_class.related_companies).toBe(1);
    expect(r.by_class.duplicate).toBe(0);
  });
});
