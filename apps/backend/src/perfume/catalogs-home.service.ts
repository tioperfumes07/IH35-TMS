/**
 * PERFUME — Catalogs home (L.57.3, owner 2026-11-29).
 * Counts from perfume.catalog_values + person_titles + contact_people.
 * Verified on real DB: catalog_values 13 kinds 154 active; person_titles 78; contact_people 4 with division.
 */
import type pg from "pg";

export async function catalogsHome(c: pg.PoolClient) {
  const { rows: kindRows } = await c.query<{
    kind: string; total: number; archived: number; duplicates: number;
  }>(`
    WITH active AS (
      SELECT kind, lower(btrim(value)) AS norm
      FROM perfume.catalog_values WHERE archived_at IS NULL
    ),
    dup_counts AS (
      SELECT kind, count(*) FILTER (WHERE cnt > 1)::int AS dup_groups
      FROM (SELECT kind, norm, count(*) AS cnt FROM active GROUP BY 1, 2) t
      GROUP BY 1
    )
    SELECT
      cv.kind,
      count(*) FILTER (WHERE cv.archived_at IS NULL)::int AS total,
      count(*) FILTER (WHERE cv.archived_at IS NOT NULL)::int AS archived,
      coalesce(dc.dup_groups, 0)::int AS duplicates
    FROM perfume.catalog_values cv
    LEFT JOIN dup_counts dc ON dc.kind = cv.kind
    GROUP BY cv.kind, dc.dup_groups
    ORDER BY cv.kind
  `);

  const { rows: dupRows } = await c.query<{ kind: string; value: string; count: number }>(`
    SELECT kind, value, count(*)::int AS count
    FROM perfume.catalog_values
    WHERE archived_at IS NULL
    GROUP BY kind, lower(btrim(value)), value
    HAVING count(*) > 1
    ORDER BY kind, count DESC
    LIMIT 50
  `);

  const { rows: titlesRows } = await c.query<{ total: number; unlinked: number; departments: number }>(`
    SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE archived_at IS NULL)::int - coalesce(
        (SELECT count(DISTINCT title_id) FROM perfume.contact_people WHERE title_id IS NOT NULL)::int, 0
      ) AS unlinked,
      count(DISTINCT department) FILTER (WHERE department IS NOT NULL AND department <> '')::int AS departments
    FROM perfume.person_titles
    WHERE archived_at IS NULL
  `);

  const { rows: divRows } = await c.query<{ division: string; people: number }>(`
    SELECT division, count(*)::int AS people
    FROM perfume.contact_people
    WHERE archived_at IS NULL AND division IS NOT NULL AND division <> ''
    GROUP BY division
    ORDER BY people DESC
  `);

  const totals = {
    total_values: kindRows.reduce((s, r) => s + r.total, 0),
    total_archived: kindRows.reduce((s, r) => s + r.archived, 0),
    total_kinds: kindRows.length,
    total_duplicates: kindRows.reduce((s, r) => s + r.duplicates, 0),
    person_titles: titlesRows[0]?.total ?? 0,
    person_titles_unlinked: titlesRows[0]?.unlinked ?? 0,
    title_departments: titlesRows[0]?.departments ?? 0,
    divisions: divRows.length,
  };

  return {
    as_of: new Date().toISOString(),
    kpis: totals,
    by_kind: kindRows,
    duplicate_details: dupRows,
    divisions: divRows,
  };
}
