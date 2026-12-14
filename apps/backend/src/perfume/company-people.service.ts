/**
 * PERFUME — the people of one company (owner 2026-11-28 14:05 CT: "PEOPLES NAMES SHOULD BE ABLE TO BE ADDED TO A COMPANY PROFILE,
 * I CAN HAVE 10 DIFFERENT CONTACTS IN A COMPANY, AND IT SHOULD NOT LOOK DIRTY").
 * QuickBooks "contacts" on a customer: add a person (name, title, email, other emails, phones, role), change them, remove them.
 * Remove = archive (archived_at), never a delete; every change writes one perfume.lead_events row (entity 'person') so the company's
 * History shows who changed what. An email already used by a live person elsewhere is refused (the table's unique index) with the
 * company that holds it, so the same email never lands on two companies.
 */
import type pg from "pg";
import { z } from "zod";
import { logEvent, logEvents } from "./leads.events.js";
import { markPhoneContactAssigned } from "./phone-contacts.service.js";
import { reconcileCompanyOnWrite } from "./research-reconcile.service.js";
import type { howStartedBulkSchema } from "./how-started.js";

type Q = pg.PoolClient;

const email = z.string().trim().toLowerCase().email().max(200);
const personFields = z.object({
  name: z.string().trim().max(200).optional().nullable(),
  title: z.string().trim().max(120).optional().nullable(),
  /** Owner 2026-11-28 21:45 CT: the company's division this person belongs to (Perfume, Liquor …). */
  division: z.string().trim().max(60).optional().nullable(),
  /** Owner 2026-11-28 21:58 CT: the title picked from the catalog (perfume.person_titles); sets `title` to the catalog name. */
  title_id: z.string().uuid().optional().nullable(),
  email: email.optional().nullable().or(z.literal("").transform(() => null)),
  other_emails: z.array(email).max(20).optional(),
  phones: z.array(z.string().trim().min(3).max(40)).max(10).optional(),
  role: z.enum(["vendor", "customer", "both"]).optional().nullable(),
  /** Owner 2026-11-28 15:12 CT: the person was picked from the phone contacts — stamp that phone contact with who it became. */
  phone_contact_id: z.string().uuid().optional().nullable(),
});
export const personSchema = personFields.refine((p) => Boolean(p.name?.trim() || p.email || (p.phones?.length ?? 0) > 0), { message: "A person needs a name, an email or a phone." });
/** PATCH: only the fields sent change (owner 2026-11-28 20:57 CT — a title-only change wiped the name, email and role). The person must
 *  still have a name, an email or a phone after the change (checked in updatePerson against the stored row). */
export const personPatchSchema = personFields;
export const removePersonSchema = z.object({ reason: z.string().trim().max(300).optional() });

export class CompanyPeopleError extends Error {
  constructor(readonly code: "not_found" | "email_in_use" | "invalid", message: string) { super(message); }
}

const COLS = `id::text, company_id::text, name, title, title_id::text, division, email, other_emails, phones, role, how_started, first_contact_on::text, last_email_on::text, email_count`;

async function emailHolder(c: Q, emails: string[], exceptPerson: string | null) {
  if (!emails.length) return null;
  return (await c.query<{ email: string; company: string }>(
    `SELECT p.email, co.name AS company FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND p.email = ANY($1::text[]) AND ($2::uuid IS NULL OR p.id <> $2::uuid) LIMIT 1`, [emails, exceptPerson])).rows[0] ?? null;
}

/** A catalog pick wins: title_id sets the title text to the catalog name; a typed title that is exactly a catalog name or alias is
 *  linked to that row; any other typed text is kept as written with no link (never a guessed match). */
async function resolveTitle(c: Q, title: string | null | undefined, titleId: string | null | undefined) {
  if (titleId) {
    const t = (await c.query<{ id: string; name: string }>(`SELECT id::text, name FROM perfume.person_titles WHERE id = $1::uuid AND archived_at IS NULL`, [titleId])).rows[0];
    if (!t) throw new CompanyPeopleError("invalid", "That title is not in the title catalog.");
    return { title: t.name, title_id: t.id };
  }
  const text = title?.trim() || null;
  if (!text) return { title: null, title_id: null };
  const k = text.toLowerCase().replace(/[.\s]+$/, "").replace(/\s+/g, " ");
  const t = (await c.query<{ id: string; name: string }>(
    `SELECT id::text, name FROM perfume.person_titles WHERE archived_at IS NULL AND (lower(name) = $1 OR $1 = ANY (aliases)) LIMIT 1`, [k])).rows[0];
  return t ? { title: t.name, title_id: t.id } : { title: text, title_id: null };
}

export async function addPerson(c: Q, uid: string, companyId: string, input: z.infer<typeof personSchema>) {
  const co = (await c.query<{ id: string }>(`SELECT id::text FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL`, [companyId])).rows[0];
  if (!co) throw new CompanyPeopleError("not_found", "Company not found");
  const held = await emailHolder(c, input.email ? [input.email] : [], null);
  if (held) throw new CompanyPeopleError("email_in_use", `${held.email} already belongs to a person at ${held.company}`);
  const other = [...new Set((input.other_emails ?? []).filter((e) => e !== input.email))];
  const t = await resolveTitle(c, input.title, input.title_id);
  const r = (await c.query(
    `INSERT INTO perfume.contact_people (company_id, name, title, email, other_emails, phones, role, how_started, found_in, created_by, division, title_id)
     VALUES ($1::uuid, $2, $3, $4, $5::text[], $6::text[], $7, 'Added by hand', 'Company profile', $8::uuid, $9, $10::uuid) RETURNING ${COLS}`,
    [companyId, input.name?.trim() || null, t.title, input.email ?? null, other, input.phones ?? [], input.role ?? null, uid, input.division?.trim() || null, t.title_id])).rows[0];
  if (input.phone_contact_id) await markPhoneContactAssigned(c, uid, input.phone_contact_id, r.id, companyId);
  await logEvent(c, uid, { entity: "person", entity_id: r.id, company_id: companyId, action: "person_added",
    detail: { name: r.name, email: r.email, ...(input.phone_contact_id ? { from: "phone contacts" } : {}) } });
  await reconcileCompanyOnWrite(c, uid, companyId);   // ROUND 148.1: the person (and title) just added answers its queued research rows
  return { person: r };
}

export async function updatePerson(c: Q, uid: string, personId: string, input: z.infer<typeof personPatchSchema>) {
  const before = (await c.query(`SELECT ${COLS} FROM perfume.contact_people WHERE id = $1::uuid AND archived_at IS NULL`, [personId])).rows[0];
  if (!before) throw new CompanyPeopleError("not_found", "Person not found");
  // A field left out keeps what is on file; a field sent as null / "" clears it.
  const keep = <T,>(v: T | undefined, b: T) => (v === undefined ? b : v);
  const name = input.name === undefined ? before.name : input.name?.trim() || null;
  const t = input.title === undefined && input.title_id === undefined ? { title: before.title, title_id: before.title_id } : await resolveTitle(c, input.title, input.title_id);
  const title = t.title;
  const division = input.division === undefined ? before.division : input.division?.trim() || null;
  const mail = keep(input.email, before.email) ?? null;
  const phones = keep(input.phones, before.phones) ?? [];
  if (!(name || mail || phones.length)) throw new CompanyPeopleError("invalid", "A person needs a name, an email or a phone.");
  const held = await emailHolder(c, mail && mail !== before.email ? [mail] : [], personId);
  if (held) throw new CompanyPeopleError("email_in_use", `${held.email} already belongs to a person at ${held.company}`);
  const other = [...new Set((input.other_emails ?? before.other_emails ?? []).filter((e: string) => e !== mail))];
  const r = (await c.query(
    `UPDATE perfume.contact_people SET name = $2, title = $3, email = $4, other_emails = $5::text[], phones = $6::text[], role = $7, division = $8, title_id = $9::uuid, updated_at = now()
      WHERE id = $1::uuid RETURNING ${COLS}`,
    [personId, name, title, mail, other, phones, keep(input.role, before.role) ?? null, division, t.title_id])).rows[0];
  const changed: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of ["name", "title", "division", "email", "other_emails", "phones", "role"] as const) {
    if (JSON.stringify(before[k] ?? null) !== JSON.stringify(r[k] ?? null)) changed[k] = { from: before[k] ?? null, to: r[k] ?? null };
  }
  if (Object.keys(changed).length) await logEvent(c, uid, { entity: "person", entity_id: personId, company_id: r.company_id, action: "person_changed", detail: changed });
  if (changed.name || changed.title) await reconcileCompanyOnWrite(c, uid, r.company_id);   // ROUND 148.1
  return { person: r, changed: Object.keys(changed) };
}

export async function removePerson(c: Q, uid: string, personId: string, reason?: string) {
  const r = (await c.query<{ id: string; company_id: string; name: string | null; email: string | null }>(
    `UPDATE perfume.contact_people SET archived_at = now(), updated_at = now() WHERE id = $1::uuid AND archived_at IS NULL
     RETURNING id::text, company_id::text, name, email`, [personId])).rows[0];
  if (!r) throw new CompanyPeopleError("not_found", "Person not found");
  await logEvent(c, uid, { entity: "person", entity_id: personId, company_id: r.company_id, action: "person_removed", detail: { name: r.name, email: r.email, reason: reason ?? null } });
  return { removed: true };
}

export const movePersonSchema = z.object({ company_id: z.string().uuid() });
/** An existing person picked in the search box moves to this company (QuickBooks: one contact belongs to one customer). */
export async function movePerson(c: Q, uid: string, personId: string, companyId: string) {
  const co = (await c.query<{ id: string }>(`SELECT id::text FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL`, [companyId])).rows[0];
  if (!co) throw new CompanyPeopleError("not_found", "Company not found");
  const r = (await c.query<{ id: string; from_company: string; name: string | null }>(
    `WITH prev AS (SELECT id, company_id FROM perfume.contact_people WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE)
     UPDATE perfume.contact_people p SET company_id = $2::uuid, updated_at = now() FROM prev WHERE p.id = prev.id
     RETURNING p.id::text, prev.company_id::text AS from_company, p.name`, [personId, companyId])).rows[0];
  if (!r) throw new CompanyPeopleError("not_found", "Person not found");
  if (r.from_company !== companyId) {
    await logEvent(c, uid, { entity: "person", entity_id: personId, company_id: companyId, action: "person_moved_in", detail: { name: r.name, from_company: r.from_company } });
    await logEvent(c, uid, { entity: "person", entity_id: personId, company_id: r.from_company, action: "person_moved_out", detail: { name: r.name, to_company: companyId } });
  }
  return { moved: r.from_company !== companyId };
}

/** Owner 2026-11-28 17:24 CT: assign one or several phone contacts to a company from the review tab — each becomes a person there
 *  (name, phones, emails) and the phone contact is stamped with who it became. An email already held by a person elsewhere is left
 *  off that person (reported) so the same email never sits on two companies; the phones still land. */
/** Owner 2026-11-29 14:45 CT: "when assigning a telephone to a person or company or email, we need to be able to assign that person,
 *  as sales, or whatever" — the assign carries an optional catalog title and division for every person it creates or moves. */
export type AssignAs = { title_id?: string | null; division?: string | null };

/** Last 10 digits of a phone string — same logic as contacts.matcher.ts phone10. */
const phone10 = (s: unknown): string | null => { const d = String(s ?? "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : null; };

/** L.103.1d: accent-stripped, lowercased, word-normalized name for equality comparison. */
export function nameNorm(s: string | null | undefined): string {
  return (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** L.103.1d: normalized names are identical (non-empty). */
function nameEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = nameNorm(a); const nb = nameNorm(b);
  return na.length > 0 && na === nb;
}

/** L.103.1c: a card attaches to a person only if their names share a word (or either side has no name). */
function nameMatches(cardName: string | null | undefined, personName: string | null | undefined): boolean {
  const cw = (cardName ?? "").toLowerCase().split(/[^a-z0-9áéíóúüñ]+/u).filter((w) => w.length >= 2);
  const pw = (personName ?? "").toLowerCase().split(/[^a-z0-9áéíóúüñ]+/u).filter((w) => w.length >= 2);
  if (!cw.length || !pw.length) return true; // no name on either side → accept
  const ps = new Set(pw);
  return cw.some((w) => ps.has(w));
}

export async function assignPhoneContacts(c: Q, uid: string, ids: string[], companyId: string, as: AssignAs = {}) {
  const pcs = (await c.query<{ id: string; name: string | null; phones: string[]; emails: string[] }>(
    `SELECT id::text, name, phones, emails FROM perfume.phone_contacts
      WHERE id = ANY($1::uuid[]) AND archived_at IS NULL AND assigned_person_id IS NULL ORDER BY name NULLS LAST`, [ids])).rows;
  const added: string[] = [];
  const merged: string[] = [];
  const emailKept: Array<{ name: string | null; email: string; at: string }> = [];
  for (const pc of pcs) {
    const emails = (pc.emails ?? []).map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    const free: string[] = [];
    for (const e of emails) {
      const held = await emailHolder(c, [e], null);
      if (held) emailKept.push({ name: pc.name, email: e, at: held.company }); else free.push(e);
    }
    const phones = (pc.phones ?? []).filter((p) => p.trim().length >= 3).slice(0, 10);
    if (!pc.name?.trim() && !free.length && !phones.length) continue;

    // L.103.1: if a live person at this company already has one of these phones or emails, attach the
    // card to that person instead of creating a duplicate.
    // L.103.1c: among candidates, prefer the one whose name shares a word with the card; if none match by
    // name, create a new person (never merge "Jill Si" into "Erin Lillis" just because they share an office line).
    // L.103.1d: also match by exact normalized name even when no shared phone/email (Jill Si @Lacoste with
    // only email already exists — card "Jill Si" with a new phone must find her, not create a duplicate).
    const phone10s = phones.map(phone10).filter((x): x is string => x !== null);
    const cardNameLower = (pc.name ?? "").toLowerCase().trim();
    const candidates = phone10s.length || free.length || cardNameLower
      ? (await c.query<{ id: string; name: string | null; phones: string[]; email: string | null; other_emails: string[] }>(
          `SELECT id::text, name, coalesce(phones, '{}') AS phones, email, coalesce(other_emails, '{}') AS other_emails
             FROM perfume.contact_people
            WHERE company_id = $1::uuid AND archived_at IS NULL
              AND (
                ($2::text[] <> '{}' AND EXISTS (
                  SELECT 1 FROM unnest(phones) AS ph
                  WHERE RIGHT(REGEXP_REPLACE(ph, '[^0-9]', '', 'g'), 10) = ANY($2::text[])
                ))
                OR ($3::text[] <> '{}' AND (
                  (email IS NOT NULL AND email = ANY($3::text[]))
                  OR EXISTS (SELECT 1 FROM unnest(other_emails) AS oe WHERE oe = ANY($3::text[]))
                ))
                OR ($4::text <> '' AND lower(name) = $4::text)
              )
            ORDER BY created_at`,
          [companyId, phone10s, free, cardNameLower])).rows
      : [];
    // Prefer exact-name-equal first (L.103.1d), then word-overlap (L.103.1c), else addPerson.
    const existing = candidates.find((p) => nameEqual(pc.name, p.name))
      ?? candidates.find((p) => nameMatches(pc.name, p.name))
      ?? null;

    if (existing) {
      const existingPhone10s = new Set(existing.phones.map(phone10).filter(Boolean));
      const newPhones = phones.filter((p) => { const k = phone10(p); return k && !existingPhone10s.has(k); });
      const existingEmails = new Set([existing.email, ...existing.other_emails].filter(Boolean).map((e) => e!.toLowerCase()));
      const newFreeEmails = free.filter((e) => !existingEmails.has(e));
      const updatedPhones = [...existing.phones, ...newPhones];
      const updatedOtherEmails = [...new Set([...existing.other_emails, ...newFreeEmails].filter((e): e is string => !!e && e !== existing.email))];
      if (newPhones.length || newFreeEmails.length) {
        await c.query(`UPDATE perfume.contact_people SET phones = $2::text[], other_emails = $3::text[], updated_at = now() WHERE id = $1::uuid`,
          [existing.id, updatedPhones, updatedOtherEmails]);
        await logEvent(c, uid, { entity: "person", entity_id: existing.id, company_id: companyId, action: "person_changed",
          detail: { ...(newPhones.length ? { phones: { added: newPhones } } : {}), ...(newFreeEmails.length ? { emails: { added: newFreeEmails } } : {}), why: "phone card attached" } });
      }
      await markPhoneContactAssigned(c, uid, pc.id, existing.id, companyId);
      merged.push(pc.id);
      continue;
    }

    await addPerson(c, uid, companyId, { name: pc.name, email: free[0] ?? null, other_emails: free.slice(1), phones, phone_contact_id: pc.id,
      ...(as.title_id ? { title_id: as.title_id } : {}), ...(as.division?.trim() ? { division: as.division.trim() } : {}) });
    added.push(pc.id);
  }
  return { assigned: added.length, merged: merged.length, skipped: ids.length - added.length - merged.length, email_kept: emailKept };
}
/** The title catalog (migration 202617450200), grouped by department, with how many live people hold each title. */
export async function listPersonTitles(c: Q) {
  const titles = (await c.query(
    `SELECT t.id::text, t.department, t.name, t.aliases, t.sort_order,
            (SELECT count(*)::int FROM perfume.contact_people p WHERE p.title_id = t.id AND p.archived_at IS NULL) AS people
       FROM perfume.person_titles t WHERE t.archived_at IS NULL ORDER BY t.sort_order, t.name`)).rows;
  const divisions = (await c.query<{ division: string; people: number }>(
    `SELECT division, count(*)::int AS people FROM perfume.contact_people WHERE archived_at IS NULL AND division IS NOT NULL GROUP BY 1 ORDER BY 1`)).rows;
  const unlinked = (await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM perfume.contact_people WHERE archived_at IS NULL AND title_id IS NULL AND btrim(coalesce(title, '')) <> ''`)).rows[0]?.n ?? 0;
  return { titles, divisions, unlinked_titles: unlinked };
}

export const TITLE_DEPARTMENTS = ["Executive", "Sales", "Purchasing", "Accounting & Finance", "Operations & Logistics", "Marketing", "Administration & Legal", "General"] as const;
export const addPersonTitleSchema = z.object({
  department: z.enum(TITLE_DEPARTMENTS), name: z.string().trim().min(1).max(80), aliases: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
});
/** Add one title. Refused when the name or any alias is already a catalog name or alias — the catalog never holds a duplicate. */
export async function addPersonTitle(c: Q, uid: string, x: z.infer<typeof addPersonTitleSchema>) {
  const keys = [...new Set([x.name, ...(x.aliases ?? [])].map((v) => v.toLowerCase().replace(/[.\s]+$/, "").replace(/\s+/g, " ")))];
  const clash = (await c.query<{ name: string }>(
    `SELECT name FROM perfume.person_titles WHERE archived_at IS NULL AND (lower(name) = ANY ($1::text[]) OR aliases && $1::text[]) LIMIT 1`, [keys])).rows[0];
  if (clash) throw new CompanyPeopleError("invalid", `Already in the catalog as "${clash.name}".`);
  const r = (await c.query(
    `INSERT INTO perfume.person_titles (department, name, aliases, created_by) VALUES ($1, $2, $3::text[], $4::uuid) RETURNING id::text, department, name, aliases`,
    [x.department, x.name.trim(), keys.slice(1), uid])).rows[0];
  return { title: r };
}

/** Rename a person title. Refused if the new name is already in the catalog (case-insensitive). */
export async function renamePersonTitle(c: pg.PoolClient, uid: string, titleId: string, newName: string) {
  const name = newName.trim();
  const clash = (await c.query<{ id: string }>(
    `SELECT id FROM perfume.person_titles WHERE archived_at IS NULL AND lower(name) = lower($1) AND id != $2::uuid LIMIT 1`, [name, titleId])).rows[0];
  if (clash) throw new CompanyPeopleError("invalid", `"${name}" is already in the catalog.`);
  const r = (await c.query<{ id: string; name: string; department: string }>(
    `UPDATE perfume.person_titles SET name = $1 WHERE id = $2::uuid AND archived_at IS NULL RETURNING id::text, name, department`,
    [name, titleId])).rows[0];
  if (!r) throw new CompanyPeopleError("not_found", "Title not found or already archived.");
  await logEvent(c, uid, { entity: "person_title", entity_id: titleId, action: "title_renamed", detail: { to: name } });
  return { title: r };
}

/** Merge `fromId` into `intoId`: move all contact_people, union aliases, archive the merged title. */
export async function mergePersonTitle(c: pg.PoolClient, uid: string, fromId: string, intoId: string) {
  if (fromId === intoId) throw new CompanyPeopleError("invalid", "Pick a different title to merge into.");
  const rows = (await c.query<{ id: string; name: string; aliases: string[] }>(
    `SELECT id::text, name, aliases FROM perfume.person_titles WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`, [[fromId, intoId]])).rows;
  const from = rows.find((r) => r.id === fromId);
  const into = rows.find((r) => r.id === intoId);
  if (!from) throw new CompanyPeopleError("not_found", "Source title not found or already archived.");
  if (!into) throw new CompanyPeopleError("not_found", "Target title not found or archived.");
  const moved = (await c.query<{ n: number }>(
    `WITH u AS (UPDATE perfume.contact_people SET title_id = $2::uuid WHERE title_id = $1::uuid AND archived_at IS NULL RETURNING 1) SELECT count(*)::int AS n FROM u`,
    [fromId, intoId])).rows[0]!.n;
  // Union aliases: keep those from both titles, exclude the kept title's own name, deduplicate by lowercase
  const seen = new Set<string>([into.name.toLowerCase()]);
  const newAliases = [...into.aliases, from.name, ...from.aliases]
    .filter((a) => { const k = a.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 20);
  await c.query(`UPDATE perfume.person_titles SET aliases = $1::text[] WHERE id = $2::uuid`, [newAliases, intoId]);
  await c.query(`UPDATE perfume.person_titles SET archived_at = now() WHERE id = $1::uuid`, [fromId]);
  await logEvent(c, uid, { entity: "person_title", entity_id: fromId, action: "title_merged", detail: { from: from.name, into: into.name, into_id: intoId, people_moved: moved } });
  await logEvent(c, uid, { entity: "person_title", entity_id: intoId, action: "title_absorbed", detail: { from: from.name, from_id: fromId, people_moved: moved } });
  return { moved, from: from.name, into: into.name };
}

/** Archive a person title (soft-delete — sets archived_at). Refused if any live people still use it. */
export async function archivePersonTitle(c: pg.PoolClient, uid: string, titleId: string) {
  const inUse = (await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM perfume.contact_people WHERE title_id = $1::uuid AND archived_at IS NULL`, [titleId])).rows[0]!.n;
  if (inUse > 0) throw new CompanyPeopleError("invalid", `${inUse} ${inUse === 1 ? "person still uses" : "people still use"} this title. Merge it into another first.`);
  const r = (await c.query<{ id: string }>(
    `UPDATE perfume.person_titles SET archived_at = now() WHERE id = $1::uuid AND archived_at IS NULL RETURNING id::text`, [titleId])).rows[0];
  if (!r) throw new CompanyPeopleError("not_found", "Title not found or already archived.");
  await logEvent(c, uid, { entity: "person_title", entity_id: titleId, action: "title_archived", detail: {} });
  return { ok: true };
}

/** Owner 2026-12-11 11:42 CT — "How it started" per person (Sends list / Email / They just email / Leaked), set from the owner's mailbox
 *  read. Only people whose label changes are written; each change is one person_changed history row. */
export async function setHowStarted(c: Q, uid: string, items: z.infer<typeof howStartedBulkSchema>["items"]) {
  const ids = items.map((i) => i.person_id), labels = items.map((i) => i.how_started);
  const r = await c.query<{ id: string; company_id: string; was: string | null; now: string }>(
    `WITH x AS (SELECT * FROM unnest($1::uuid[], $2::text[]) AS t(id, label)),
          old AS (SELECT p.id, p.how_started AS was FROM perfume.contact_people p JOIN x ON x.id = p.id
                   WHERE p.archived_at IS NULL AND p.how_started IS DISTINCT FROM x.label)
     UPDATE perfume.contact_people p SET how_started = x.label, updated_at = now()
       FROM x, old WHERE p.id = x.id AND old.id = p.id
     RETURNING p.id::text, p.company_id::text, old.was, p.how_started AS now`, [ids, labels]);
  await logEvents(c, uid, r.rows.map((row) => ({ entity: "person", entity_id: row.id, company_id: row.company_id, action: "person_changed",
    detail: { how_started: { from: row.was, to: row.now } } })));
  return { changed: r.rows.length, unchanged: items.length - r.rows.length };
}
