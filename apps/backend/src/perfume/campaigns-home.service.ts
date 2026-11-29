/**
 * PERFUME — Campaigns home (L.55, owner 2026-11-28 21:37 CT).
 * Live counts from perfume.campaigns + campaign_batches + mail_send_batches.
 */
import type pg from "pg";

export async function campaignsHome(c: pg.PoolClient) {
  const kpis = (await c.query<{ total: number; sent: number; draft: number; opted_out: number }>(
    `SELECT
       count(*)::int AS total,
       count(*) FILTER (WHERE c.status = 'sent')::int AS sent,
       count(*) FILTER (WHERE c.status = 'draft')::int AS draft,
       (SELECT count(*)::int FROM perfume.contact_people WHERE opt_out = true AND archived_at IS NULL) AS opted_out
     FROM perfume.campaigns c WHERE c.archived_at IS NULL`)).rows[0] ?? { total: 0, sent: 0, draft: 0, opted_out: 0 };

  const recentBatches = (await c.query<{ id: string; name: string; status: string; sent_at: string | null; recipients: number }>(
    `SELECT c.id::text, c.name, c.status,
            (SELECT max(b.sent_at) FROM perfume.campaign_batches cb JOIN perfume.mail_send_batches b ON b.id = cb.batch_id WHERE cb.campaign_id = c.id) AS sent_at,
            (SELECT coalesce(sum(b.recipient_count), 0)::int FROM perfume.campaign_batches cb JOIN perfume.mail_send_batches b ON b.id = cb.batch_id WHERE cb.campaign_id = c.id) AS recipients
       FROM perfume.campaigns c WHERE c.archived_at IS NULL AND c.status IN ('sent','sending')
      ORDER BY sent_at DESC NULLS LAST LIMIT 20`)).rows;

  const byMonth = (await c.query<{ month: string; sent: number; recipients: number }>(
    `SELECT to_char(date_trunc('month', b.sent_at), 'YYYY-MM') AS month,
            count(DISTINCT cb.campaign_id)::int AS sent,
            coalesce(sum(b.recipient_count), 0)::int AS recipients
       FROM perfume.mail_send_batches b
       JOIN perfume.campaign_batches cb ON cb.batch_id = b.id
      WHERE b.sent_at >= now() - interval '12 months'
      GROUP BY 1 ORDER BY 1`)).rows;

  return { as_of: new Date().toISOString(), kpis, recent_batches: recentBatches, by_month: byMonth };
}
