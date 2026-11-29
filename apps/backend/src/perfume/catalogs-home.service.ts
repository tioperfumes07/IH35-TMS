/**
 * PERFUME — Catalogs home (owner 2026-11-28 21:37 CT: a home page for each module). Read-only counts of perfume.catalog_values by kind
 * (owner 19:58 CT: he cleans the catalogs himself — this page changes nothing).
 */
import type pg from "pg";

export async function catalogsHome(c: pg.PoolClient) {
  const kpis = (await c.query<{ kinds: number; values: number; archived: number; added_7d: number }>(
    `SELECT count(DISTINCT kind) FILTER (WHERE archived_at IS NULL)::int AS kinds,
            count(*) FILTER (WHERE archived_at IS NULL)::int AS values,
            count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived,
            count(*) FILTER (WHERE archived_at IS NULL AND created_at >= now() - interval '7 days')::int AS added_7d
       FROM perfume.catalog_values`)).rows[0]!;
  const byKind = (await c.query<{ kind: string; values: number; archived: number; last_added: string | null }>(
    `SELECT kind, count(*) FILTER (WHERE archived_at IS NULL)::int AS values, count(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived,
            max(created_at)::text AS last_added
       FROM perfume.catalog_values GROUP BY kind ORDER BY count(*) FILTER (WHERE archived_at IS NULL) DESC, kind`)).rows;
  return { as_of: new Date().toISOString(), kpis, by_kind: byKind };
}
