/**
 * Research status of a company — found / not public / not finished — as ONE SQL (ROUND 143.3; design §7 "checks", C19-C24).
 *   found        — nothing is blank (phone, address, website, a named person).
 *   not_public   — something is blank AND every method in METHODS has an attempt on file.
 *   not_finished — something is blank AND at least one method was never tried. A company with no attempt is not_finished.
 * "Not public" is a claim that everything was tried, so it is derived from METHODS itself: a method added there is owed at once
 * (tools/guards/research-status-not-public-needs-all-methods.mjs). This file has no import from the contacts services, so the
 * Contacts list filter and the status route read the same text.
 */
import { METHODS, pendingMethods, type Method } from "./contact-match.rules.js";

/** research_attempts.method -> the method it counts for. A name not listed counts for nothing (and is reported as unmapped). */
export const METHOD_OF: Readonly<Record<string, Method>> = {
  ...(Object.fromEntries(METHODS.map((m) => [m, m])) as Record<Method, Method>),
  // The six names the backfill loader wrote (scripts/perfume-research/backfill_ledger.py):
  owner_contacts: "owner_data",            // the owner's phone cards read for the company
  owner_mail: "owner_data",                // the owner's mail read for the company
  page_read: "own_site",                   // a page of the company opened and read
  web_search: "name_place_search",         // a search by the company's name and place
  exa_exact_email: "exact_email_search",   // a search for the exact email address
  t3_page_read: "exact_email_search",      // a page opened from an exact-email search hit: part of that method, not a new one
};

export const BLANK_FIELDS = ["phone", "address", "website", "named person"] as const;
export type BlankField = (typeof BLANK_FIELDS)[number];
export type CompanyResearchStatus = "found" | "not_public" | "not_finished";
export const RESEARCH_STATUSES: readonly CompanyResearchStatus[] = ["found", "not_public", "not_finished"];

/** The methods a list of attempt method names covers. */
export const methodsTried = (attemptMethods: ReadonlyArray<string>): Method[] =>
  METHODS.filter((m) => attemptMethods.some((a) => METHOD_OF[a] === m));
/** The rule, in one place for the tests: the SQL below must give the same answer (research-status.test.ts). */
export function companyResearchStatus(blank: ReadonlyArray<string>, attemptMethods: ReadonlyArray<string>): { status: CompanyResearchStatus; tried: Method[]; pending: Method[] } {
  const tried = methodsTried(attemptMethods);
  const pending = pendingMethods(tried.map((method) => ({ method, outcome: "done" as const })));
  return { status: blank.length === 0 ? "found" : pending.length === 0 ? "not_public" : "not_finished", tried, pending };
}

const lit = (s: string): string => `'${s.replace(/'/g, "''")}'`;
const ALL_METHODS_SQL = `ARRAY[${METHODS.map(lit).join(", ")}]::text[]`;

/**
 * WITH … res: one row per company that passes `liveWhere` (written against the alias `co`), with its status. Attempts and found
 * values recorded on a company that was later merged count for the company it was merged into.
 */
export function researchStatusCte(liveWhere: string): string {
  return `WITH method_map(raw, method) AS (VALUES ${Object.entries(METHOD_OF).map(([raw, m]) => `(${lit(raw)}, ${lit(m)})`).join(", ")}),
     src AS (SELECT m.id, COALESCE(m.merged_into_id, m.id) AS cid FROM perfume.contact_companies m),
     att AS (SELECT s.cid, array_agg(DISTINCT mm.method) FILTER (WHERE mm.method IS NOT NULL) AS tried,
                    array_agg(DISTINCT a.method) FILTER (WHERE mm.method IS NULL) AS unmapped, count(*)::int AS attempts
               FROM perfume.research_attempts a JOIN src s ON s.id = a.company_id LEFT JOIN method_map mm ON mm.raw = a.method GROUP BY s.cid),
     cand AS (SELECT s.cid, count(*) FILTER (WHERE rc.decision = 'applied')::int AS applied, count(*) FILTER (WHERE rc.decision = 'queued')::int AS queued,
                     count(*) FILTER (WHERE rc.decision = 'rejected')::int AS rejected
                FROM perfume.research_candidates rc JOIN src s ON s.id = rc.company_id GROUP BY s.cid),
     ppl AS (SELECT p.company_id FROM perfume.contact_people p WHERE p.archived_at IS NULL AND NULLIF(btrim(p.name), '') IS NOT NULL GROUP BY p.company_id),
     st AS (SELECT co.id, co.name,
                   NULLIF(btrim(co.phone), '') IS NULL AS blank_phone, NULLIF(btrim(co.address), '') IS NULL AS blank_address,
                   NULLIF(btrim(co.website), '') IS NULL AS blank_website, ppl.company_id IS NULL AS blank_person,
                   COALESCE(att.tried, '{}'::text[]) AS tried, COALESCE(att.unmapped, '{}'::text[]) AS unmapped, COALESCE(att.attempts, 0) AS attempts,
                   COALESCE(cand.applied, 0) AS applied, COALESCE(cand.queued, 0) AS queued, COALESCE(cand.rejected, 0) AS rejected
              FROM perfume.contact_companies co
              LEFT JOIN att ON att.cid = co.id LEFT JOIN cand ON cand.cid = co.id LEFT JOIN ppl ON ppl.company_id = co.id
             WHERE ${liveWhere}),
     res AS (SELECT st.*, CASE WHEN NOT (blank_phone OR blank_address OR blank_website OR blank_person) THEN 'found'
                               WHEN tried @> ${ALL_METHODS_SQL} THEN 'not_public'
                               ELSE 'not_finished' END AS status FROM st)`;
}

/** For a list filter: the ids of the live companies with one of the given statuses ($n is the text[] parameter). */
export const researchStatusIdsSql = (param: string): string =>
  `(${researchStatusCte("co.archived_at IS NULL")} SELECT res.id FROM res WHERE res.status = ANY(${param}::text[]))`;
