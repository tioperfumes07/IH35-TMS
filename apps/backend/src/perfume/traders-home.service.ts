/**
 * PERFUME — Traders home (L.55, owner 2026-11-28 21:37 CT).
 * Traders = vendors we also sell to (role both) or typed Trader (vendor_type / customer_type, owner 11-27 17:22 CT). Live counts.
 */
import type pg from "pg";

export async function tradersHome(c: pg.PoolClient) {
  const kpis = (await c.query<{ total: number; with_email: number; sent_lists: number; approved: number }>(
    `SELECT
       count(*)::int AS total,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.contact_people p WHERE p.company_id = co.id AND p.email IS NOT NULL AND p.archived_at IS NULL))::int AS with_email,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.contact_people p WHERE p.company_id = co.id AND p.sent_lists = true AND p.archived_at IS NULL))::int AS sent_lists,
       count(*) FILTER (WHERE co.approved_at IS NOT NULL)::int AS approved
     FROM perfume.contact_companies co
    WHERE co.archived_at IS NULL AND (co.role = 'both' OR co.vendor_type ILIKE 'trader%' OR co.customer_type ILIKE 'trader%')`)).rows[0] ?? { total: 0, with_email: 0, sent_lists: 0, approved: 0 };

  const rows = (await c.query<{ id: string; name: string; city: string | null; country: string | null; with_email: boolean; sent_lists: boolean; approved: boolean }>(
    `SELECT co.id::text, co.name,
            co.city, co.country,
            EXISTS (SELECT 1 FROM perfume.contact_people p WHERE p.company_id = co.id AND p.email IS NOT NULL AND p.archived_at IS NULL) AS with_email,
            EXISTS (SELECT 1 FROM perfume.contact_people p WHERE p.company_id = co.id AND p.sent_lists = true AND p.archived_at IS NULL) AS sent_lists,
            (co.approved_at IS NOT NULL) AS approved
       FROM perfume.contact_companies co
      WHERE co.archived_at IS NULL AND (co.role = 'both' OR co.vendor_type ILIKE 'trader%' OR co.customer_type ILIKE 'trader%')
      ORDER BY co.name LIMIT 100`)).rows;

  return { as_of: new Date().toISOString(), kpis, rows };
}
