/**
 * PERFUME — unassigned lead suggestions (L.53). Owner 2026-11-28 21:13 CT:
 * "when creating a new contact and typing name … i create a contact, jorge, then it should begin
 * showing those jorges that are not assigned in leads yet."
 *
 * GET /api/v1/perfume/contacts/unassigned-suggest?field=name|email|phone&q=...&limit=20
 * Owner only. Three sources:
 *   (a) phone_contacts not yet assigned to a company
 *   (b) leaked / email-origin people whose company is still a lead (approved_at IS NULL)
 *   (c) "no company name" records (co.name LIKE '%@%')
 */
import type pg from "pg";
import { z } from "zod";

export const unassignedSuggestQuery = z.object({
  field: z.enum(["name", "email", "phone"]),
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export type UnassignedSuggestRow = {
  source: "Tel contact" | "Lead" | "No company name";
  /** Tel contact: the phone card id. Lead / No company name: the PERSON id (assigning it moves the person, or merges an email-only record whole). */
  id: string;
  name: string | null;
  emails: string[];
  phones: string[];
  lead_company_id: string | null;
  lead_company_name: string | null;
};

export async function unassignedSuggest(
  c: pg.PoolClient,
  field: "name" | "email" | "phone",
  q: string,
  limit: number,
): Promise<UnassignedSuggestRow[]> {
  const prefix = q.toLowerCase().normalize("NFC");
  // digits-only for phone match
  const digits = prefix.replace(/\D/g, "");

  const rows: UnassignedSuggestRow[] = [];

  // (a) phone contacts not assigned
  if (field === "name" || field === "email" || field === "phone") {
    let col: string;
    let val: string;
    if (field === "name") {
      col = `lower(coalesce(pc.name, ''))`;
      val = prefix;
    } else if (field === "email") {
      col = `lower(e.email)`;
      val = prefix;
    } else {
      col = `regexp_replace(ph.phone, '\\D', '', 'g')`;
      val = digits;
    }
    if (val.length > 0) {
      const src = field === "name"
        ? `SELECT pc.id::text, pc.name, pc.emails, pc.phones
             FROM perfume.phone_contacts pc
            WHERE pc.assigned_company_id IS NULL AND pc.archived_at IS NULL
              AND ${col} LIKE $1 || '%'
            LIMIT $2`
        : field === "email"
        ? `SELECT DISTINCT pc.id::text, pc.name, pc.emails, pc.phones
             FROM perfume.phone_contacts pc
             CROSS JOIN LATERAL unnest(pc.emails) AS e(email)
            WHERE pc.assigned_company_id IS NULL AND pc.archived_at IS NULL
              AND lower(e.email) LIKE $1 || '%'
            LIMIT $2`
        : `SELECT DISTINCT pc.id::text, pc.name, pc.emails, pc.phones
             FROM perfume.phone_contacts pc
             CROSS JOIN LATERAL unnest(pc.phones) AS ph(phone)
            WHERE pc.assigned_company_id IS NULL AND pc.archived_at IS NULL
              AND regexp_replace(ph.phone, '\\D', '', 'g') LIKE $1 || '%'
            LIMIT $2`;
      const r = await c.query<{ id: string; name: string | null; emails: string[]; phones: string[] }>(src, [val, limit]);
      for (const row of r.rows) {
        rows.push({ source: "Tel contact", id: row.id, name: row.name, emails: row.emails ?? [], phones: row.phones ?? [], lead_company_id: null, lead_company_name: null });
      }
    }
  }

  // (b) lead people (company still unapproved)
  if (field === "name" || field === "email") {
    const val = field === "name" ? prefix : prefix;
    const src = field === "name"
      ? `SELECT p.id::text, p.name, ARRAY[p.email]::text[] AS emails, p.phones, co.id::text AS cid, co.name AS cname
           FROM perfume.contact_people p
           JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL AND co.approved_at IS NULL AND co.name NOT LIKE '%@%'
          WHERE p.archived_at IS NULL AND lower(coalesce(p.name, '')) LIKE $1 || '%'
         LIMIT $2`
      : `SELECT p.id::text, p.name, ARRAY[p.email]::text[] AS emails, p.phones, co.id::text AS cid, co.name AS cname
           FROM perfume.contact_people p
           JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL AND co.approved_at IS NULL AND co.name NOT LIKE '%@%'
          WHERE p.archived_at IS NULL AND lower(coalesce(p.email, '')) LIKE $1 || '%'
         LIMIT $2`;
    const r = await c.query<{ id: string; name: string | null; emails: string[]; phones: string[]; cid: string; cname: string }>(src, [val, limit]);
    for (const row of r.rows) {
      rows.push({ source: "Lead", id: row.id, name: row.name, emails: (row.emails ?? []).filter(Boolean), phones: row.phones ?? [], lead_company_id: row.cid, lead_company_name: row.cname });
    }
  }

  // (c) no-company-name records (co.name LIKE '%@%')
  if (field === "name" || field === "email") {
    const val = field === "name" ? prefix : prefix;
    const src = field === "name"
      ? `SELECT p.id::text, co.id::text AS cid, co.name, p.email, p.phones
           FROM perfume.contact_companies co
           JOIN LATERAL (SELECT id, email, phones FROM perfume.contact_people x WHERE x.company_id = co.id AND x.archived_at IS NULL ORDER BY x.created_at LIMIT 1) p ON true
          WHERE co.archived_at IS NULL AND co.name LIKE '%@%'
            AND lower(co.name) LIKE $1 || '%'
         LIMIT $2`
      : `SELECT p.id::text, co.id::text AS cid, co.name, p.email, p.phones
           FROM perfume.contact_companies co
           JOIN LATERAL (SELECT id, email, phones FROM perfume.contact_people x WHERE x.company_id = co.id AND x.archived_at IS NULL ORDER BY x.created_at LIMIT 1) p ON true
          WHERE co.archived_at IS NULL AND co.name LIKE '%@%'
            AND lower(coalesce(p.email, co.name)) LIKE $1 || '%'
         LIMIT $2`;
    const r = await c.query<{ id: string; cid: string; name: string | null; email: string | null; phones: string[] }>(src, [val, limit]);
    for (const row of r.rows) {
      rows.push({ source: "No company name", id: row.id, name: row.name, emails: row.email ? [row.email] : [], phones: row.phones ?? [], lead_company_id: row.cid, lead_company_name: row.name });
    }
  }

  // dedupe + cap
  const seen = new Set<string>();
  const out: UnassignedSuggestRow[] = [];
  for (const r of rows) {
    const k = `${r.source}:${r.id}`;
    if (!seen.has(k)) { seen.add(k); out.push(r); }
    if (out.length >= limit) break;
  }
  return out;
}
