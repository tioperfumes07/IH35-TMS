/**
 * PERFUME — Mail lists home (L.57.3, owner 2026-11-29).
 * Counts from perfume.mail_files + mail_accounts + vendors.
 * Verified on real DB: mail_files 115 (7d) 350 (30d); mail_accounts 2; 5 vendor groups.
 */
import type pg from "pg";

export async function mailHome(c: pg.PoolClient) {
  const { rows: kpiRows } = await c.query<{
    total_7d: number; total_30d: number; total_all: number;
    pending_7d: number; pending_30d: number;
    imported_7d: number; imported_30d: number;
    ignored_7d: number; unmatched_7d: number;
  }>(`
    SELECT
      count(*) FILTER (WHERE received_at >= now() - interval '7 days')::int AS total_7d,
      count(*) FILTER (WHERE received_at >= now() - interval '30 days')::int AS total_30d,
      count(*)::int AS total_all,
      count(*) FILTER (WHERE status = 'pending' AND received_at >= now() - interval '7 days')::int AS pending_7d,
      count(*) FILTER (WHERE status = 'pending' AND received_at >= now() - interval '30 days')::int AS pending_30d,
      count(*) FILTER (WHERE status = 'imported' AND received_at >= now() - interval '7 days')::int AS imported_7d,
      count(*) FILTER (WHERE status = 'imported' AND received_at >= now() - interval '30 days')::int AS imported_30d,
      count(*) FILTER (WHERE status = 'ignored' AND received_at >= now() - interval '7 days')::int AS ignored_7d,
      count(*) FILTER (WHERE vendor_id IS NULL AND received_at >= now() - interval '7 days')::int AS unmatched_7d
    FROM perfume.mail_files
  `);

  const { rows: accountRows } = await c.query<{ total: number; connected: number }>(`
    SELECT count(*)::int AS total, count(*) FILTER (WHERE status = 'active')::int AS connected
    FROM perfume.mail_accounts
  `);

  const { rows: vendorRows } = await c.query<{
    vendor_id: string | null; vendor_name: string; lists: number; imported: number; pending: number;
  }>(`
    SELECT
      f.vendor_id::text,
      coalesce(v.name, '(unmatched)') AS vendor_name,
      count(*)::int AS lists,
      count(*) FILTER (WHERE f.status = 'imported')::int AS imported,
      count(*) FILTER (WHERE f.status = 'pending')::int AS pending
    FROM perfume.mail_files f
    LEFT JOIN perfume.vendors v ON v.id = f.vendor_id
    WHERE f.received_at >= now() - interval '30 days'
    GROUP BY f.vendor_id, v.name
    ORDER BY lists DESC
    LIMIT 15
  `);

  const { rows: weekRows } = await c.query<{ week: string; received: number; imported: number }>(`
    SELECT
      to_char(w.week, 'MM/DD') AS week,
      coalesce(count(f.id)::int, 0) AS received,
      coalesce(count(f.id) FILTER (WHERE f.status = 'imported')::int, 0) AS imported
    FROM generate_series(
      date_trunc('week', now()) - interval '7 weeks',
      date_trunc('week', now()),
      interval '1 week'
    ) AS w(week)
    LEFT JOIN perfume.mail_files f
      ON date_trunc('week', f.received_at) = w.week
    GROUP BY w.week ORDER BY w.week
  `);

  const { rows: pendingRows } = await c.query<{
    id: string; file_name: string; sender: string; received_at: string; vendor_name: string | null;
  }>(`
    SELECT f.id, f.file_name, f.sender, f.received_at::text, v.name AS vendor_name
    FROM perfume.mail_files f
    LEFT JOIN perfume.vendors v ON v.id = f.vendor_id
    WHERE f.status = 'pending'
    ORDER BY f.received_at DESC
    LIMIT 20
  `);

  const { rows: acctDetailRows } = await c.query<{
    email: string; status: string; last_checked_at: string | null; can_send: boolean;
  }>(`
    SELECT email, status, last_checked_at::text, can_send
    FROM perfume.mail_accounts
    ORDER BY email
  `);

  const kpi = kpiRows[0]!;

  return {
    as_of: new Date().toISOString(),
    kpis: {
      ...kpi,
      accounts_connected: accountRows[0]?.connected ?? 0,
      accounts_total: accountRows[0]?.total ?? 0,
    },
    by_vendor: vendorRows,
    by_week: weekRows,
    pending: pendingRows,
    accounts: acctDetailRows,
  };
}
