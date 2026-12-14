/**
 * Website status of a company (ROUND 144.3): a check found the site answering ("ok"), gone ("dead") or parked for sale ("parked").
 * The status is stored BESIDE the website (migration 202617820900). The website value itself is never changed or cleared here.
 * The research engine reads website_status with the company and does not treat a dead / parked host as the company's own site.
 */
import type pg from "pg";
import { z } from "zod";
import { logEvent } from "./leads.events.js";

export const WEBSITE_STATUSES = ["ok", "dead", "parked"] as const;
export const websiteStatusBody = z.object({
  status: z.enum(WEBSITE_STATUSES),
  checked_at: z.string().datetime({ offset: true }).optional(),
  detail: z.string().trim().max(500).optional(),
}).strict();
export type WebsiteStatusInput = z.infer<typeof websiteStatusBody>;
export class WebsiteStatusError extends Error {
  constructor(public readonly code: "not_found" | "no_website", message: string) { super(message); }
}
export type WebsiteStatusResult = { company_id: string; website: string; website_status: string; website_checked_at: string; website_status_detail: string | null; changed: boolean };

/** Store the status of the website on file. Sending the same status, time and detail again changes nothing. */
export async function setWebsiteStatus(c: Pick<pg.PoolClient, "query">, uid: string, id: string, x: WebsiteStatusInput): Promise<WebsiteStatusResult> {
  const cur = (await c.query<{ website: string | null; website_status: string | null; website_checked_at: Date | null; website_status_detail: string | null }>(
    `SELECT website, website_status, website_checked_at, website_status_detail FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE`, [id])).rows[0];
  if (!cur) throw new WebsiteStatusError("not_found", "Company not found.");
  if (!cur.website || !cur.website.trim()) throw new WebsiteStatusError("no_website", "This company has no website on file, so there is nothing to mark.");
  const at = new Date(x.checked_at ?? Date.now()), detail = x.detail || null;
  const same = cur.website_status === x.status && cur.website_checked_at?.getTime() === at.getTime() && (cur.website_status_detail ?? null) === detail;
  if (!same) {
    await c.query(
      `UPDATE perfume.contact_companies SET website_status = $2, website_checked_at = $3, website_status_detail = $4, updated_at = now() WHERE id = $1::uuid`,
      [id, x.status, at.toISOString(), detail]);
    await logEvent(c as pg.PoolClient, uid, { entity: "company", entity_id: id, company_id: id, action: "website_status_set",
      detail: { website: cur.website, from: cur.website_status, to: x.status, checked_at: at.toISOString(), detail } });
  }
  return { company_id: id, website: cur.website, website_status: x.status, website_checked_at: at.toISOString(), website_status_detail: detail, changed: !same };
}
