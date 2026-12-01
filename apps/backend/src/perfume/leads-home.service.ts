/**
 * PERFUME — Leads home (owner 2026-11-28 21:09 CT "i need the leads tabs built the main view"; 21:37 CT "every single module must follow
 * the transp app format, a home page for each module with kpis, relevant data, graphics"). Every number is a live count of
 * perfume.contact_companies / contact_people / phone_contacts — nothing stored, nothing typed. Each KPI names the Leads tab it opens.
 */
import type pg from "pg";
import { MINE_SQL, ORIGIN_SQL, RESEARCH_SQL } from "./contacts.service.js";

type Q = pg.PoolClient;

export async function leadsHome(c: Q) {
  // Single CTE query replaces 7 serial round-trips (contactCounts=2 + 5 more); needs_email N+1 NOT EXISTS
  // replaced by has_email pre-aggregation; weeks correlated subqueries replaced by wk_added/wk_approved joins.
  type CoRow = { companies: number; vendors: number; customers: number; both: number; unclassified: number; leads: number; leads_mine: number; leads_research: number; leads_phone: number; leads_email: number; leads_leaked: number; deleted: number; approved_customers: number; approved_vendors: number; from_google: number; needs_email: number };
  type PeRow = { people: number; with_email: number; phone_only: number };
  type PhRow = { total: number; unassigned: number; with_email: number };
  const row = (await c.query<{
    co: CoRow; pe: PeRow; ph: PhRow; emails_n: number;
    by_country: Array<{ country: string; leads: number; approved: number }>;
    weeks: Array<{ week: string; added: number; approved: number }>;
    by_source: Array<{ source: string; n: number }>;
  }>(`
    WITH
      has_email AS (
        SELECT DISTINCT company_id FROM perfume.contact_people WHERE email IS NOT NULL AND archived_at IS NULL
      ),
      co_agg AS (
        SELECT count(*)::int AS companies,
               count(*) FILTER (WHERE role = 'vendor')::int AS vendors,
               count(*) FILTER (WHERE role = 'customer')::int AS customers,
               count(*) FILTER (WHERE role = 'both')::int AS both,
               count(*) FILTER (WHERE role IS NULL)::int AS unclassified,
               count(*) FILTER (WHERE approved_at IS NULL)::int AS leads,
               count(*) FILTER (WHERE approved_at IS NULL AND ${MINE_SQL})::int AS leads_mine,
               count(*) FILTER (WHERE approved_at IS NULL AND ${RESEARCH_SQL})::int AS leads_research,
               count(*) FILTER (WHERE approved_at IS NULL AND ${ORIGIN_SQL.phone})::int AS leads_phone,
               count(*) FILTER (WHERE approved_at IS NULL AND ${ORIGIN_SQL.email})::int AS leads_email,
               count(*) FILTER (WHERE approved_at IS NULL AND ${ORIGIN_SQL.leaked})::int AS leads_leaked,
               (SELECT count(*)::int FROM perfume.contact_companies d WHERE d.archived_at IS NOT NULL AND d.merged_into_id IS NULL) AS deleted,
               count(*) FILTER (WHERE approved_at IS NOT NULL AND role IN ('customer', 'both'))::int AS approved_customers,
               count(*) FILTER (WHERE approved_at IS NOT NULL AND role IN ('vendor', 'both'))::int AS approved_vendors,
               count(*) FILTER (WHERE source = 'Google')::int AS from_google,
               count(*) FILTER (WHERE co.id NOT IN (SELECT company_id FROM has_email))::int AS needs_email
          FROM perfume.contact_companies co WHERE co.archived_at IS NULL
      ),
      pe_agg AS (
        SELECT count(*)::int AS people, count(*) FILTER (WHERE email IS NOT NULL)::int AS with_email,
               count(*) FILTER (WHERE email IS NULL)::int AS phone_only
          FROM perfume.contact_people WHERE archived_at IS NULL
      ),
      ph_agg AS (
        SELECT count(*)::int AS total,
               count(*) FILTER (WHERE assigned_person_id IS NULL AND assigned_company_id IS NULL)::int AS unassigned,
               count(*) FILTER (WHERE assigned_person_id IS NULL AND assigned_company_id IS NULL AND cardinality(emails) > 0)::int AS with_email
          FROM perfume.phone_contacts WHERE archived_at IS NULL
      ),
      em_agg AS (
        SELECT count(*)::int AS n FROM perfume.contact_people p
          JOIN perfume.contact_companies co ON co.id = p.company_id
         WHERE p.archived_at IS NULL AND co.archived_at IS NULL AND co.approved_at IS NULL AND p.email IS NOT NULL
      ),
      bc_agg AS (
        SELECT coalesce(nullif(btrim(country), ''), 'Not set') AS country,
               count(*) FILTER (WHERE approved_at IS NULL)::int AS leads,
               count(*) FILTER (WHERE approved_at IS NOT NULL)::int AS approved
          FROM perfume.contact_companies WHERE archived_at IS NULL GROUP BY 1
      ),
      wk_range AS (
        SELECT generate_series(date_trunc('week', now()) - interval '11 weeks',
                               date_trunc('week', now()), interval '1 week') AS w
      ),
      wk_added AS (
        SELECT date_trunc('week', created_at) AS w, count(*)::int AS n
          FROM perfume.contact_companies
         WHERE merged_into_id IS NULL
           AND created_at >= date_trunc('week', now()) - interval '11 weeks'
           AND created_at < date_trunc('week', now()) + interval '1 week'
         GROUP BY 1
      ),
      wk_approved AS (
        SELECT date_trunc('week', approved_at) AS w, count(*)::int AS n
          FROM perfume.contact_companies
         WHERE approved_at IS NOT NULL
           AND approved_at >= date_trunc('week', now()) - interval '11 weeks'
           AND approved_at < date_trunc('week', now()) + interval '1 week'
         GROUP BY 1
      ),
      bs_agg AS (
        SELECT coalesce(nullif(btrim(source), ''), 'Not set') AS source, count(*)::int AS n
          FROM perfume.contact_companies WHERE archived_at IS NULL AND approved_at IS NULL GROUP BY 1
      )
    SELECT
      (SELECT row_to_json(c2) FROM co_agg c2) AS co,
      (SELECT row_to_json(p) FROM pe_agg p) AS pe,
      (SELECT row_to_json(ph) FROM ph_agg ph) AS ph,
      (SELECT n FROM em_agg) AS emails_n,
      (SELECT coalesce(json_agg(bc ORDER BY (bc.leads + bc.approved) DESC, bc.country), '[]'::json)
         FROM (SELECT * FROM bc_agg ORDER BY (leads + approved) DESC, country LIMIT 12) bc) AS by_country,
      (SELECT coalesce(json_agg(w ORDER BY w.week), '[]'::json)
         FROM (SELECT to_char(r.w, 'YYYY-MM-DD') AS week, coalesce(a.n, 0) AS added, coalesce(ap.n, 0) AS approved
                 FROM wk_range r
                 LEFT JOIN wk_added a ON a.w = r.w
                 LEFT JOIN wk_approved ap ON ap.w = r.w
                ORDER BY r.w) w) AS weeks,
      (SELECT coalesce(json_agg(bs ORDER BY bs.n DESC, bs.source), '[]'::json)
         FROM (SELECT * FROM bs_agg ORDER BY n DESC, source LIMIT 10) bs) AS by_source`)).rows[0]!;

  const counts = { ...row.co, ...row.pe };
  const phone = row.ph;
  const emails = row.emails_n;
  return {
    as_of: new Date().toISOString(),
    kpis: {
      leads: counts.leads, approval_waiting: counts.leads, leads_phone: counts.leads_phone, leads_email: counts.leads_email,
      leads_leaked: counts.leads_leaked, leads_research: counts.leads_research, approved_customers: counts.approved_customers,
      approved_vendors: counts.approved_vendors, needs_email: counts.needs_email, unclassified: counts.unclassified,
      phone_total: phone.total, phone_unassigned: phone.unassigned, phone_unassigned_with_email: phone.with_email, emails_to_assign: emails,
      people: counts.people,
    },
    by_country: row.by_country ?? [], weeks: row.weeks ?? [], by_source: row.by_source ?? [],
  };
}
