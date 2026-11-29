/**
 * PERFUME — Shows home (L.55, owner 2026-11-28 21:37 CT).
 * Live counts from perfume.trade_shows + trade_show_contacts.
 */
import type pg from "pg";

export async function showsHome(c: pg.PoolClient) {
  const kpis = (await c.query<{ total: number; upcoming: number; past: number; total_contacts: number }>(
    `SELECT
       count(*)::int AS total,
       count(*) FILTER (WHERE s.starts_on >= current_date)::int AS upcoming,
       count(*) FILTER (WHERE s.starts_on < current_date)::int AS past,
       (SELECT count(*)::int FROM perfume.trade_show_contacts WHERE archived_at IS NULL) AS total_contacts
     FROM perfume.trade_shows s WHERE s.archived_at IS NULL`)).rows[0] ?? { total: 0, upcoming: 0, past: 0, total_contacts: 0 };

  const rows = (await c.query<{ id: string; name: string; starts_on: string | null; ends_on: string | null; city: string | null; contacts: number; with_email: number }>(
    `SELECT s.id::text, s.name, s.starts_on::text, s.ends_on::text, s.city,
            (SELECT count(*)::int FROM perfume.trade_show_contacts x WHERE x.show_id = s.id AND x.archived_at IS NULL) AS contacts,
            (SELECT count(*)::int FROM perfume.trade_show_contacts x JOIN perfume.contact_people p ON p.id = x.person_id WHERE x.show_id = s.id AND x.archived_at IS NULL AND p.email IS NOT NULL) AS with_email
       FROM perfume.trade_shows s
      WHERE s.archived_at IS NULL
      ORDER BY s.starts_on DESC NULLS LAST LIMIT 50`)).rows;

  return { as_of: new Date().toISOString(), kpis, rows };
}
