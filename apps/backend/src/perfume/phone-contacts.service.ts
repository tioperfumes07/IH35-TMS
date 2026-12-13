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
import { contactLabel, suggestCompany, firstNamesOf, type SuggestCompany } from "./phone-suggest.js";
import { assignPhoneContacts } from "./company-people.service.js";
import { logEvent } from "./leads.events.js";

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
  // Owner 2026-11-29 17:53 CT ("un assign what you automatically assigned i told you, i need to confirm"): an import never assigns a
  // phone contact to anyone — the 274 the old auto-link stamped were wrong (a person assigned to himself, not to his company). The
  // owner assigns each one (Assign Tel Contact, or "Assign to company ID" in the Excel); the Recommended company only suggests.
  const linked = 0;
  // The same person twice in his phones is one phone contact (owner 2026-11-28 19:48 CT) — every import folds them.
  const duplicates = await mergeDuplicatePhoneContacts(c, uid);
  return { rows: res.rowCount ?? 0, inserted: res.rows.filter((x) => x.inserted).length, updated: res.rows.filter((x) => !x.inserted).length, linked, duplicates_merged: duplicates.removed };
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
export const assignSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), company_id: z.string().uuid(),
  title_id: z.string().uuid().nullable().optional(), division: z.string().trim().max(60).nullable().optional() });

/** Unassigned / assigned / deleted phone contacts, with the counts of each and of every section (the review tab's chips). */
type PhoneReviewRow = { id: string; name: string | null; company_text: string | null; phones: string[]; emails: string[]; country: string | null;
  assigned_company_id: string | null; assigned_company: string | null; archived_at: string | null; assigned_country: string | null;
  assigned_person: string | null; assigned_title: string | null; suggested_company_id?: string | null; suggested_company?: string | null; label?: string };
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
            pc.archived_at::text, pc.archive_reason, ac.country AS assigned_country, ap.name AS assigned_person, ap.title AS assigned_title
       FROM perfume.phone_contacts pc LEFT JOIN perfume.contact_companies ac ON ac.id = pc.assigned_company_id
       LEFT JOIN perfume.contact_people ap ON ap.id = pc.assigned_person_id
      WHERE ${w} ORDER BY pc.section NULLS LAST, pc.name NULLS LAST, pc.id LIMIT $${args.length + 1} OFFSET $${args.length + 2}`, [...args, f.limit, f.offset])).rows as PhoneReviewRow[];
  // Owner 2026-12-11 12:03 CT: suggest the company read from the name ("Cdmx-Franslux Rodrigo" → Franslux) and show
  // "Country-Company-Contact-Role" first. Suggestion only — nothing is assigned until the owner presses Assign.
  const open = rows.filter((r) => !r.assigned_company_id && !r.archived_at);
  const companies = open.length ? (await c.query<SuggestCompany>(
    `SELECT id::text, name, domain, country FROM perfume.contact_companies WHERE archived_at IS NULL AND merged_into_id IS NULL`)).rows : [];
  const firstNames = open.length ? firstNamesOf((await c.query<{ name: string | null; company: string | null }>(
    `SELECT p.name, co.name AS company FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND p.name IS NOT NULL`)).rows) : new Set<string>();
  for (const r of rows) {
    const s = !r.assigned_company_id && !r.archived_at ? suggestCompany(r, companies, firstNames) : null;
    r.suggested_company_id = s?.id ?? null;
    r.suggested_company = s?.name ?? null;
    r.label = r.assigned_company_id
      ? contactLabel(r.assigned_country ?? r.country, r.assigned_company, r.assigned_person ?? r.name, r.assigned_title)
      : contactLabel(s?.country ?? r.country, s?.name ?? r.company_text, r.name, null);
  }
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
/** L.178 (owner 12-13-2026 11:58 CT: "many of my cel contacts don't have a country code, USA or Mexico and you assigned one. Verify"):
 *  a phone contact's numbers set back to what his phone book has (the import / E.164 repair added +1 / +52 by guess). The numbers before
 *  are kept in the history row; nothing is deleted. */
export const setPhonesSchema = z.object({ phones: z.array(z.string().trim().min(3).max(40)).min(1).max(10), reason: z.string().trim().max(300) });
export async function setPhoneContactPhones(c: Q, uid: string, id: string, phones: string[], reason: string) {
  const before = (await c.query<{ phones: string[] }>(`SELECT phones FROM perfume.phone_contacts WHERE id = $1::uuid`, [id])).rows[0];
  if (!before) return { changed: false, not_found: true };
  const next = [...new Set(phones.map((p) => p.trim()))];
  if (JSON.stringify(next) === JSON.stringify(before.phones)) return { changed: false };
  await c.query(`UPDATE perfume.phone_contacts SET phones = $2::text[] WHERE id = $1::uuid`, [id, next]);
  await logEvent(c, uid, { entity: "phone_contact", entity_id: id, action: "phones_restored", detail: { before: before.phones, after: next, reason } });
  return { changed: true, before: before.phones, after: next };
}
export async function restorePhoneContacts(c: Q, ids: string[]) {
  const r = await c.query(`UPDATE perfume.phone_contacts SET archived_at = NULL, archived_by = NULL, archive_reason = NULL
                            WHERE id = ANY($1::uuid[]) AND archived_at IS NOT NULL`, [ids]);
  return { restored: r.rowCount ?? 0 };
}

/**
 * The same person entered twice in his phones (owner 2026-11-28 19:48 CT: "i saw a few that were duplicated … make sure in the entire
 * app that they are not duplicated, if so, merge"). Measured live 19:55 CT: 10 numbers sat on 28 live phone contacts — e.g. one
 * +52 81 8064 7161 on "Luis Gerardo Lopez", "Luis Lopez", "Sr Luis Gerardo Lopez Pulga Rio" and "Sr Luis López".
 * Two phone contacts are one person only when they share a number AND their names agree: the same name once titles (Sr, Lic, Ing …),
 * accents and punctuation are dropped, one name's words all inside the other's (two words or more), or one letter apart
 * ("Vinni" / "Vinnie Shabra"). People who only share an office line ("Max" / "M&r Distributors" / "Danny Benoliel") are left apart.
 * Two contacts already put on DIFFERENT companies are never merged. The one kept: the assigned one, then the one in more address books,
 * then more numbers, then the first imported. It takes every number, email and address book of the others; the others are deleted
 * (restorable) with the reason, so nothing is lost.
 */
const TITLES = new Set(["sr", "sra", "srta", "lic", "ing", "dr", "dra", "don", "dona", "mr", "mrs", "ms", "c"]);
export function phoneNameWords(name: string | null | undefined): string[] {
  return String(name ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/).filter((w) => w && !TITLES.has(w));
}
function oneApart(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
export function samePhoneName(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = phoneNameWords(a), y = phoneNameWords(b);
  if (!x.length || !y.length) return false;
  const jx = x.join(" "), jy = y.join(" ");
  if (jx === jy) return true;
  const [small, big] = x.length <= y.length ? [x, y] : [y, x];
  if (small.length >= 2 && small.every((w) => big.includes(w))) return true;
  return x.length === y.length && x.length >= 2 && jx.length >= 6 && oneApart(jx, jy);
}

type PcRow = { id: string; name: string | null; phones: string[]; phone_keys: string[]; emails: string[]; books: string | null;
  assigned_person_id: string | null; assigned_company_id: string | null; imported_at: string };
export async function mergeDuplicatePhoneContacts(c: Q, uid: string | null) {
  const rows = (await c.query<PcRow>(
    `SELECT id::text, name, phones, phone_keys, emails, books, assigned_person_id::text, assigned_company_id::text, imported_at::text
       FROM perfume.phone_contacts WHERE archived_at IS NULL AND cardinality(phone_keys) > 0 ORDER BY imported_at, id`)).rows;
  const byKey = new Map<string, PcRow[]>();
  for (const r of rows) for (const k of new Set(r.phone_keys)) if (k.length >= 10) byKey.set(k, [...(byKey.get(k) ?? []), r]);
  // Union-find over the pairs that are one person.
  const parent = new Map<string, string>(rows.map((r) => [r.id, r.id]));
  const find = (x: string): string => { const p = parent.get(x)!; if (p === x) return x; const r = find(p); parent.set(x, r); return r; };
  const company = new Map<string, string | null>(rows.map((r) => [r.id, r.assigned_company_id]));
  for (const g of byKey.values()) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
    const a = g[i]!, b = g[j]!;
    if (!samePhoneName(a.name, b.name)) continue;
    const ra = find(a.id), rb = find(b.id);
    if (ra === rb) continue;
    const ca = company.get(ra), cb = company.get(rb);
    if (ca && cb && ca !== cb) continue;
    parent.set(rb, ra); company.set(ra, ca ?? cb ?? null);
  }
  const groups = new Map<string, PcRow[]>();
  for (const r of rows) { const k = find(r.id); groups.set(k, [...(groups.get(k) ?? []), r]); }
  const books = (b: string | null) => (b ?? "").split(";").map((x) => x.trim()).filter(Boolean);
  const merged: Array<{ kept: string; name: string | null; gone: Array<string | null> }> = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const keep = [...g].sort((a, b) => Number(Boolean(b.assigned_company_id)) - Number(Boolean(a.assigned_company_id))
      || books(b.books).length - books(a.books).length || b.phones.length - a.phones.length || (a.imported_at < b.imported_at ? -1 : 1))[0]!;
    const rest = g.filter((x) => x.id !== keep.id);
    const phones: string[] = [];
    for (const p of [...keep.phones, ...rest.flatMap((x) => x.phones)]) {
      const k = p.replace(/\D/g, "").slice(-10);
      if (!phones.some((q) => q.replace(/\D/g, "").slice(-10) === k)) phones.push(p);
    }
    const emails = [...new Set([...keep.emails, ...rest.flatMap((x) => x.emails)].map((e) => e.toLowerCase()))];
    const allBooks = [...new Set([...books(keep.books), ...rest.flatMap((x) => books(x.books))])].join("; ") || null;
    const assigned = keep.assigned_company_id ? keep : rest.find((x) => x.assigned_company_id) ?? null;
    await c.query(`UPDATE perfume.phone_contacts SET phones = $2::text[], emails = $3::text[], books = $4,
                     assigned_person_id = coalesce(assigned_person_id, $5::uuid), assigned_company_id = coalesce(assigned_company_id, $6::uuid),
                     assigned_at = CASE WHEN assigned_company_id IS NULL AND $6::uuid IS NOT NULL THEN now() ELSE assigned_at END
                   WHERE id = $1::uuid`, [keep.id, phones, emails, allBooks, assigned?.assigned_person_id ?? null, assigned?.assigned_company_id ?? null]);
    await c.query(`UPDATE perfume.phone_contacts SET archived_at = now(), archived_by = $2::uuid, archive_reason = $3
                    WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`,
      [rest.map((x) => x.id), uid, `duplicate of "${keep.name ?? ""}" (same phone number, same person) — merged into it`]);
    merged.push({ kept: keep.id, name: keep.name, gone: rest.map((x) => x.name) });
  }
  return { groups: merged.length, removed: merged.reduce((s, m) => s + m.gone.length, 0), merged };
}

/* ---------------------------------------------------------------- L.105.2 strict assign */

export type StrictAssignResult = { assigned: number; merged: number; skipped: number };

/**
 * L.105.2 — assign the 115 unassigned phone cards that have a strict company match via
 * suggestCompany() (#30551/#30554 rules: company word 4+ letters, not a given name, word must
 * appear in the company directory). For each match: assignPhoneContacts() handles the join-or-create
 * logic (L.103.1d — same name at that company → join existing person; else new person).
 */
export async function strictAssignPhoneCards(c: Q, uid: string): Promise<StrictAssignResult> {
  const cards = (await c.query<{ id: string; name: string | null; company_text: string | null; emails: string[]; country: string | null }>(
    `SELECT id::text, name, company_text, coalesce(emails, '{}') AS emails, country
       FROM perfume.phone_contacts
      WHERE archived_at IS NULL AND assigned_person_id IS NULL
      ORDER BY name NULLS LAST`)).rows;

  if (cards.length === 0) return { assigned: 0, merged: 0, skipped: 0 };

  const companies = (await c.query<SuggestCompany>(
    `SELECT id::text, name, domain, country FROM perfume.contact_companies WHERE archived_at IS NULL AND merged_into_id IS NULL`)).rows;
  const firstNames = firstNamesOf((await c.query<{ name: string | null; company: string | null }>(
    `SELECT p.name, co.name AS company FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND co.archived_at IS NULL LIMIT 5000`)).rows);

  let assigned = 0, merged = 0, skipped = 0;
  for (const card of cards) {
    const suggestion = suggestCompany(card, companies, firstNames);
    if (!suggestion) { skipped++; continue; }
    const result = await assignPhoneContacts(c, uid, [card.id], suggestion.id);
    assigned += result.assigned;
    merged += result.merged;
    skipped += result.skipped;
  }
  return { assigned, merged, skipped };
}
