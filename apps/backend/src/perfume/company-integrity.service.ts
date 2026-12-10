/**
 * PERFUME — K1–K7 company integrity checks (L.95.1, 2026-12-10, CC-1 by LEAD order).
 * Owner 2026-12-10 08:41 CT: "i need the same for the customers and vendors and emails and telephone contacts, the engines created to
 * perfect, fixed etc."
 *
 * K1 name_key unique           — no two live companies share a name_key
 * K2 domain unique             — no two live companies share a non-free-mail domain
 * K3 role agrees               — role matches business records (vendors / quotes / orders)
 * K4 merged → live target      — a merged company's merged_into_id points to a live (non-archived) company
 * K5 no people on dead company — no live person on an archived or merged company
 * K6 near-duplicate names      — same name_key after stripping legal suffixes (LLC/INC/CORP/S.A. DE C.V.)
 * K7 vendor ↔ company link     — every buy/sell vendor has a company_id; every vendor-role company has at least one buy/sell vendor
 */
import type pg from "pg";
import { isFreeMail } from "./free-mail.js";

type Q = Pick<pg.PoolClient, "query">;

export type IntegrityRow = {
  company_id: string;
  company_name: string;
  role: string | null;
  k1_dup_name_key: boolean;
  k2_dup_domain: boolean;
  k3_role_mismatch: string | null;
  k4_bad_merged_into: boolean;
  k5_people_on_dead: boolean;
  k6_near_dup: string | null;
  k7_vendor_no_company: boolean;
  k7_company_no_vendor: boolean;
  verdict: "PASS" | "WARN" | "FAIL";
};

export type IntegritySummary = {
  k1_dup_name_key: number;
  k2_dup_domain: number;
  k3_role_mismatch: number;
  k4_bad_merged_into: number;
  k5_people_on_dead: number;
  k6_near_dup: number;
  k7_vendor_no_company: number;
  k7_company_no_vendor: number;
  total: number;
  pass: number;
  warn: number;
  fail: number;
};

/** A live person sitting on an archived/merged company (K5 violation). */
export type K5PersonRow = {
  person_id: string;
  person_name: string | null;
  person_email: string | null;
  company_id: string;
  company_name: string;
};

/** A buy/sell vendor with no company_id (K7 vendor_no_company violation). */
export type K7VendorRow = {
  vendor_id: string;
  vendor_name: string | null;
};

/** Full result returned by runIntegrityChecks. */
export type IntegrityResult = {
  rows: IntegrityRow[];
  k5_people: K5PersonRow[];
  k7_vendors: K7VendorRow[];
};

/** Legal suffixes to strip for K6 near-duplicate detection (same as perfume.name_key() logic). */
const K6_STRIP = /\b(llc|inc|corp|co|ltd|s\.?a\.?\s+de\s+c\.?v\.?|s\.\s*de\s+r\.?l\.?\s+de\s+c\.?v\.?|sa\s+de\s+cv|sapi\s+de\s+cv|sociedad|limited|incorporat\w+|company|enterprises?|services?|group|intl|international|trading|wholesale|distributors?|imports?|exports?)\b/gi;

function k6Key(name: string): string {
  return name
    .toLowerCase()
    .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()'"]/g, " ")
    .replace(K6_STRIP, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Run K1–K7 integrity checks for all live companies. Returns IntegrityResult. */
export async function runIntegrityChecks(c: Q): Promise<IntegrityResult> {
  // Pre-compute duplicate name_key set
  const dupNameKeys = new Set<string>(
    (await c.query<{ name_key: string }>(
      `SELECT name_key FROM perfume.contact_companies
        WHERE archived_at IS NULL AND merged_into_id IS NULL AND name_key IS NOT NULL
        GROUP BY 1 HAVING count(*) > 1`
    )).rows.map((r) => r.name_key)
  );

  // Pre-compute duplicate domain set (non-free-mail)
  const dupDomainRows = (await c.query<{ domain: string }>(
    `SELECT domain FROM perfume.contact_companies
      WHERE archived_at IS NULL AND merged_into_id IS NULL AND domain IS NOT NULL
      GROUP BY 1 HAVING count(*) > 1`
  )).rows;
  const dupDomains = new Set<string>(
    dupDomainRows.filter((r) => !isFreeMail(r.domain)).map((r) => r.domain)
  );

  // Pre-compute K4: merged companies whose target is archived
  const badMergedIds = new Set<string>(
    (await c.query<{ id: string }>(
      `SELECT cc.id::text FROM perfume.contact_companies cc
        WHERE cc.archived_at IS NULL AND cc.merged_into_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM perfume.contact_companies t WHERE t.id = cc.merged_into_id AND t.archived_at IS NOT NULL)`
    )).rows.map((r) => r.id)
  );

  // K5 standalone: live people on archived/merged companies (not in the live-company loop — computed separately).
  const k5_people: K5PersonRow[] = (await c.query<{
    person_id: string; person_name: string | null; person_email: string | null;
    company_id: string; company_name: string;
  }>(
    `SELECT p.id::text AS person_id, p.name AS person_name, p.email AS person_email,
            p.company_id::text, cc.name AS company_name
       FROM perfume.contact_people p
       JOIN perfume.contact_companies cc ON cc.id = p.company_id
      WHERE p.archived_at IS NULL AND (cc.archived_at IS NOT NULL OR cc.merged_into_id IS NOT NULL)`
  )).rows;

  // K7a standalone: buy/sell vendors with no company_id (not in the live-company loop — computed separately).
  const k7_vendors: K7VendorRow[] = (await c.query<{ vendor_id: string; vendor_name: string | null }>(
    `SELECT v.id::text AS vendor_id, v.short_name AS vendor_name
       FROM perfume.vendors v
      WHERE v.archived_at IS NULL AND v.kind IN ('buy','sell') AND v.company_id IS NULL`
  )).rows;

  // Pre-compute K7b: company with vendor role but no linked buy/sell vendor (WARN, not FAIL)
  const companiesWithVendor = new Set<string>(
    (await c.query<{ company_id: string }>(
      `SELECT DISTINCT v.company_id::text
        FROM perfume.vendors v
        WHERE v.archived_at IS NULL AND v.kind IN ('buy','sell') AND v.company_id IS NOT NULL`
    )).rows.map((r) => r.company_id)
  );

  // Fetch all live companies with their K3 inputs
  const companies = (await c.query<{
    id: string; name: string; role: string | null; name_key: string | null; domain: string | null;
    has_vendor: boolean; has_customer: boolean; merged_into_id: string | null;
  }>(
    `SELECT cc.id::text, cc.name, cc.role, cc.name_key, cc.domain, cc.merged_into_id::text,
            EXISTS (SELECT 1 FROM perfume.vendors v WHERE v.company_id = cc.id AND v.archived_at IS NULL AND v.kind IN ('buy','sell')) AS has_vendor,
            (EXISTS (SELECT 1 FROM perfume.quotes q WHERE q.company_id = cc.id)
              OR EXISTS (SELECT 1 FROM perfume.sales_orders o WHERE o.company_id = cc.id)) AS has_customer
       FROM perfume.contact_companies cc
      WHERE cc.archived_at IS NULL AND cc.merged_into_id IS NULL
      ORDER BY cc.name`
  )).rows;

  // Build K6 near-dup index
  const k6Map = new Map<string, string[]>();
  for (const co of companies) {
    const k = k6Key(co.name);
    if (!k) continue;
    const arr = k6Map.get(k) ?? [];
    arr.push(co.id);
    k6Map.set(k, arr);
  }

  const rows: IntegrityRow[] = [];
  for (const co of companies) {
    const k1 = co.name_key ? dupNameKeys.has(co.name_key) : false;
    const k2 = co.domain && !isFreeMail(co.domain) ? dupDomains.has(co.domain) : false;

    // K3: role mismatch
    let k3: string | null = null;
    const role = co.role;
    if (co.has_vendor && co.has_customer && role !== "both") {
      k3 = `has price-lists and sales but role=${role ?? "none"}`;
    } else if (co.has_vendor && !co.has_customer && role === "customer") {
      k3 = "has price-lists but role=customer";
    } else if (!co.has_vendor && co.has_customer && role === "vendor") {
      k3 = "has sales/quotes but role=vendor";
    }

    const k4 = badMergedIds.has(co.id);
    // K5 and K7vendor_no_company are standalone (not per live-company row); always false here.
    const k5 = false;
    const k7vendorNoCompany = false;

    // K6 near-dup: same k6Key but different id
    const k6Key_ = k6Key(co.name);
    const k6Peers = k6Key_ ? (k6Map.get(k6Key_) ?? []).filter((id) => id !== co.id) : [];
    const k6 = k6Peers.length > 0 ? `near-dup of ${k6Peers.length} other(s)` : null;

    // K7b: company with vendor role but no linked buy/sell vendor → WARN (not FAIL; a contact company
    // may be a known supplier we contact but have no formal price list from).
    const k7companyNoVendor = (role === "vendor" || role === "both") && !companiesWithVendor.has(co.id);

    // Verdict: FAIL on K1/K2/K4; WARN on K3/K6/K7b
    const isFail = k1 || k2 || k4;
    const isWarn = !isFail && Boolean(k3 || k6 || k7companyNoVendor);
    const verdict: "PASS" | "WARN" | "FAIL" = isFail ? "FAIL" : isWarn ? "WARN" : "PASS";

    rows.push({
      company_id: co.id, company_name: co.name, role,
      k1_dup_name_key: k1, k2_dup_domain: k2, k3_role_mismatch: k3,
      k4_bad_merged_into: k4, k5_people_on_dead: k5, k6_near_dup: k6,
      k7_vendor_no_company: k7vendorNoCompany, k7_company_no_vendor: k7companyNoVendor,
      verdict,
    });
  }
  return { rows, k5_people, k7_vendors };
}

export function summarize(result: IntegrityResult): IntegritySummary {
  const { rows, k5_people, k7_vendors } = result;
  const s: IntegritySummary = { k1_dup_name_key: 0, k2_dup_domain: 0, k3_role_mismatch: 0, k4_bad_merged_into: 0,
    k5_people_on_dead: k5_people.length, k6_near_dup: 0, k7_vendor_no_company: k7_vendors.length, k7_company_no_vendor: 0,
    total: rows.length, pass: 0, warn: 0, fail: 0 };
  for (const r of rows) {
    if (r.k1_dup_name_key) s.k1_dup_name_key++;
    if (r.k2_dup_domain) s.k2_dup_domain++;
    if (r.k3_role_mismatch) s.k3_role_mismatch++;
    if (r.k4_bad_merged_into) s.k4_bad_merged_into++;
    if (r.k6_near_dup) s.k6_near_dup++;
    if (r.k7_company_no_vendor) s.k7_company_no_vendor++;
    if (r.verdict === "PASS") s.pass++;
    else if (r.verdict === "WARN") s.warn++;
    else s.fail++;
  }
  return s;
}

/** K5 repair: archive every live person whose company is archived or merged. Returns count. */
export async function repairK5(c: Q, uid: string): Promise<{ archived_people: number }> {
  const r = await c.query<{ id: string; company_id: string; name: string | null; email: string | null }>(
    `UPDATE perfume.contact_people SET archived_at = now(), updated_at = now()
      WHERE archived_at IS NULL
        AND company_id IN (SELECT id FROM perfume.contact_companies WHERE archived_at IS NOT NULL OR merged_into_id IS NOT NULL)
     RETURNING id::text, company_id::text, name, email`
  );
  if (r.rows.length) {
    await c.query(
      `INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by)
       SELECT 'person', x.id::uuid, x.company_id::uuid, 'person_removed',
              jsonb_build_object('name', x.name, 'email', x.email, 'reason', 'K5 repair: company is archived/merged'), $1::uuid
       FROM unnest($2::text[], $3::text[]) AS x(id, company_id)`,
      [uid, r.rows.map((x) => x.id), r.rows.map((x) => x.company_id)]
    );
  }
  return { archived_people: r.rows.length };
}

/** K7 repair: create a company for a named vendor and link it. Returns the new company id. */
export async function repairK7LinkVendor(c: Q, uid: string, vendorId: string, companyName: string): Promise<{ company_id: string }> {
  const existing = (await c.query<{ id: string }>(
    `SELECT id::text FROM perfume.contact_companies WHERE archived_at IS NULL AND merged_into_id IS NULL AND name_key = perfume.name_key($1) LIMIT 1`,
    [companyName]
  )).rows[0];
  let companyId: string;
  if (existing) {
    companyId = existing.id;
  } else {
    const r = (await c.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role, created_by) VALUES ($1, 'integrity_repair', 'vendor', $2::uuid) RETURNING id::text`,
      [companyName, uid]
    )).rows[0]!;
    companyId = r.id;
    await c.query(
      `INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by)
       VALUES ('company', $1::uuid, $1::uuid, 'created', '{"how":"K7 repair: created for unlinked vendor"}'::jsonb, $2::uuid)`,
      [companyId, uid]
    );
  }
  await c.query(`UPDATE perfume.vendors SET company_id = $2::uuid, updated_at = now() WHERE id = $1::uuid AND archived_at IS NULL`, [vendorId, companyId]);
  await c.query(
    `INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by)
     VALUES ('company', $1::uuid, $1::uuid, 'vendor_linked', jsonb_build_object('vendor_id', $2), $3::uuid)`,
    [companyId, vendorId, uid]
  );
  return { company_id: companyId };
}
