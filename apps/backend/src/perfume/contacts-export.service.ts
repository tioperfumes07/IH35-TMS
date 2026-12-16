/**
 * ROUND 141.1 — bulk read and one count for the contacts desk.
 *   exportCompanies      — one row per live company, 2,000 a page, keyset cursor on id (measured need: reading 1,229 companies one
 *                          by one took 55 minutes under the per-minute request limit).
 *   contactsCompleteness — the one count the dashboard and the lead both read, so the numbers cannot differ.
 * "Live" = not archived and not merged into another company. "Blank" = NULL, empty, or the literal "Not verified".
 * Read only: nothing here writes.
 */
import type pg from "pg";
import { z } from "zod";
import { companyDisplayName } from "./company-display-name.js";

type Db = Pick<pg.PoolClient, "query">;

export const EXPORT_PAGE_MAX = 2000;
/** A field with nothing usable in it: NULL, empty, or the placeholder "Not verified". */
export const blankSql = (col: string) => `(${col} IS NULL OR btrim(${col}) = '' OR lower(btrim(${col})) = 'not verified')`;
/** A live company row (alias co). */
export const LIVE_COMPANY_SQL = `co.archived_at IS NULL AND co.merged_into_id IS NULL`;
/** A person with a real name (alias p): not archived, name not blank and not an email address. */
export const NAMED_PERSON_SQL = `p.archived_at IS NULL AND NOT ${blankSql("p.name")} AND p.name NOT LIKE '%@%'`;

export const exportQuery = z.object({
  since: z.string().datetime({ offset: true }).optional(),
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(EXPORT_PAGE_MAX).default(EXPORT_PAGE_MAX),
  // ROUND 144.2: archived=1 returns the set-aside companies ("Not relevant" on Sort contacts) instead of the live ones.
  archived: z.enum(["1"]).optional(),
  // ROUND 146.2: records=1 adds, for each live company, the hard business records on file (which side of the business it is on).
  records: z.enum(["1"]).optional(),
});
export type ExportCompanyRow = {
  id: string; contact_code: number | null; legal_name: string | null; display_name?: string; name: string; name_is_email: boolean; phone: string | null; other_phones: string[]; address: string | null; city: string | null; state: string | null;
  zip: string | null; country: string | null; website: string | null; facebook: string | null; instagram: string | null; role: string | null; source_kind: string | null;
  merged_into_id: string | null; archived_at: string | null; approved?: boolean; quotes?: number; sales_orders?: number; mailings_sent?: number; purchase_orders?: number;
  vendor_price_lists?: number; has_vendor_record?: boolean; people_count: number; named_people_count: number; emails: string[]; updated_at: string;
};

/**
 * ROUND 146.2 — the hard business records of a company (alias co), each a count. Customer side: quotes and sales orders made out to it, mailings
 * (price lists) sent to its people. Vendor side: purchase orders placed with its vendor record, price lists held from it. Read only.
 */
export const BUSINESS_RECORDS_SQL = `
            (co.approved_at IS NOT NULL) AS approved,
            (SELECT count(*)::int FROM perfume.quotes q WHERE q.company_id = co.id AND q.archived_at IS NULL) AS quotes,
            (SELECT count(*)::int FROM perfume.sales_orders o WHERE o.company_id = co.id AND o.archived_at IS NULL) AS sales_orders,
            (SELECT count(*)::int FROM perfume.contact_people p JOIN perfume.mail_sends s ON s.to_email = lower(p.email) AND s.status = 'sent' WHERE p.company_id = co.id) AS mailings_sent,
            (SELECT count(*)::int FROM perfume.vendors v JOIN perfume.purchase_orders po ON po.vendor_id = v.id AND po.archived_at IS NULL WHERE v.company_id = co.id) AS purchase_orders,
            (SELECT count(*)::int FROM perfume.vendors v JOIN perfume.price_lists pl ON pl.vendor_id = v.id WHERE v.company_id = co.id) AS vendor_price_lists,
            EXISTS (SELECT 1 FROM perfume.vendors v WHERE v.company_id = co.id AND v.archived_at IS NULL) AS has_vendor_record,`;

/** One page of live companies in id order. `next_cursor` is the last id of the page when more rows follow, else null. */
export async function exportCompanies(c: Db, x: z.infer<typeof exportQuery>): Promise<{ rows: ExportCompanyRow[]; next_cursor: string | null }> {
  const rows = (await c.query<ExportCompanyRow>(
    `SELECT co.id::text, co.contact_code, co.legal_name, co.name, (co.name LIKE '%@%') AS name_is_email, co.phone, co.other_phones, co.address, co.city, co.state, co.zip, co.country,
            co.website, co.facebook, co.instagram, co.role, co.source_kind, co.merged_into_id::text, co.archived_at,${x.records ? BUSINESS_RECORDS_SQL : ""}
            coalesce(pp.people_count, 0)::int AS people_count, coalesce(pp.named_people_count, 0)::int AS named_people_count,
            coalesce(pp.emails, '{}') AS emails, co.updated_at
       FROM perfume.contact_companies co
       LEFT JOIN LATERAL (
         SELECT count(*) AS people_count,
                count(*) FILTER (WHERE ${NAMED_PERSON_SQL}) AS named_people_count,
                (array_agg(p.email ORDER BY p.email) FILTER (WHERE p.email IS NOT NULL))[1:5] AS emails
           FROM perfume.contact_people p
          WHERE p.company_id = co.id AND p.archived_at IS NULL
       ) pp ON true
      WHERE ${LIVE_COMPANY_SQL}
        AND ($1::timestamptz IS NULL OR co.updated_at >= $1::timestamptz)
        AND ($2::uuid IS NULL OR co.id > $2::uuid)
      ORDER BY co.id
      LIMIT $3`, [x.since ?? null, x.cursor ?? null, x.limit + 1])).rows;
  const more = rows.length > x.limit;
  const page = (more ? rows.slice(0, x.limit) : rows).map((r) => ({ ...r, display_name: companyDisplayName(r.name, r.legal_name, r.contact_code) }));
  return { rows: page, next_cursor: more ? page[page.length - 1]!.id : null };
}

/** A set-aside company row (alias co): archived and not merged — the "Not relevant" number on Sort contacts. */
export const SET_ASIDE_COMPANY_SQL = `co.archived_at IS NOT NULL AND co.merged_into_id IS NULL`;
export type ArchivedCompanyRow = {
  id: string; company_id: string; name: string; phone: string | null; source_kind: string | null; role: string | null; archived_at: string; was_approved: boolean;
  emails: string[]; people: string[]; has_quote: boolean; has_sales_order: boolean; has_purchase_order: boolean; was_sent_a_mailing: boolean;
  research_applied_last_36h: boolean; in_leaked_list: boolean; from_owner_phone_contact: boolean; set_aside_action: string | null; set_aside_how: string | null;
  set_aside_from_upload: boolean; set_aside_by: string | null;
};

/**
 * ROUND 144.2 — one page of set-aside companies in id order, with what the review needs: every email and name of their people (archived with the
 * company, so the archived people are read), business on file, leak list, a research value applied in the last 36 hours, and the last audit event
 * that archived it (who, how, from an upload or not). Read only.
 */
export async function exportArchivedCompanies(c: Db, x: z.infer<typeof exportQuery>): Promise<{ rows: ArchivedCompanyRow[]; next_cursor: string | null }> {
  const rows = (await c.query<ArchivedCompanyRow>(
    `SELECT co.id::text, co.id::text AS company_id, co.name, co.phone, co.source_kind, co.role, co.archived_at, (co.approved_at IS NOT NULL) AS was_approved,
            coalesce((SELECT array_agg(DISTINCT lower(p.email)) FROM perfume.contact_people p WHERE p.company_id = co.id AND p.email IS NOT NULL), '{}') AS emails,
            coalesce((SELECT array_agg(DISTINCT p.name) FROM perfume.contact_people p WHERE p.company_id = co.id AND p.name IS NOT NULL AND p.name NOT LIKE '%@%'), '{}') AS people,
            EXISTS (SELECT 1 FROM perfume.quotes q WHERE q.company_id = co.id) AS has_quote,
            EXISTS (SELECT 1 FROM perfume.sales_orders o WHERE o.company_id = co.id) AS has_sales_order,
            EXISTS (SELECT 1 FROM perfume.vendors v JOIN perfume.purchase_orders po ON po.vendor_id = v.id WHERE v.company_id = co.id) AS has_purchase_order,
            EXISTS (SELECT 1 FROM perfume.contact_people p JOIN perfume.mail_sends s ON s.to_email = lower(p.email) AND s.status = 'sent' WHERE p.company_id = co.id) AS was_sent_a_mailing,
            EXISTS (SELECT 1 FROM perfume.research_candidates rc WHERE rc.company_id = co.id AND rc.decision = 'applied' AND rc.decided_at >= now() - interval '36 hours') AS research_applied_last_36h,
            EXISTS (SELECT 1 FROM perfume.contact_origins o WHERE o.company_id = co.id AND o.source_kind IN ('Leaked email', 'Shared list (Kumar)')) AS in_leaked_list,
            EXISTS (SELECT 1 FROM perfume.phone_contacts pc JOIN perfume.contact_people p ON p.id = pc.assigned_person_id WHERE p.company_id = co.id) AS from_owner_phone_contact,
            ev.action AS set_aside_action, ev.how AS set_aside_how, (ev.upload_id IS NOT NULL) AS set_aside_from_upload, ev.created_by::text AS set_aside_by
       FROM perfume.contact_companies co
       LEFT JOIN LATERAL (
         SELECT e.action, e.detail->>'how' AS how, e.upload_id, e.created_by
           FROM perfume.lead_events e
          WHERE e.entity = 'company' AND e.entity_id = co.id AND e.action IN ('deleted', 'archived_in_excel', 'archived_removed_check')
          ORDER BY e.created_at DESC LIMIT 1
       ) ev ON true
      WHERE ${SET_ASIDE_COMPANY_SQL}
        AND ($1::timestamptz IS NULL OR co.updated_at >= $1::timestamptz)
        AND ($2::uuid IS NULL OR co.id > $2::uuid)
      ORDER BY co.id
      LIMIT $3`, [x.since ?? null, x.cursor ?? null, x.limit + 1])).rows;
  const more = rows.length > x.limit;
  const page = more ? rows.slice(0, x.limit) : rows;
  return { rows: page, next_cursor: more ? page[page.length - 1]!.id : null };
}

export const completenessQuery = z.object({ source_kind: z.string().trim().min(1).max(120).optional() });
export type Completeness = { source_kind: string | null; total_live: number; complete: number; missing_phone: number; missing_address: number; missing_website: number;
  no_named_person: number; email_named: number };

/** Counts over live companies; `complete` = phone + address + website + at least one named person. */
export async function contactsCompleteness(c: Db, x: z.infer<typeof completenessQuery>): Promise<Completeness> {
  const r = (await c.query<Record<string, string>>(
    `WITH live AS (
       SELECT co.id, co.name, ${blankSql("co.phone")} AS no_phone, ${blankSql("co.address")} AS no_address, ${blankSql("co.website")} AS no_website,
              NOT EXISTS (SELECT 1 FROM perfume.contact_people p WHERE p.company_id = co.id AND ${NAMED_PERSON_SQL}) AS no_named
         FROM perfume.contact_companies co
        WHERE ${LIVE_COMPANY_SQL}
          AND ($1::text IS NULL OR co.source_kind = $1::text
               OR EXISTS (SELECT 1 FROM perfume.contact_origins o WHERE o.company_id = co.id AND o.source_kind = $1::text)))
     SELECT count(*)::text AS total_live,
            count(*) FILTER (WHERE NOT no_phone AND NOT no_address AND NOT no_website AND NOT no_named)::text AS complete,
            count(*) FILTER (WHERE no_phone)::text AS missing_phone,
            count(*) FILTER (WHERE no_address)::text AS missing_address,
            count(*) FILTER (WHERE no_website)::text AS missing_website,
            count(*) FILTER (WHERE no_named)::text AS no_named_person,
            count(*) FILTER (WHERE name LIKE '%@%')::text AS email_named
       FROM live`, [x.source_kind ?? null])).rows[0] ?? {};
  const n = (k: string) => Number(r[k] ?? 0);
  return { source_kind: x.source_kind ?? null, total_live: n("total_live"), complete: n("complete"), missing_phone: n("missing_phone"), missing_address: n("missing_address"),
    missing_website: n("missing_website"), no_named_person: n("no_named_person"), email_named: n("email_named") };
}

// ------------------------------------------------------------------------------------------------ contacts/view paging
export const VIEW_PAGE_MAX = 2000;
export const viewPageQuery = z.object({
  only: z.string().optional(),
  limit: z.coerce.number().int().min(1).optional(),
  cursor: z.coerce.number().int().min(0).optional(),
});
/**
 * Optional paging for GET /contacts/view. With no `limit` and no `cursor` the answer is unchanged (every row — the frontend page).
 * With either, a page of at most 2,000 rows in the same A–Z order, with `total` and `next_cursor` (null on the last page).
 */
export function pageView<T>(rows: T[], q: { limit?: number; cursor?: number }): { rows: T[]; total?: number; next_cursor?: string | null } {
  if (q.limit == null && q.cursor == null) return { rows };
  const start = q.cursor ?? 0;
  const size = Math.min(q.limit ?? VIEW_PAGE_MAX, VIEW_PAGE_MAX);
  const end = start + size;
  return { rows: rows.slice(start, end), total: rows.length, next_cursor: end < rows.length ? String(end) : null };
}
