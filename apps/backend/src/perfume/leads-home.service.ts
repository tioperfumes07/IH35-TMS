/**
 * PERFUME — Leads home (owner 2026-11-28 21:09 CT "i need the leads tabs built the main view"; 21:37 CT "every single module must follow
 * the transp app format, a home page for each module with kpis, relevant data, graphics"). Every number is a live count of
 * perfume.contact_companies / contact_people / phone_contacts — nothing stored, nothing typed. Each KPI names the Leads tab it opens.
 */
import type pg from "pg";
import { contactCounts } from "./contacts.service.js";

type Q = pg.PoolClient;

export async function leadsHome(c: Q) {
  const counts = await contactCounts(c);
  const phone = (await c.query<{ total: number; unassigned: number; with_email: number }>(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE assigned_person_id IS NULL AND assigned_company_id IS NULL)::int AS unassigned,
            count(*) FILTER (WHERE assigned_person_id IS NULL AND assigned_company_id IS NULL AND cardinality(emails) > 0)::int AS with_email
       FROM perfume.phone_contacts WHERE archived_at IS NULL`)).rows[0]!;
  // Emails waiting to be put on a company: people still on a lead company (not approved) that have an email.
  const emails = (await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND co.archived_at IS NULL AND co.approved_at IS NULL AND p.email IS NOT NULL`)).rows[0]?.n ?? 0;
  const byCountry = (await c.query<{ country: string; leads: number; approved: number }>(
    `SELECT coalesce(nullif(btrim(country), ''), 'Not set') AS country,
            count(*) FILTER (WHERE approved_at IS NULL)::int AS leads, count(*) FILTER (WHERE approved_at IS NOT NULL)::int AS approved
       FROM perfume.contact_companies WHERE archived_at IS NULL GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 12`)).rows;
  const weeks = (await c.query<{ week: string; added: number; approved: number }>(
    `WITH w AS (SELECT generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') AS wk)
     SELECT to_char(w.wk, 'YYYY-MM-DD') AS week,
            (SELECT count(*)::int FROM perfume.contact_companies co WHERE co.merged_into_id IS NULL AND co.created_at >= w.wk AND co.created_at < w.wk + interval '1 week') AS added,
            (SELECT count(*)::int FROM perfume.contact_companies co WHERE co.approved_at >= w.wk AND co.approved_at < w.wk + interval '1 week') AS approved
       FROM w ORDER BY w.wk`)).rows;
  const bySource = (await c.query<{ source: string; n: number }>(
    `SELECT coalesce(nullif(btrim(source), ''), 'Not set') AS source, count(*)::int AS n FROM perfume.contact_companies
      WHERE archived_at IS NULL AND approved_at IS NULL GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`)).rows;
  return {
    as_of: new Date().toISOString(),
    kpis: {
      leads: counts.leads, approval_waiting: counts.leads, leads_phone: counts.leads_phone, leads_email: counts.leads_email,
      leads_leaked: counts.leads_leaked, leads_research: counts.leads_research, approved_customers: counts.approved_customers,
      approved_vendors: counts.approved_vendors, needs_email: counts.needs_email, unclassified: counts.unclassified,
      phone_total: phone.total, phone_unassigned: phone.unassigned, phone_unassigned_with_email: phone.with_email, emails_to_assign: emails,
      people: counts.people,
    },
    by_country: byCountry, weeks, by_source: bySource,
  };
}
