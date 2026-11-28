/**
 * PERFUME — phone contacts pick list (owner 2026-11-28 15:12 CT: "where are all the telephone numbers you got from my contacts in both
 * phones? … I need that filter, select from phone contacts"; "when assigning a contact to a company we should be able to have a filter
 * combobox search"). Migration 202617340100.
 *   · importPhoneContacts — the owner's TIO-Phone-Contacts.xlsx rows (name, company, phones, emails, country, section, why, address
 *     books); a re-import replaces by import_key, never duplicates.
 *   · contactPicker — ONE search box over (a) every person already on file (any company) and (b) the phone contacts, by name, company,
 *     email or any phone digits; filter by phone-book section; unassigned first.
 *   · markPhoneContactAssigned — after the person is created on the company (company-people.service addPerson), the phone contact is
 *     stamped with who it became.
 */
import type pg from "pg";
import { z } from "zod";

type Q = pg.PoolClient;

const cell = z.string().trim().max(500).nullable().optional();
export const phoneImportSchema = z.object({ rows: z.array(z.object({
  name: cell, company: cell, phones: z.array(z.string().trim().min(3).max(60)).max(20).default([]),
  emails: z.array(z.string().trim().toLowerCase().max(320)).max(20).default([]), country: cell, section: cell, why: cell, books: cell,
})).min(1).max(1000) });
export const pickerQuery = z.object({
  q: z.string().trim().max(120).optional(), section: z.string().trim().max(300).optional(),
  source: z.enum(["all", "people", "phone"]).optional(), limit: z.coerce.number().int().min(1).max(100).optional(),
});

const keyOf = (r: { name?: string | null; phones: string[]; emails: string[] }) =>
  [(r.name ?? "").trim().toLowerCase(), [...r.phones].map((p) => p.replace(/\D/g, "")).sort().join(","), [...r.emails].sort().join(",")].join("|");

export async function importPhoneContacts(c: Q, uid: string, rows: z.infer<typeof phoneImportSchema>["rows"]) {
  const data = rows.map((r) => ({ ...r, name: r.name?.trim() || null, import_key: keyOf({ name: r.name, phones: r.phones, emails: r.emails }) }))
    .filter((r) => r.name || r.phones.length || r.emails.length)
    // The same person can sit in two address-book groups: one row per import_key, or ON CONFLICT DO UPDATE refuses the batch
    // ("cannot affect row a second time") — measured on the owner's file 2026-11-28: 1,188 groups → 1,184 keys.
    .filter((r, i, all) => all.findIndex((x) => x.import_key === r.import_key) === i);
  const res = await c.query<{ inserted: boolean }>(
    `INSERT INTO perfume.phone_contacts (name, company_text, phones, emails, country, section, why, books, import_key, imported_by)
     SELECT x.name, x.company, coalesce(x.phones, '{}'), coalesce(x.emails, '{}'), x.country, x.section, x.why, x.books, x.import_key, $2::uuid
       FROM jsonb_to_recordset($1::jsonb) AS x(name text, company text, phones text[], emails text[], country text, section text, why text, books text, import_key text)
     ON CONFLICT (import_key) DO UPDATE SET company_text = EXCLUDED.company_text, country = EXCLUDED.country, section = EXCLUDED.section,
       why = EXCLUDED.why, books = EXCLUDED.books, imported_by = EXCLUDED.imported_by, imported_at = now()
     RETURNING (xmax = 0) AS inserted`, [JSON.stringify(data), uid]);
  // A phone number already on a person in the app is that person: stamp it assigned so the pick list never offers it twice.
  const linked = await linkKnownPhoneContacts(c);
  return { rows: res.rowCount ?? 0, inserted: res.rows.filter((x) => x.inserted).length, updated: res.rows.filter((x) => !x.inserted).length, linked };
}

export async function linkKnownPhoneContacts(c: Q) {
  const r = await c.query(
    `UPDATE perfume.phone_contacts pc SET assigned_person_id = m.person_id, assigned_company_id = m.company_id, assigned_at = now()
       FROM (SELECT DISTINCT ON (pc2.id) pc2.id, p.id AS person_id, p.company_id
               FROM perfume.phone_contacts pc2
               JOIN perfume.contact_people p ON p.phone_keys && pc2.phone_keys AND p.archived_at IS NULL
               JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL
              WHERE pc2.assigned_person_id IS NULL AND cardinality(pc2.phone_keys) > 0
              ORDER BY pc2.id, p.email_count DESC NULLS LAST, p.created_at) m
      WHERE pc.id = m.id`);
  return r.rowCount ?? 0;
}

export async function contactPicker(c: Q, q: z.infer<typeof pickerQuery>) {
  const limit = q.limit ?? 30;
  const text = (q.q ?? "").trim();
  const digits = text.replace(/\D/g, "");
  const like = `%${text.toLowerCase()}%`;
  const people = q.source === "phone" ? [] : (await c.query(
    `SELECT p.id::text, p.name, p.title, p.email, p.phones, co.id::text AS company_id, co.name AS company
       FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND co.archived_at IS NULL
        AND ($1 = '' OR lower(coalesce(p.name, '')) LIKE $2 OR lower(coalesce(p.email, '')) LIKE $2 OR lower(co.name) LIKE $2
             OR (length($3) >= 4 AND EXISTS (SELECT 1 FROM unnest(p.phones) ph WHERE regexp_replace(ph, '\\D', '', 'g') LIKE '%' || $3 || '%')))
      ORDER BY p.email_count DESC NULLS LAST, p.name NULLS LAST LIMIT $4`, [text, like, digits, limit])).rows;
  const phone = q.source === "people" ? [] : (await c.query(
    `SELECT pc.id::text, pc.name, pc.company_text, pc.phones, pc.emails, pc.country, pc.section, pc.books,
            pc.assigned_company_id::text AS assigned_company_id, ac.name AS assigned_company
       FROM perfume.phone_contacts pc LEFT JOIN perfume.contact_companies ac ON ac.id = pc.assigned_company_id
      WHERE ($1 = '' OR lower(coalesce(pc.name, '')) LIKE $2 OR lower(coalesce(pc.company_text, '')) LIKE $2
             OR EXISTS (SELECT 1 FROM unnest(pc.emails) e WHERE lower(e) LIKE $2)
             OR (length($3) >= 4 AND EXISTS (SELECT 1 FROM unnest(pc.phones) ph WHERE regexp_replace(ph, '\\D', '', 'g') LIKE '%' || $3 || '%')))
        AND ($5::text IS NULL OR pc.section = $5)
      ORDER BY (pc.assigned_person_id IS NOT NULL), pc.section NULLS LAST, pc.name NULLS LAST LIMIT $4`, [text, like, digits, limit, q.section ?? null])).rows;
  const sections = (await c.query<{ section: string | null; total: number; assigned: number }>(
    `SELECT section, count(*)::int AS total, count(assigned_person_id)::int AS assigned FROM perfume.phone_contacts GROUP BY 1 ORDER BY 1 NULLS LAST`)).rows;
  return { people, phone, sections };
}

export async function markPhoneContactAssigned(c: Q, uid: string, phoneContactId: string, personId: string, companyId: string) {
  await c.query(`UPDATE perfume.phone_contacts SET assigned_person_id = $2::uuid, assigned_company_id = $3::uuid, assigned_at = now(), assigned_by = $4::uuid
                  WHERE id = $1::uuid`, [phoneContactId, personId, companyId, uid]);
}
