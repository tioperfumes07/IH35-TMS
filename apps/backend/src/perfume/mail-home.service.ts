/**
 * PERFUME — Mail lists home (owner 2026-11-28 21:37 CT "every single module … a home page with kpis, relevant data, graphics").
 * Live counts only, from perfume.mail_accounts / mail_files / mail_runs / mail_rules / mail_send_batches / mail_optouts / vendors.
 * mail_files.status is imported / held / unassigned / duplicate / failed: held and unassigned are the files waiting on the owner.
 */
import type pg from "pg";

export async function mailHome(c: pg.PoolClient) {
  const kpis = (await c.query<{ mailboxes: number; can_send: number; imported_30d: number; held: number; unassigned: number; failed: number;
    last_run_at: string | null; active_rules: number; sends_30d: number; emails_sent_30d: number; opted_out: number }>(
    `SELECT (SELECT count(*)::int FROM perfume.mail_accounts WHERE status = 'connected') AS mailboxes,
            (SELECT count(*)::int FROM perfume.mail_accounts WHERE status = 'connected' AND can_send) AS can_send,
            (SELECT count(*)::int FROM perfume.mail_files WHERE status = 'imported' AND coalesce(received_at, created_at) >= now() - interval '30 days') AS imported_30d,
            (SELECT count(*)::int FROM perfume.mail_files WHERE status = 'held') AS held,
            (SELECT count(*)::int FROM perfume.mail_files WHERE status = 'unassigned') AS unassigned,
            (SELECT count(*)::int FROM perfume.mail_files WHERE status = 'failed') AS failed,
            (SELECT max(coalesce(finished_at, started_at))::text FROM perfume.mail_runs) AS last_run_at,
            (SELECT count(*)::int FROM perfume.mail_rules WHERE active AND NOT ignore) AS active_rules,
            (SELECT count(*)::int FROM perfume.mail_send_batches WHERE started_at >= now() - interval '30 days') AS sends_30d,
            (SELECT coalesce(sum(sent), 0)::int FROM perfume.mail_send_batches WHERE started_at >= now() - interval '30 days') AS emails_sent_30d,
            (SELECT count(*)::int FROM perfume.mail_optouts WHERE removed_at IS NULL) AS opted_out`)).rows[0]!;
  // Files received per week (last 12 weeks), by what happened to them.
  const byWeek = (await c.query<{ week: string; imported: number; waiting: number; duplicate: number }>(
    `SELECT to_char(w, 'YYYY-MM-DD') AS week,
            count(f.id) FILTER (WHERE f.status = 'imported')::int AS imported,
            count(f.id) FILTER (WHERE f.status IN ('held', 'unassigned', 'failed'))::int AS waiting,
            count(f.id) FILTER (WHERE f.status = 'duplicate')::int AS duplicate
       FROM generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') AS w
       LEFT JOIN perfume.mail_files f ON date_trunc('week', coalesce(f.received_at, f.created_at)) = w
      GROUP BY w ORDER BY w`)).rows;
  // Vendors whose lists come by mail: files imported, waiting, the last one received.
  const byVendor = (await c.query<{ vendor: string; imported: number; waiting: number; last_received: string | null }>(
    `SELECT coalesce(v.short_name, v.name) AS vendor,
            count(*) FILTER (WHERE f.status = 'imported')::int AS imported,
            count(*) FILTER (WHERE f.status IN ('held', 'unassigned', 'failed'))::int AS waiting,
            max(coalesce(f.received_at, f.created_at))::text AS last_received
       FROM perfume.mail_files f JOIN perfume.vendors v ON v.id = f.vendor_id
      GROUP BY 1 ORDER BY max(coalesce(f.received_at, f.created_at)) DESC NULLS LAST LIMIT 100`)).rows;
  return { as_of: new Date().toISOString(), kpis, by_week: byWeek, by_vendor: byVendor };
}
