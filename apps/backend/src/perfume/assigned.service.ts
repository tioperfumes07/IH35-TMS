/**
 * Leads › Assigned (owner 2026-11-29 17:19 CT): "if i assign a contact to a company or an email i assign to a company or acreate a new company
 * or customer or vendor then it should not appear in that tab anymore. it should appear as assigned. there should be a tab for all that have
 * been assigned already there in leads, all the contacts telephone emails etc with the company they were assigned to already, the
 * confirmation etc. with multiple selector".
 *
 * One list of everything already placed on a company:
 *   · phone contacts assigned (perfume.phone_contacts.assigned_*), with how (owner assigned / 100% certain match) and Undo;
 *   · emails added to a company from "Emails without a company" (the email-named company merged into the company: lead_events merged_into);
 *   · people moved to another company (lead_events person_moved_in).
 * Undo of a phone contact clears its assignment and removes the person the assignment created on the company (only that person — a phone
 * contact linked to a person already on file leaves the person where it is). Every undo writes one lead_events row.
 */
import type pg from "pg";
import { z } from "zod";
import { removePerson } from "./company-people.service.js";

type Q = Pick<pg.PoolClient, "query">;

export type AssignedRow = {
  key: string; kind: "phone" | "email" | "person"; phone_contact_id: string | null; who: string | null; phones: string | null; emails: string | null;
  company_id: string | null; company: string | null; company_role: string | null; assigned_at: string | null; assigned_by: string | null; how: string;
};

export async function listAssigned(c: Q): Promise<{ rows: AssignedRow[]; counts: { phone: number; email: number; person: number } }> {
  const rows = (await c.query<AssignedRow>(
    `SELECT 'p:' || pc.id::text AS key, 'phone' AS kind, pc.id::text AS phone_contact_id, pc.name AS who,
            array_to_string(pc.phones, '; ') AS phones, array_to_string(pc.emails, '; ') AS emails,
            co.id::text AS company_id, co.name AS company, co.role AS company_role,
            to_char(pc.assigned_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD HH24:MI') AS assigned_at,
            coalesce(u.email, CASE WHEN ev.action = 'phone_contact_assigned_certain' THEN 'certain match (owner rule 18:26 CT)' END) AS assigned_by,
            CASE WHEN ev.action = 'phone_contact_assigned_certain' THEN 'Same phone, email and name as the person'
                 WHEN pc.assigned_by IS NOT NULL THEN 'You assigned it' ELSE 'Linked' END AS how
       FROM perfume.phone_contacts pc
       JOIN perfume.contact_companies co ON co.id = pc.assigned_company_id
       LEFT JOIN identity.users u ON u.id = pc.assigned_by
       LEFT JOIN LATERAL (SELECT e.action FROM perfume.lead_events e
                           WHERE e.detail->>'phone_contact_id' = pc.id::text ORDER BY e.created_at DESC LIMIT 1) ev ON true
      WHERE pc.archived_at IS NULL AND pc.assigned_person_id IS NOT NULL
     UNION ALL
     SELECT 'e:' || e.id::text, 'email', NULL, e.detail->>'name', NULL, e.detail->>'name',
            co.id::text, co.name, co.role, to_char(e.created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD HH24:MI'), u.email,
            'Email added to the company'
       FROM perfume.lead_events e
       JOIN perfume.contact_companies co ON co.id::text = e.detail->>'into' AND co.archived_at IS NULL
       LEFT JOIN identity.users u ON u.id = e.created_by
      WHERE e.action = 'merged_into' AND e.detail->>'name' LIKE '%@%'
     UNION ALL
     SELECT 'm:' || e.id::text, 'person', NULL, e.detail->>'name', NULL, NULL,
            co.id::text, co.name, co.role, to_char(e.created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD HH24:MI'), u.email,
            'Moved to this company'
       FROM perfume.lead_events e
       JOIN perfume.contact_companies co ON co.id = e.company_id AND co.archived_at IS NULL
       LEFT JOIN identity.users u ON u.id = e.created_by
      WHERE e.action = 'person_moved_in'
      ORDER BY 10 DESC NULLS LAST, 4`)).rows;
  const counts = { phone: 0, email: 0, person: 0 };
  for (const r of rows) counts[r.kind] += 1;
  return { rows, counts };
}

export const unassignSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });

/** Undo phone-contact assignments: back to "to assign"; the person the assignment created is removed (archived) from the company. */
export async function unassignPhoneContacts(c: pg.PoolClient, uid: string, ids: string[]) {
  const rows = (await c.query<{ id: string; person_id: string; company_id: string; created_person: boolean }>(
    `SELECT pc.id::text, pc.assigned_person_id::text AS person_id, pc.assigned_company_id::text AS company_id,
            EXISTS (SELECT 1 FROM perfume.lead_events e WHERE e.entity = 'person' AND e.entity_id = pc.assigned_person_id
                     AND e.action = 'person_added' AND e.detail->>'from' = 'phone contacts') AS created_person
       FROM perfume.phone_contacts pc WHERE pc.id = ANY($1::uuid[]) AND pc.assigned_person_id IS NOT NULL FOR UPDATE`, [ids])).rows;
  let removed = 0;
  for (const r of rows) {
    await c.query(`UPDATE perfume.phone_contacts SET assigned_person_id = NULL, assigned_company_id = NULL, assigned_at = NULL, assigned_by = NULL WHERE id = $1::uuid`, [r.id]);
    // The person this phone contact created on the company goes with the undo (never a person that was on file before it).
    if (r.created_person) {
      const still = (await c.query(`SELECT 1 FROM perfume.contact_people WHERE id = $1::uuid AND archived_at IS NULL`, [r.person_id])).rowCount;
      if (still) { await removePerson(c, uid, r.person_id, "Phone contact assignment undone"); removed += 1; }
    }
    await c.query(
      `INSERT INTO perfume.lead_events (entity, entity_id, company_id, action, detail, created_by) VALUES ('person', $1::uuid, $2::uuid, 'phone_contact_unassigned', $3::jsonb, $4::uuid)`,
      [r.person_id, r.company_id, JSON.stringify({ phone_contact_id: r.id, how: "owner pressed Undo on Leads › Assigned", person_removed: r.created_person }), uid]);
  }
  return { unassigned: rows.length, people_removed: removed };
}
