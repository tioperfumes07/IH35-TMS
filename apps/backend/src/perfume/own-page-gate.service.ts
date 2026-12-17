/**
 * ROUND 180.3b — no own_site / own_social value is applied from a page that is not proven to belong to the company (rule R0,
 * gateOwnPageVerdict in contact-match.rules.ts). The own_site lane reads whatever the website field says; with a wrong website it read
 * another company's site and wrote that company's address on this profile (Miami Perfume / Best Perfumes Miami, 12-17).
 *
 * What proves a page, from what the database holds:
 *   - its domain is one of the company's own e-mail domains (contact_people.email / other_emails, live people; free mail proves nothing);
 *   - the company's own name is printed on it. The ledger keeps no page text; it keeps the company names research read ON the page
 *     (kind company_name), so those are the text. Only a name equal to the trade or legal name counts: "Best Perfumes Miami" contains
 *     "Perfumes Miami" and is another company. Same page = the same host for a site, the same address for a social page (facebook.com
 *     is everybody's host).
 * READ-ONLY. Every write path asks it: decideQueueCandidate, createPersonFromQueue, engineFillBlank, engineAddPerson; the drain's judge
 * asks the same question on what it loaded, so its dry run counts right.
 */
import type pg from "pg";
import { gateOwnPageVerdict, hostOf } from "./contact-match.rules.js";
import { sameLegalName } from "./legal-name.rules.js";

type Db = Pick<pg.PoolClient, "query">;
export type PageName = { value: string; source_type: string | null; source_url: string | null };
export type PageOwner = { name: string | null; legal_name: string | null; emails: ReadonlyArray<string>; page_names: ReadonlyArray<PageName> };
type Found = { source_type: string | null; source_url: string | null };

const host = (u: unknown): string | null => hostOf(u)?.replace(/^www\./, "") ?? null;
const samePage = (a: Found, b: Found): boolean => a.source_type === b.source_type && !!a.source_url
  && (a.source_type === "own_social" ? a.source_url === b.source_url : host(a.source_url) !== null && host(a.source_url) === host(b.source_url));

/** Pure: null when the value may be applied, else why its page is not proven to be this company's. */
export function ownPageRefusal(cand: Found, co: PageOwner): string | null {
  const text = co.page_names.filter((n) => samePage(n, cand) && (sameLegalName(n.value, co.name) || sameLegalName(n.value, co.legal_name))).map((n) => n.value).join("\n");
  const v = gateOwnPageVerdict(cand.source_type, { name: co.name, legalName: co.legal_name, emails: co.emails }, { url: cand.source_url, text },
    { decision: "applied", reason: "", rule: "own-page" } as Parameters<typeof gateOwnPageVerdict>[3]);
  return v.decision === "applied" ? null : v.reason;
}

/** The e-mails and page names of these companies. */
export async function loadPageProof(c: Db, companyIds: ReadonlyArray<string>): Promise<Map<string, Pick<PageOwner, "emails"> & { page_names: PageName[] }>> {
  const ids = [...new Set(companyIds)];
  const out = new Map(ids.map((id) => [id, { emails: [] as string[], page_names: [] as PageName[] }]));
  if (!ids.length) return out;
  for (const r of (await c.query<{ company_id: string; emails: string[] }>(
    `SELECT company_id::text, array_remove(array_agg(DISTINCT e), NULL) AS emails
       FROM perfume.contact_people p CROSS JOIN LATERAL unnest(ARRAY[p.email] || p.other_emails) e
      WHERE company_id = ANY($1::uuid[]) AND archived_at IS NULL GROUP BY company_id`, [ids])).rows) out.get(r.company_id)?.emails.push(...r.emails);
  for (const r of (await c.query<PageName & { company_id: string }>(
    `SELECT company_id::text, value, source_type, source_url FROM perfume.research_candidates
      WHERE company_id = ANY($1::uuid[]) AND kind = 'company_name' AND source_type IN ('own_site', 'own_social')`, [ids])).rows)
    out.get(r.company_id)?.page_names.push({ value: r.value, source_type: r.source_type, source_url: r.source_url });
  return out;
}

/** The same question for one value about to be written. Nothing is read for a source that is not an own page. */
export async function ownPageRefusalFor(c: Db, cand: Found & { company_id: string | null }): Promise<string | null> {
  if (!cand.company_id || (cand.source_type !== "own_site" && cand.source_type !== "own_social")) return null;
  const co = (await c.query<{ name: string | null; legal_name: string | null }>(
    `SELECT name, legal_name FROM perfume.contact_companies WHERE id = $1::uuid`, [cand.company_id])).rows[0];
  const proof = (await loadPageProof(c, [cand.company_id])).get(cand.company_id)!;
  return ownPageRefusal(cand, { name: co?.name ?? null, legal_name: co?.legal_name ?? null, ...proof });
}
