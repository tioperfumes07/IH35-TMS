/**
 * Owner 2026-11-28 20:04 CT: "where is the tab for exposed emails, leaked? … leaked 700, but emails there were over 1300, where are they,
 * are they assigned, i need a tab and view for leaked emails … who they are assigned to, companies, and those pending to be assigned …
 * emails and telephones in all views … select one or select multiple and not only approve as customer or vendor, but assign a company".
 *
 * The Leaked tab of Leads counts COMPANIES (a lead company with a leaked-list origin). This view is one row per EMAIL (person) that came
 * from a leaked or shared list, wherever it sits now:
 *   - pending   — its company is only an email address (no company name yet): it still needs a company;
 *   - lead      — on a named company still in Leads;
 *   - approved  — on a vendor / customer;
 *   - removed   — the person or the company was deleted (restorable; listed so nothing is lost from sight).
 * Assign moves the selected people to one company. A person whose company is only its own email (and nobody else) brings that whole
 * record along (merge — its leak origins and history go with it); otherwise the person moves and its leak origins are copied to the
 * company it joins. History rows on both sides. Nothing is deleted.
 */
import { NOT_A_SOURCE_HOWS } from "./how-started.js";
import { HIDDEN_RESEARCH_SQL } from "./contacts.service.js";
import type pg from "pg";
import { z } from "zod";
import { logEvent } from "./leads.events.js";
import { linkedSisters, mergeCompanies } from "./company-merge.service.js";
import { assignPhoneContacts, movePerson, updatePerson, type AssignAs } from "./company-people.service.js";

export const LEAK_KINDS = ["Leaked email", "Shared list (Kumar)"] as const;
export type LeakedStatus = "pending" | "lead" | "approved" | "removed";

/** Where a contact came from, in the owner's words (Leads tabs). One person can carry several. */
// L.160 (owner 12-12-2026 15:20 CT "many of those that you have for cel contact and research, are only from research, i never had their
// telephone numbers"): an enrichment step (Phone E.164 repair, Contact info lookup, Email domain …) is never where a contact came from —
// "Phone E.164 repair" read as how ILIKE 'Phone%' and labelled 641 research companies "Cel contacts". His own LinkedIn messages are his.
export const SOURCE_OF = `CASE WHEN coalesce(o.how, '') IN (${NOT_A_SOURCE_HOWS.map((h) => `'${h}'`).join(", ")}) THEN NULL
       WHEN o.how = 'LinkedIn message' THEN 'LinkedIn'
       WHEN o.source_kind IN ('Leaked email', 'Shared list (Kumar)') THEN 'Leaked'
       WHEN o.source_kind = 'Phone contact' THEN 'Phone'
       WHEN o.source_kind IN ('Email', 'Email & phone (Master Database)') OR o.how IN ('Email signature', 'Email invoice') THEN 'TIO email'
       WHEN o.source_kind = 'Added in Excel' THEN 'Excel'
       WHEN o.source_kind IS NOT NULL THEN 'Research' END`;

/** One A–Z collator for the whole sort. String#localeCompare with a locale + options builds a new collator on EVERY comparison:
 *  ~58,000 comparisons for 4,832 contacts (152 ms on a dev machine, several hundred on the API instance) vs 3 ms here. Same order. */
const AZ = new Intl.Collator("en", { sensitivity: "base" });

export type ContactViewRow = {
  kind: "person" | "phone_card"; id: string; name: string | null; email: string | null; phones: string[]; company_id: string | null; company: string | null; company_domain: string | null;
  role: string | null; status: LeakedStatus; sources: string[]; lists: string | null; senders: string | null; first_leak_on: string | null;
  undo_event_id: string | null;
};

/** Owner 20:04 / 20:05 CT: one row per contact — every person (email) on any company and every phone card not on a company yet — with
 *  where it came from and where it sits now, so he can sort A–Z and assign from one place. `leaked` keeps only leaked / shared lists. */
export async function listContactsView(c: Pick<pg.PoolClient, "query">, only?: "leaked") {
  const people = (await c.query<ContactViewRow>(
    `SELECT 'person' AS kind, p.id::text, p.name, p.email, p.phones, co.id::text AS company_id, co.name AS company, co.domain AS company_domain, co.role,
            CASE WHEN p.archived_at IS NOT NULL OR co.archived_at IS NOT NULL THEN 'removed'
                 WHEN co.name LIKE '%@%' THEN 'pending'
                 WHEN co.approved_at IS NOT NULL THEN 'approved' ELSE 'lead' END AS status,
            coalesce(array_remove(array_agg(DISTINCT ${SOURCE_OF}), NULL), '{}') AS sources,
            string_agg(DISTINCT o.source, ' · ') FILTER (WHERE o.source_kind = ANY($1::text[])) AS lists,
            string_agg(DISTINCT o.sender_email, ' · ') FILTER (WHERE o.source_kind = ANY($1::text[])) AS senders,
            (min(o.occurred_on) FILTER (WHERE o.source_kind = ANY($1::text[])))::text AS first_leak_on,
            undo_ev.id AS undo_event_id
       FROM perfume.contact_people p
       JOIN perfume.contact_companies co ON co.id = p.company_id AND co.merged_into_id IS NULL
       LEFT JOIN perfume.contact_origins o ON o.company_id = co.id AND (o.person_id IS NULL OR o.person_id = p.id)
       -- The latest undo-able "moved in" event per person, read ONCE as a set (the LATERAL ran once per person × origin row:
       -- 10,320 loops, 1,160 of the 1,260 ms on prod).
       LEFT JOIN (
         SELECT DISTINCT ON (e.entity_id) e.entity_id, e.id::text AS id
           FROM perfume.lead_events e
           JOIN perfume.contact_companies fc ON fc.id = (e.detail->>'from_company')::uuid
                                             AND fc.archived_at IS NULL AND fc.name LIKE '%@%'
          WHERE e.action = 'person_moved_in'
          ORDER BY e.entity_id, e.created_at DESC
       ) undo_ev ON undo_ev.entity_id = p.id
      ${only === "leaked" ? "WHERE EXISTS (SELECT 1 FROM perfume.contact_origins l WHERE l.company_id = co.id AND (l.person_id IS NULL OR l.person_id = p.id) AND l.source_kind = ANY($1::text[]))" : `WHERE p.archived_at IS NULL AND co.archived_at IS NULL AND NOT ${HIDDEN_RESEARCH_SQL}`}
      GROUP BY p.id, co.id, undo_ev.id`, [LEAK_KINDS as unknown as string[]])).rows;
  const cards = only === "leaked" ? [] : (await c.query<ContactViewRow>(
    `SELECT 'phone_card' AS kind, pc.id::text, coalesce(nullif(pc.name, ''), pc.company_text) AS name, pc.emails[1] AS email, pc.phones,
            NULL::text AS company_id, nullif(pc.company_text, '') AS company, NULL::text AS company_domain, NULL::text AS role, 'pending' AS status, ARRAY['Phone'] AS sources,
            NULL::text AS lists, NULL::text AS senders, NULL::text AS first_leak_on, NULL::text AS undo_event_id
       FROM perfume.phone_contacts pc WHERE pc.archived_at IS NULL AND pc.assigned_person_id IS NULL`)).rows;
  const rows = [...people, ...cards].sort((a, b) => AZ.compare(a.name ?? a.email ?? "", b.name ?? b.email ?? ""));
  const counts = { all: 0, pending: 0, lead: 0, approved: 0, removed: 0 } as Record<"all" | LeakedStatus, number>;
  for (const r of rows) { counts[r.status] += 1; if (r.status !== "removed") counts.all += 1; }
  return { counts, rows };
}

export const assignPeopleSchema = z.object({ ids: z.array(z.string().uuid()).max(500).default([]), phone_card_ids: z.array(z.string().uuid()).max(500).default([]),
  company_id: z.string().uuid(), title_id: z.string().uuid().nullable().optional(), division: z.string().trim().max(60).nullable().optional() })
  .refine((b) => b.ids.length + b.phone_card_ids.length > 0, { message: "pick at least one contact" });

export async function assignPeopleToCompany(c: pg.PoolClient, uid: string, ids: string[], companyId: string, phoneCardIds: string[] = [], as: AssignAs = {}) {
  const target = (await c.query<{ id: string; name: string }>(
    `SELECT id::text, name FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL`, [companyId])).rows[0];
  if (!target) throw new Error("company_not_found");
  const people = (await c.query<{ id: string; company_id: string; company: string; others: number }>(
    `SELECT p.id::text, p.company_id::text, co.name AS company,
            (SELECT count(*)::int FROM perfume.contact_people x WHERE x.company_id = p.company_id AND x.archived_at IS NULL AND x.id <> p.id) AS others
       FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.id = ANY($1::uuid[]) AND p.archived_at IS NULL AND co.archived_at IS NULL`, [ids])).rows;
  let merged = 0; let moved = 0; let already = 0;
  // A record that is only this one email: the whole record joins (merge keeps its origins, history, phones).
  const candidates = [...new Set(people.filter((p) => p.company_id !== companyId && p.company.includes("@") && p.others === 0).map((p) => p.company_id))];
  // L10: a record linked to this company as a sister company is never merged into it, and its person is not moved either.
  const sisters = new Set(candidates.length ? await linkedSisters(c, companyId, candidates) : []);
  const wholeRecords = candidates.filter((id) => !sisters.has(id));
  if (wholeRecords.length) merged = await mergeCompanies(c, uid, companyId, wholeRecords, "assigned to a company from Leads › Leaked emails");
  for (const p of people) {
    if (p.company_id === companyId) { already += 1; continue; }
    if (wholeRecords.includes(p.company_id) || sisters.has(p.company_id)) continue;
    const r = await movePerson(c, uid, p.id, companyId);
    if (!r.moved) { already += 1; continue; }
    // The leak list stays with the email: its origins are copied to the company it joins.
    await c.query(
      `INSERT INTO perfume.contact_origins (company_id, person_id, occurred_on, how, source, source_url, detail, created_by, sender_email, leak_no)
       SELECT $2::uuid, $3::uuid, o.occurred_on, o.how, o.source, o.source_url, coalesce(o.detail, '') || ' (moved with the email)', $4, o.sender_email, o.leak_no
         FROM perfume.contact_origins o
        WHERE o.company_id = $1::uuid AND o.source_kind = ANY($5::text[]) AND (o.person_id IS NULL OR o.person_id = $3::uuid)`,
      [p.company_id, companyId, p.id, uid, LEAK_KINDS as unknown as string[]]);
    moved += 1;
  }
  // Phone cards not on a company yet: the existing phone-contact assign (each becomes a person there).
  const cards = phoneCardIds.length ? await assignPhoneContacts(c, uid, phoneCardIds, companyId, as) : null;
  // The title / division picked on the assign goes on every person now on this company (one history row each, through updatePerson).
  if (as.title_id || as.division?.trim()) {
    const onCo = (await c.query<{ id: string }>(
      `SELECT id::text FROM perfume.contact_people WHERE company_id = $1::uuid AND archived_at IS NULL AND id = ANY($2::uuid[])`, [companyId, ids])).rows;
    for (const x of onCo) await updatePerson(c, uid, x.id, { ...(as.title_id ? { title_id: as.title_id } : {}), ...(as.division?.trim() ? { division: as.division.trim() } : {}) } as never);
  }
  await logEvent(c, uid, { entity: "company", entity_id: companyId, company_id: companyId, action: "people_assigned",
    detail: { people: ids.length, phone_cards: phoneCardIds.length, merged_records: merged, moved, already_there: already, via: "Leads › All contacts / Leaked emails" } });
  return { company: target.name, merged_records: merged, moved, already_there: already, not_live: ids.length - people.length, phone_cards: cards };
}
