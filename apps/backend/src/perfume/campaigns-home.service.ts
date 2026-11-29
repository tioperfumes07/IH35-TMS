/**
 * PERFUME — Campaigns home (L.55, owner 2026-11-28 21:37 CT).
 * Live counts from perfume.campaigns + campaign_batches + mail_send_batches.
 */
import type pg from "pg";

export async function campaignsHome(c: pg.PoolClient) {
  // Real schema (measured): perfume.campaigns carries status (draft|scheduled|sending|sent|stopped|failed) and its own counts
  // (recipients, sent, skipped, failed, started_at, finished_at); opted-out people = contact_people.opted_out_at.
  const kpis = (await c.query<{ total: number; sent: number; draft: number; opted_out: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE status = 'sent')::int AS sent,
            count(*) FILTER (WHERE status IN ('draft', 'scheduled'))::int AS draft,
            (SELECT count(*)::int FROM perfume.contact_people WHERE opted_out_at IS NOT NULL AND archived_at IS NULL) AS opted_out
       FROM perfume.campaigns WHERE archived_at IS NULL`)).rows[0] ?? { total: 0, sent: 0, draft: 0, opted_out: 0 };
  const recentBatches = (await c.query<{ id: string; name: string; status: string; sent_at: string | null; recipients: number }>(
    `SELECT id::text, name, status, coalesce(finished_at, started_at)::text AS sent_at, coalesce(sent, 0)::int AS recipients
       FROM perfume.campaigns WHERE archived_at IS NULL ORDER BY coalesce(finished_at, started_at, created_at) DESC LIMIT 20`)).rows;
  const byMonth = (await c.query<{ month: string; sent: number; recipients: number }>(
    `WITH m AS (SELECT generate_series(date_trunc('month', now()) - interval '11 months', date_trunc('month', now()), interval '1 month') AS mo)
     SELECT to_char(m.mo, 'YYYY-MM') AS month,
            (SELECT count(*)::int FROM perfume.campaigns x WHERE x.archived_at IS NULL AND x.started_at >= m.mo AND x.started_at < m.mo + interval '1 month') AS sent,
            (SELECT coalesce(sum(x.sent), 0)::int FROM perfume.campaigns x WHERE x.archived_at IS NULL AND x.started_at >= m.mo AND x.started_at < m.mo + interval '1 month') AS recipients
       FROM m ORDER BY m.mo`)).rows;
  return { as_of: new Date().toISOString(), kpis, recent_batches: recentBatches, by_month: byMonth };
}
