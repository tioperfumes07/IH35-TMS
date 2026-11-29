/**
 * Owner 2026-11-28 19:01 CT: "ALL NUMBERS AND EMAILS AND CONTACTS REMOVED, WRITE IN AN EXCEL AND KEEP UPDATING WITH ALL REMOVED."
 *
 * One read of everything that left the contacts database, so the owner's Removed Excel is always rebuilt from the live rows,
 * never from memory:
 *  - companies archived (merged into another company → "merged into <name>"; otherwise removed, with the last history reason);
 *  - people archived (their email, other emails, phones, and the company they were under);
 *  - phone cards archived (the archive reason written at the time).
 * Nothing here writes. Every removal stays restorable through the existing restore routes.
 */
import type pg from "pg";

export type RemovedLog = {
  generated_at: string;
  companies: Array<Record<string, unknown>>;
  people: Array<Record<string, unknown>>;
  phone_cards: Array<Record<string, unknown>>;
};

export async function removedLog(c: pg.PoolClient): Promise<RemovedLog> {
  const companies = (await c.query(
    `SELECT co.id::text, co.name, co.role, co.source, co.city, co.state, co.country, co.phone, co.website,
            co.archived_at, co.merged_into_id IS NOT NULL AS merged, m.name AS merged_into,
            (SELECT string_agg(p.email, '; ' ORDER BY p.email) FROM perfume.contact_people p WHERE p.company_id = co.id AND p.email IS NOT NULL) AS emails,
            ev.action AS last_action, ev.detail AS last_detail, ev.created_at AS last_action_at
       FROM perfume.contact_companies co
       LEFT JOIN perfume.contact_companies m ON m.id = co.merged_into_id
       LEFT JOIN LATERAL (SELECT e.action, e.detail::text AS detail, e.created_at FROM perfume.lead_events e
                           WHERE e.company_id = co.id AND e.entity = 'company' ORDER BY e.created_at DESC LIMIT 1) ev ON true
      WHERE co.archived_at IS NOT NULL
      ORDER BY co.archived_at DESC, co.name`)).rows;
  const people = (await c.query(
    `SELECT p.id::text, p.name, p.email, array_to_string(p.other_emails, '; ') AS other_emails, array_to_string(p.phones, '; ') AS phones,
            co.name AS company, co.archived_at IS NOT NULL AS company_removed, p.archived_at,
            ev.action AS last_action, ev.detail AS last_detail
       FROM perfume.contact_people p
       JOIN perfume.contact_companies co ON co.id = p.company_id
       LEFT JOIN LATERAL (SELECT e.action, e.detail::text AS detail FROM perfume.lead_events e
                           WHERE e.entity = 'person' AND e.entity_id = p.id ORDER BY e.created_at DESC LIMIT 1) ev ON true
      WHERE p.archived_at IS NOT NULL
      ORDER BY p.archived_at DESC, p.email NULLS LAST`)).rows;
  const phone_cards = (await c.query(
    `SELECT id::text, name, company_text, array_to_string(phones, '; ') AS phones, array_to_string(emails, '; ') AS emails,
            country, why, archived_at, archive_reason
       FROM perfume.phone_contacts
      WHERE archived_at IS NOT NULL
      ORDER BY archived_at DESC, name`)).rows;
  return { generated_at: new Date().toISOString(), companies, people, phone_cards };
}
