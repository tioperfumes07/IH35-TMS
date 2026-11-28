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
    `SELECT p.id::text, p.name, p.title, p.email, p.phones, co.id::text AS company_id, co.name AS company, (co.approved_at IS NULL) AS in_leads
       FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND co.archived_at IS NULL
        AND ($1 = '' OR lower(coalesce(p.name, '')) LIKE $2 OR lower(coalesce(p.email, '')) LIKE $2 OR lower(co.name) LIKE $2
             OR (length($3) >= 4 AND EXISTS (SELECT 1 FROM unnest(p.phones) ph WHERE regexp_replace(ph, '\\D', '', 'g') LIKE '%' || $3 || '%')))
      ORDER BY p.email_count DESC NULLS LAST, p.name NULLS LAST LIMIT $4`, [text, like, digits, limit])).rows;
  const phone = q.source === "people" ? [] : (await c.query(
    `SELECT pc.id::text, pc.name, pc.company_text, pc.phones, pc.emails, pc.country, pc.section, pc.books,
            pc.assigned_company_id::text AS assigned_company_id, ac.name AS assigned_company
       FROM perfume.phone_contacts pc LEFT JOIN perfume.contact_companies ac ON ac.id = pc.assigned_company_id
      WHERE pc.archived_at IS NULL AND ($1 = '' OR lower(coalesce(pc.name, '')) LIKE $2 OR lower(coalesce(pc.company_text, '')) LIKE $2
             OR EXISTS (SELECT 1 FROM unnest(pc.emails) e WHERE lower(e) LIKE $2)
             OR (length($3) >= 4 AND EXISTS (SELECT 1 FROM unnest(pc.phones) ph WHERE regexp_replace(ph, '\\D', '', 'g') LIKE '%' || $3 || '%')))
        AND ($5::text IS NULL OR pc.section = $5)
      ORDER BY (pc.assigned_person_id IS NOT NULL), pc.section NULLS LAST, pc.name NULLS LAST LIMIT $4`, [text, like, digits, limit, q.section ?? null])).rows;
  const sections = (await c.query<{ section: string | null; total: number; assigned: number }>(
    `SELECT section, count(*)::int AS total, count(assigned_person_id)::int AS assigned FROM perfume.phone_contacts WHERE archived_at IS NULL GROUP BY 1 ORDER BY 1 NULLS LAST`)).rows;
  return { people, phone, sections };
}

export async function markPhoneContactAssigned(c: Q, uid: string, phoneContactId: string, personId: string, companyId: string) {
  await c.query(`UPDATE perfume.phone_contacts SET assigned_person_id = $2::uuid, assigned_company_id = $3::uuid, assigned_at = now(), assigned_by = $4::uuid
                  WHERE id = $1::uuid`, [phoneContactId, personId, companyId, uid]);
}

/* ---------------------------------------------------------------- review tab (owner 2026-11-28 17:24 CT, migration 202617360100) */

export const reviewQuery = z.object({
  status: z.enum(["unassigned", "assigned", "deleted"]).default("unassigned"),
  q: z.string().trim().max(120).optional(), section: z.string().trim().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200), offset: z.coerce.number().int().min(0).default(0),
});
export const idsSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(2000), reason: z.string().trim().max(300).optional() });
export const assignSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), company_id: z.string().uuid() });

/** Unassigned / assigned / deleted phone contacts, with the counts of each and of every section (the review tab's chips). */
export async function reviewPhoneContacts(c: Q, f: z.infer<typeof reviewQuery>) {
  const where = [f.status === "deleted" ? "pc.archived_at IS NOT NULL" : "pc.archived_at IS NULL"];
  if (f.status === "unassigned") where.push("pc.assigned_person_id IS NULL");
  if (f.status === "assigned") where.push("pc.assigned_person_id IS NOT NULL");
  const args: unknown[] = [];
  if (f.section) { args.push(f.section); where.push(`pc.section = $${args.length}`); }
  const text = (f.q ?? "").trim();
  if (text) {
    args.push(`%${text.toLowerCase()}%`, text.replace(/\D/g, ""));
    const a = args.length - 1, d = args.length;
    where.push(`(lower(coalesce(pc.name, '')) LIKE $${a} OR lower(coalesce(pc.company_text, '')) LIKE $${a}
      OR EXISTS (SELECT 1 FROM unnest(pc.emails) e WHERE lower(e) LIKE $${a})
      OR (length($${d}) >= 4 AND EXISTS (SELECT 1 FROM unnest(pc.phones) ph WHERE regexp_replace(ph, '\\D', '', 'g') LIKE '%' || $${d} || '%')))`);
  }
  const w = where.join(" AND ");
  const total = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM perfume.phone_contacts pc WHERE ${w}`, args)).rows[0]?.n ?? 0;
  const rows = (await c.query(
    `SELECT pc.id::text, pc.name, pc.company_text, pc.phones, pc.emails, pc.country, pc.section, pc.books, pc.why,
            pc.assigned_company_id::text AS assigned_company_id, ac.name AS assigned_company, pc.assigned_at::text,
            pc.archived_at::text, pc.archive_reason
       FROM perfume.phone_contacts pc LEFT JOIN perfume.contact_companies ac ON ac.id = pc.assigned_company_id
      WHERE ${w} ORDER BY pc.section NULLS LAST, pc.name NULLS LAST, pc.id LIMIT ${f.limit} OFFSET ${f.offset}`, args)).rows;
  const counts = (await c.query<{ unassigned: number; assigned: number; deleted: number }>(
    `SELECT count(*) FILTER (WHERE archived_at IS NULL AND assigned_person_id IS NULL)::int AS unassigned,
            count(*) FILTER (WHERE archived_at IS NULL AND assigned_person_id IS NOT NULL)::int AS assigned,
            count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS deleted
       FROM perfume.phone_contacts`)).rows[0]!;
  const sections = (await c.query<{ section: string | null; n: number }>(
    `SELECT section, count(*)::int AS n FROM perfume.phone_contacts pc WHERE ${f.status === "deleted" ? "archived_at IS NOT NULL" : `archived_at IS NULL${f.status === "unassigned" ? " AND assigned_person_id IS NULL" : f.status === "assigned" ? " AND assigned_person_id IS NOT NULL" : ""}`}
      GROUP BY 1 ORDER BY 2 DESC`)).rows;
  return { total, rows, counts, sections };
}

/** Delete = archive (never removed); one lead_events-free audit lives on the row itself (who, when, why). */
export async function archivePhoneContacts(c: Q, uid: string, ids: string[], reason?: string) {
  const r = await c.query(`UPDATE perfume.phone_contacts SET archived_at = now(), archived_by = $2::uuid, archive_reason = $3
                            WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`, [ids, uid, reason ?? null]);
  return { deleted: r.rowCount ?? 0 };
}
export async function restorePhoneContacts(c: Q, ids: string[]) {
  const r = await c.query(`UPDATE perfume.phone_contacts SET archived_at = NULL, archived_by = NULL, archive_reason = NULL
                            WHERE id = ANY($1::uuid[]) AND archived_at IS NOT NULL`, [ids]);
  return { restored: r.rowCount ?? 0 };
}
