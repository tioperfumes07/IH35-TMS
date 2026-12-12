/**
 * L.108.2 — duplicate companies by domain, place_id, phone, or same name + country.
 * L.110.2 — adds classification: person_as_company / related_companies / duplicate.
 * Country rule: same name in different countries = different companies unless domain or phone also match.
 * Never deletes; Lead applies confirmed pairs via existing merge-one route.
 */
import type pg from "pg";
import { isFreeMail } from "./free-mail.js";

type Q = Pick<pg.PoolClient, "query">;

export type DupClassification = "person_as_company" | "related_companies" | "duplicate";

export interface CompanyDupPair {
  a: CompanyRef;
  b: CompanyRef;
  evidence: EvidenceKind[];
  confidence: number;
  /** L.110.2: semantic class of this pair. */
  classification: DupClassification;
  /** L.110.2: which side looks like a person (only set when classification = person_as_company). */
  person_side?: "a" | "b";
}
interface CompanyRef { id: string; name: string; country: string | null; domain: string | null; phone: string | null; google_place_id: string | null }
export type EvidenceKind = "same_place_id" | "same_domain" | "same_phone" | "same_name_country";

export interface CompanyDupResult {
  pairs: CompanyDupPair[];
  by_kind: Record<EvidenceKind, number>;
  by_class: Record<DupClassification, number>;
}

/** Words that strongly indicate a business entity rather than a human name. */
const BUSINESS_WORDS = new Set([
  "INC", "LLC", "CO", "LTD", "CORP", "CORPORATION", "GROUP", "INTERNATIONAL", "GLOBAL",
  "TRADING", "TRADE", "DISTRIBUTION", "DISTRIBUTOR", "IMPORT", "EXPORT", "SUPPLY", "SUPPLIER",
  "SALES", "STORE", "SHOP", "CENTER", "CENTRE", "MARKET", "MARKETPLACE",
  "PERFUME", "PERFUMES", "PERFUMERIA", "FRAGRANCE", "FRAGRANCES",
  "COSMETIC", "COSMETICS", "BEAUTY", "SCENT", "SCENTS",
  "PALACE", "DEPOT", "GALLERY", "WORLDWIDE", "ZONE", "WORLD", "UNIVERSAL",
  "PHARMACY", "ENTERPRISE", "ENTERPRISES", "COMPANY", "INDUSTRIES", "INDUSTRY",
  "BRAND", "BRANDS", "PRODUCTS", "SERVICES", "SOLUTIONS",
  "AMERICA", "AMERICAS", "USA", "CANADA", "MEXICO",
  "MIAMI", "DALLAS", "HOUSTON", "LAREDO", "CHICAGO", "NEW",
]);

/**
 * Returns true if the name looks like a human person's name (not a business name).
 * Heuristic: 2–3 words, no domain, no business-indicator words.
 * L.110.2 examples: Mohan Tewani, Katlin Forget, Ahmad Noureddine, Srinivas Venkumahanti → true.
 *                   Gold Palace, Fragrance Depot, Paris Fragrance, Perfume Center of America → false.
 */
export function looksLikePerson(name: string, domain: string | null): boolean {
  if (domain) return false; // has a website → almost certainly a business
  const words = name.trim().toUpperCase().split(/\s+/);
  if (words.length < 2 || words.length > 3) return false;
  if (words.some((w) => BUSINESS_WORDS.has(w))) return false;
  if (words.some((w) => w.length < 2)) return false;
  return true;
}

export async function companyDuplicates(c: Q): Promise<CompanyDupResult> {
  const rows = await c.query<{
    a_id: string; b_id: string;
    a_name: string; b_name: string;
    a_country: string | null; b_country: string | null;
    a_domain: string | null; b_domain: string | null;
    a_phone: string | null; b_phone: string | null;
    a_place_id: string | null; b_place_id: string | null;
    same_place_id: boolean; same_domain: boolean; same_phone: boolean; same_name_country: boolean;
  }>(
    `WITH cc AS (
       SELECT id, name, country,
              nullif(lower(regexp_replace(coalesce(domain, ''), '^(https?://)?(www\\.)?', '')), '') AS dom,
              nullif(right(regexp_replace(coalesce(phone, ''), '\\D', '', 'g'), 10), '') AS phone10,
              google_place_id,
              name_key
         FROM perfume.contact_companies WHERE archived_at IS NULL AND coalesce(name_key, '') <> '')
     SELECT
       a.id::text AS a_id, b.id::text AS b_id,
       a.name AS a_name, b.name AS b_name,
       a.country AS a_country, b.country AS b_country,
       a.dom AS a_domain, b.dom AS b_domain,
       a.phone10 AS a_phone, b.phone10 AS b_phone,
       a.google_place_id AS a_place_id, b.google_place_id AS b_place_id,
       (a.google_place_id IS NOT NULL AND a.google_place_id = b.google_place_id) AS same_place_id,
       (a.dom IS NOT NULL AND a.dom = b.dom) AS same_domain,
       (a.phone10 IS NOT NULL AND length(a.phone10) = 10 AND a.phone10 = b.phone10) AS same_phone,
       (a.name_key = b.name_key AND a.country IS NOT NULL AND b.country IS NOT NULL
          AND lower(a.country) = lower(b.country)) AS same_name_country
       FROM cc a JOIN cc b ON a.id < b.id
      WHERE
        (a.google_place_id IS NOT NULL AND a.google_place_id = b.google_place_id)
        OR (a.dom IS NOT NULL AND a.dom = b.dom)
        OR (a.phone10 IS NOT NULL AND length(a.phone10) = 10 AND a.phone10 = b.phone10)
        OR (a.name_key = b.name_key AND a.country IS NOT NULL AND b.country IS NOT NULL AND lower(a.country) = lower(b.country))`);

  const pairs: CompanyDupPair[] = [];
  for (const r of rows.rows) {
    const evidence: EvidenceKind[] = [];
    if (r.same_place_id) evidence.push("same_place_id");
    // Skip free-mail domain matches
    if (r.same_domain && r.a_domain && !isFreeMail(r.a_domain)) evidence.push("same_domain");
    if (r.same_phone) evidence.push("same_phone");
    if (r.same_name_country) evidence.push("same_name_country");
    if (!evidence.length) continue;

    // Confidence scoring
    let conf = 0;
    if (evidence.includes("same_place_id")) conf = Math.max(conf, 1.0);
    if (evidence.includes("same_domain")) conf = Math.max(conf, 0.90);
    if (evidence.includes("same_phone")) conf = Math.max(conf, 0.85);
    if (evidence.includes("same_name_country")) conf = Math.max(conf, 0.80);
    // Multi-signal boost
    if (evidence.length >= 2) conf = Math.min(1.0, conf + 0.05);

    // L.110.2 classification
    const aPersonLike = looksLikePerson(r.a_name, r.a_domain);
    const bPersonLike = looksLikePerson(r.b_name, r.b_domain);
    let classification: DupClassification;
    let person_side: "a" | "b" | undefined;
    if (aPersonLike && !bPersonLike) { classification = "person_as_company"; person_side = "a"; }
    else if (bPersonLike && !aPersonLike) { classification = "person_as_company"; person_side = "b"; }
    else if (!aPersonLike && !bPersonLike && evidence.length === 1 && evidence[0] === "same_phone") {
      // Two businesses sharing only a phone → related companies (sister companies, shared line)
      classification = "related_companies";
    }
    else { classification = "duplicate"; }

    pairs.push({
      a: { id: r.a_id, name: r.a_name, country: r.a_country, domain: r.a_domain, phone: r.a_phone, google_place_id: r.a_place_id },
      b: { id: r.b_id, name: r.b_name, country: r.b_country, domain: r.b_domain, phone: r.b_phone, google_place_id: r.b_place_id },
      evidence,
      confidence: Math.round(conf * 100) / 100,
      classification,
      ...(person_side ? { person_side } : {}),
    });
  }

  // Sort by confidence desc
  pairs.sort((a, b) => b.confidence - a.confidence);

  const by_kind: Record<EvidenceKind, number> = { same_place_id: 0, same_domain: 0, same_phone: 0, same_name_country: 0 };
  for (const p of pairs) for (const e of p.evidence) by_kind[e]++;

  const by_class: Record<DupClassification, number> = { person_as_company: 0, related_companies: 0, duplicate: 0 };
  for (const p of pairs) by_class[p.classification]++;

  return { pairs, by_kind, by_class };
}
