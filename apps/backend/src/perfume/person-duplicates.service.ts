/**
 * PERFUME — person-level duplicate detection (L.103.1).
 *
 * Two classes of duplicates to surface for owner review:
 *
 *  (a) PHONE-CONTACT COLLISION — the same number sits on 2+ phone cards that have different names.
 *      The auto-merge (mergeDuplicatePhoneContacts) only merges when names agree; it skips dissimilar
 *      names precisely so the owner can decide. Nine numbers landed in this bucket (measured 18:05 UTC
 *      2026-12-11). Each group: Merge (keep best card, archive others) or Keep apart (remembered).
 *
 *  (b) SAME-COMPANY SAME-PHONE PEOPLE — two live people at the same company share a non-switchboard
 *      phone. This happens when assignPhoneContacts was called before the L.103.1 dedup fix landed and
 *      created a second person for someone already on the company.
 *
 * Nothing merges without an explicit owner action — this module only reads and merges on demand.
 */
import type pg from "pg";
import { samePhoneName } from "./phone-contacts.service.js";
import { unionPersonValues } from "./person-merge-values.js";
import { logEvents } from "./leads.events.js";
import { nameNorm } from "./company-people.service.js";

type Q = pg.PoolClient;

export interface PhoneCardMember {
  id: string;
  name: string | null;
  phones: string[];
  emails: string[];
  books: string | null;
  assigned_company_id: string | null;
  assigned_company_name: string | null;
  assigned_person_id: string | null;
  imported_at: string;
}

export interface PhoneCardGroup {
  kind: "phone_card_collision";
  reason: string;
  key: string;
  shared_number: string;
  members: PhoneCardMember[];
}

export interface PersonDupMember {
  id: string;
  name: string | null;
  email: string | null;
  phones: string[];
  company_id: string;
  company_name: string;
}

export interface PersonDupGroup {
  kind: "same_company_same_phone";
  reason: string;
  key: string;
  shared_number: string;
  members: PersonDupMember[];
}

export interface PersonDupSameNameGroup {
  kind: "same_company_same_name";
  reason: string;
  key: string;
  shared_number: string; // normalized name, e.g. "jill si"
  members: PersonDupMember[];
}

export type DuplicateGroup = PhoneCardGroup | PersonDupGroup | PersonDupSameNameGroup;

/** Returns all groups from both sources, unsorted. */
export async function listPersonDuplicates(c: Q): Promise<DuplicateGroup[]> {
  return [...await listPhoneCardCollisions(c), ...await listSameCompanySamePhone(c), ...await listSameCompanySameName(c)];
}

/** (a) Phone contacts sharing a phone_key with different names. */
async function listPhoneCardCollisions(c: Q): Promise<PhoneCardGroup[]> {
  const rows = (await c.query<{ id: string; name: string | null; phones: string[]; phone_keys: string[]; emails: string[]; books: string | null;
    assigned_person_id: string | null; assigned_company_id: string | null; assigned_company_name: string | null; imported_at: string }>(
    `SELECT pc.id::text, pc.name, pc.phones, pc.phone_keys, pc.emails, pc.books,
            pc.assigned_person_id::text, pc.assigned_company_id::text, co.name AS assigned_company_name, pc.imported_at::text
       FROM perfume.phone_contacts pc
       LEFT JOIN perfume.contact_companies co ON co.id = pc.assigned_company_id
      WHERE pc.archived_at IS NULL AND cardinality(pc.phone_keys) > 0
      ORDER BY pc.imported_at, pc.id`)).rows;

  const byKey = new Map<string, typeof rows>();
  for (const r of rows) for (const k of new Set(r.phone_keys)) {
    if (k.length >= 10) byKey.set(k, [...(byKey.get(k) ?? []), r]);
  }

  const groups: PhoneCardGroup[] = [];
  for (const [key, members] of byKey) {
    if (members.length < 2) continue;
    // Only surface groups that have at least one dissimilar-name pair (same-name ones are auto-merged).
    const hasDissimilar = members.some((a, i) => members.slice(i + 1).some((b) => !samePhoneName(a.name, b.name)));
    if (!hasDissimilar) continue;
    groups.push({ kind: "phone_card_collision", key, shared_number: key, reason: "Same phone number on cards with different names — owner must decide which card to keep", members });
  }
  return groups;
}

/** (b) Live people at the same company sharing a non-switchboard phone number. */
async function listSameCompanySamePhone(c: Q): Promise<PersonDupGroup[]> {
  // Find companies with 2+ live people; then look for shared phone keys within each company.
  const ppl = (await c.query<{ id: string; name: string | null; email: string | null; phones: string[];
    company_id: string; company_name: string; company_phone: string | null }>(
    `SELECT p.id::text, p.name, p.email, coalesce(p.phones, '{}') AS phones,
            co.id::text AS company_id, co.name AS company_name, co.phone AS company_phone
       FROM perfume.contact_people p
       JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL
      WHERE p.archived_at IS NULL
        AND p.company_id IN (
          SELECT company_id FROM perfume.contact_people
          WHERE archived_at IS NULL GROUP BY company_id HAVING count(*) > 1
        )
      ORDER BY co.id, p.created_at`)).rows;

  const byCompany = new Map<string, typeof ppl>();
  for (const p of ppl) byCompany.set(p.company_id, [...(byCompany.get(p.company_id) ?? []), p]);

  const groups: PersonDupGroup[] = [];
  for (const [, people] of byCompany) {
    const companyPhone = people[0]?.company_phone;
    // Index phones by 10-digit key
    const byKey = new Map<string, typeof people>();
    for (const p of people) for (const ph of p.phones) {
      const d = ph.replace(/\D/g, "");
      const k = d.length >= 10 ? d.slice(-10) : null;
      if (!k) continue;
      if (companyPhone) {
        const ck = companyPhone.replace(/\D/g, "");
        if (ck.length >= 10 && ck.slice(-10) === k) continue; // skip the company's own switchboard
      }
      byKey.set(k, [...(byKey.get(k) ?? []), p]);
    }
    for (const [key, members] of byKey) {
      if (members.length < 2) continue;
      // Deduplicate people (a person can appear multiple times if they have multiple matching phones)
      const uniq = [...new Map(members.map((m) => [m.id, m])).values()];
      if (uniq.length < 2) continue;
      // Only surface groups where at least one pair lacks distinct emails — colleagues sharing
      // an office line all have different emails, so filter them out (103.1b).
      const hasAmbiguousPair = uniq.some((a, i) =>
        uniq.slice(i + 1).some((b) =>
          !(a.email && b.email && a.email.toLowerCase() !== b.email.toLowerCase())
        )
      );
      if (!hasAmbiguousPair) continue;
      groups.push({
        kind: "same_company_same_phone",
        key: `${uniq[0]!.company_id}:${key}`,
        shared_number: key,
        reason: "Same phone number on two people at the same company — owner must decide if they are the same person",
        members: uniq.map((m) => ({ id: m.id, name: m.name, email: m.email, phones: m.phones, company_id: m.company_id, company_name: m.company_name })),
      });
    }
  }
  return groups;
}

/** (c) L.103.1d: live people at the same company whose normalized names are equal. */
async function listSameCompanySameName(c: Q): Promise<PersonDupSameNameGroup[]> {
  const ppl = (await c.query<{ id: string; name: string | null; email: string | null; phones: string[];
    company_id: string; company_name: string }>(
    `SELECT p.id::text, p.name, p.email, coalesce(p.phones, '{}') AS phones,
            co.id::text AS company_id, co.name AS company_name
       FROM perfume.contact_people p
       JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL
      WHERE p.archived_at IS NULL AND p.name IS NOT NULL AND p.name <> ''
        AND p.company_id IN (
          SELECT company_id FROM perfume.contact_people
          WHERE archived_at IS NULL AND name IS NOT NULL AND name <> ''
          GROUP BY company_id HAVING count(*) > 1
        )
      ORDER BY co.id, p.created_at`)).rows;

  // Group by (company_id, normalized name)
  const byKey = new Map<string, typeof ppl>();
  for (const p of ppl) {
    const norm = nameNorm(p.name);
    if (!norm) continue;
    const key = `${p.company_id}:name:${norm}`;
    byKey.set(key, [...(byKey.get(key) ?? []), p]);
  }

  const groups: PersonDupSameNameGroup[] = [];
  for (const [key, members] of byKey) {
    if (members.length < 2) continue;
    // Only surface when at least one pair lacks distinct emails (same logic as same-phone, 103.1b).
    const hasAmbiguousPair = members.some((a, i) =>
      members.slice(i + 1).some((b) =>
        !(a.email && b.email && a.email.toLowerCase() !== b.email.toLowerCase())
      )
    );
    if (!hasAmbiguousPair) continue;
    const norm = nameNorm(members[0]!.name);
    groups.push({
      kind: "same_company_same_name",
      key,
      shared_number: norm,
      reason: "Same name and phone at the same company — likely the same person",
      members: members.map((m) => ({ id: m.id, name: m.name, email: m.email, phones: m.phones, company_id: m.company_id, company_name: m.company_name })),
    });
  }
  return groups;
}

/** Merge a phone-card collision group: keep one card, archive the rest into it. */
export async function mergePhoneCardGroup(c: Q, uid: string, keepId: string, archiveIds: string[]) {
  if (!archiveIds.length) return { merged: 0 };
  const all = [keepId, ...archiveIds];
  const rows = (await c.query<{ id: string; name: string | null; phones: string[]; emails: string[];
    books: string | null; assigned_person_id: string | null; assigned_company_id: string | null; imported_at: string }>(
    `SELECT id::text, name, phones, emails, books, assigned_person_id::text, assigned_company_id::text, imported_at::text
       FROM perfume.phone_contacts WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`, [all])).rows;
  const keep = rows.find((r) => r.id === keepId);
  if (!keep) throw new Error("keep_not_found");
  const rest = rows.filter((r) => r.id !== keepId);
  if (!rest.length) return { merged: 0 };

  const books = (b: string | null) => (b ?? "").split(";").map((x) => x.trim()).filter(Boolean);
  const phone10 = (p: string) => p.replace(/\D/g, "").slice(-10);
  const phones: string[] = [];
  for (const p of [...keep.phones, ...rest.flatMap((x) => x.phones)]) {
    const k = phone10(p);
    if (!phones.some((q) => phone10(q) === k)) phones.push(p);
  }
  const emails = [...new Set([...keep.emails, ...rest.flatMap((x) => x.emails)].map((e) => e.toLowerCase()))];
  const allBooks = [...new Set([...books(keep.books), ...rest.flatMap((x) => books(x.books))])].join("; ") || null;
  const assigned = keep.assigned_company_id ? keep : rest.find((x) => x.assigned_company_id) ?? null;

  await c.query(
    `UPDATE perfume.phone_contacts SET phones = $2::text[], emails = $3::text[], books = $4,
       assigned_person_id = coalesce(assigned_person_id, $5::uuid), assigned_company_id = coalesce(assigned_company_id, $6::uuid)
     WHERE id = $1::uuid`,
    [keep.id, phones, emails, allBooks, assigned?.assigned_person_id ?? null, assigned?.assigned_company_id ?? null]);

  await c.query(
    `UPDATE perfume.phone_contacts SET archived_at = now(), archived_by = $2::uuid, archive_reason = $3
      WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`,
    [rest.map((r) => r.id), uid, `merged into "${keep.name ?? ""}" by owner review`]);

  return { merged: rest.length, kept: keep.id, archived: rest.map((r) => r.id) };
}

/** Merge a same-company people pair: keep one, archive the other. L6 (ROUND 174.1): the kept person takes the UNION of both —
 *  every email, other email, phone, phone label, title (unionPersonValues) — and every phone card of the archived one. This is the
 *  ONE write path of a person merge (scripts/verify-merge-preserves-all-values.mjs). */
export async function mergePeoplePair(c: Q, uid: string, keepId: string, archiveId: string,
  opts: { main_email?: string | null; why?: string } = {}) {
  const rows = (await c.query<{ id: string; name: string | null; email: string | null; other_emails: string[];
    phones: string[]; phone_labels: Record<string, unknown> | null; company_id: string; role: string | null; email_count: number | null;
    first_contact_on: string | null; last_email_on: string | null; title: string | null }>(
    `SELECT id::text, name, email, coalesce(other_emails, '{}') AS other_emails, coalesce(phones, '{}') AS phones, phone_labels,
            company_id::text, role, email_count, first_contact_on::text, last_email_on::text, title
       FROM perfume.contact_people WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`, [[keepId, archiveId]])).rows;
  const keep = rows.find((r) => r.id === keepId);
  const archive = rows.find((r) => r.id === archiveId);
  if (!keep || !archive) throw new Error("person_not_found");
  if (keep.company_id !== archive.company_id) throw new Error("different_companies");

  const u = unionPersonValues(keep, archive, opts.main_email);
  // Archive first: a person's live email is unique, so the archived one must leave before the kept one takes its email.
  await c.query(`UPDATE perfume.contact_people SET archived_at = now(), updated_at = now() WHERE id = $1::uuid`, [archiveId]);
  await c.query(
    `UPDATE perfume.contact_people SET name = coalesce(nullif(name, ''), $2), title = $3,
       email = $4, other_emails = $5::text[], phones = $6::text[], phone_labels = $11::jsonb, role = coalesce(role, $7),
       email_count = coalesce(email_count, 0) + coalesce($8::int, 0),
       first_contact_on = LEAST(first_contact_on, $9::date), last_email_on = GREATEST(last_email_on, $10::date), updated_at = now()
     WHERE id = $1::uuid`,
    [keep.id, archive.name, u.title, u.email, u.other_emails, u.phones, archive.role, archive.email_count, archive.first_contact_on,
      archive.last_email_on, u.phone_labels ? JSON.stringify(u.phone_labels) : null]);
  // Every phone card of the archived person moves to the kept one.
  const cards = (await c.query(`UPDATE perfume.phone_contacts SET assigned_person_id = $2::uuid WHERE assigned_person_id = $1::uuid`, [archiveId, keepId])).rowCount ?? 0;
  await logEvents(c, uid, [{ entity: "person", entity_id: keep.id, company_id: keep.company_id, action: "person_merged",
    detail: { kept: keep.name ?? keep.email, merged: archive.name ?? archive.email, merged_id: archiveId, why: opts.why ?? "owner review",
      emails: [u.email, ...u.other_emails].filter(Boolean), phones: u.phones, title: u.title, cards_moved: cards } }]);
  return { merged: 1, kept: keep.id, archived: archiveId, values: u };
}

