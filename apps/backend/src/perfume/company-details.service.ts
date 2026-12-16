/**
 * PERFUME company details editor — owner 2026-11-27 18:21 CT: "the correct pop up and profile creator" and 16:54 CT "separate all the types
 * and categories … not mix". The company profile had no way to edit its own fields (only the Excel round trip). One PATCH changes the
 * contact fields and the three contact lists — Relationship (main_category), Industry (categories[]), Review tags (review_tags[]) and the
 * Business type (segment) — each list value checked against its live catalog, with one history row (perfume.lead_events, action
 * 'details_edited', from → to of every changed field) in the same transaction. Name, role and vendor / customer type keep their own
 * endpoints (profiles.routes.ts: /companies/:id/name, /companies/:id/role).
 */
import { promoteEmailNamedCompany } from "./email-named-company.js";
import type pg from "pg";
import { z } from "zod";
import { logEvent } from "./leads.events.js";
import { reconcileCompanyOnWrite } from "./research-reconcile.service.js";
import { LEGAL_NAME_SOURCES, sameCompanyName } from "./company-display-name.js";

// Omitted stays omitted (undefined = not touched); "" or null clears.
const txt = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v === undefined ? undefined : v == null || v === "" ? null : v));
export const companyDetailsSchema = z.object({
  phone: txt(60), website: txt(300), domain: txt(200), address: txt(300), city: txt(120), state: txt(120), zip: txt(20), country: txt(60),
  notes: txt(5000),
  // Owner 2026-11-28 19:28 CT: Facebook, LinkedIn … on the customer / vendor profile (migration 202617380100).
  linkedin: txt(300), facebook: txt(300), instagram: txt(300), tiktok: txt(300), x_handle: txt(300), whatsapp: txt(60), youtube: txt(300),
  // ROUND 141.1-D: second numbers (migration 202617350100). Sending the field REPLACES the list (the caller sends existing + new). A label
  // may lead the number ("whatsapp: +1 786-838-3479", "fax: …", "store: …"). De-duplicated in the service on the last 10 digits.
  other_phones: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
  categories: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  review_tags: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  // L.70.2 (migration 202617600700): the payment method for this company — defaults Receive payment and Pay bill.
  payment_method_id: z.string().uuid().nullable().optional(),
  // L.151 (owner 12-12-2026 13:50 CT, migration 202617750300): a physical person with no company — a customer under their own name.
  is_individual: z.boolean().optional(),
  // ROUND 175.1 (owner 12-16-2026 04:53 CT): the registered name beside the trade name — "JPA INTERNATIONAL, LLC dba JPA Duty Free".
  // Fill-blank: once set, a different value is refused (409 field_not_blank). The trade name keeps its own endpoint (/companies/:id/name).
  legal_name: txt(300),
  legal_name_source: z.enum(LEGAL_NAME_SOURCES).nullable().optional(),
  // Relationship and Business type are retired (owner 2026-11-29 18:59 CT, migration 202617550100) — the role and Customer type say it.
}).strict();
export type CompanyDetails = z.infer<typeof companyDetailsSchema>;

export class CompanyDetailsError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

/** What two phone strings are compared on: the last 10 digits (all of them when fewer; the text itself when there are none). */
export const phoneKey = (v: string): string => { const d = v.replace(/\D/g, ""); return d ? d.slice(-10) : v.trim().toLowerCase(); };
/** Other phones in the order sent, without a repeat of the main phone or of an earlier entry (same last 10 digits). */
export function dedupeOtherPhones(list: readonly string[], mainPhone: string | null | undefined): string[] {
  const seen = new Set<string>(mainPhone && mainPhone.trim() ? [phoneKey(mainPhone)] : []);
  const out: string[] = [];
  for (const raw of list) { const v = raw.trim(); if (!v) continue; const k = phoneKey(v); if (seen.has(k)) continue; seen.add(k); out.push(v); }
  return out;
}

const LIST_KIND: Record<string, string> = { categories: "industry", review_tags: "review_tag" };
/** The columns this form may write — taken from the schema itself. The update loops over THIS list, never over the request's
 *  keys, so a key name can only ever be one of these columns (it is also the SQL column name; CodeQL js/remote-property-injection). */
const DETAIL_COLUMNS = Object.keys(companyDetailsSchema.shape) as Array<keyof CompanyDetails>;

export async function updateCompanyDetails(c: pg.PoolClient, uid: string, id: string, x: CompanyDetails) {
  const cur = (await c.query<Record<string, unknown>>(
    `SELECT phone, other_phones, website, domain, address, city, state, zip, country, notes, segment, main_category, categories, review_tags, relationships, business_types,
            linkedin, facebook, instagram, tiktok, x_handle, whatsapp, youtube, payment_method_id, is_individual, legal_name, legal_name_source
       FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE`, [id])).rows[0];
  if (!cur) throw new CompanyDetailsError("not_found", "Company not found.");
  // ROUND 175.1: the legal name is fill-blank — a legal name on file is never replaced (nor cleared); the same name written another way
  // is not a change. A legal name written here without a source is the owner's.
  if (x.legal_name !== undefined) {
    const onFile = String(cur.legal_name ?? "").trim();
    if (onFile && !(x.legal_name && sameCompanyName(x.legal_name, onFile)))
      throw new CompanyDetailsError("field_not_blank", `The legal name on file is "${onFile}"; a legal name is filled once and never replaced.`);
    if (onFile) { x = { ...x, legal_name: undefined, legal_name_source: undefined }; }
    else if (x.legal_name && x.legal_name_source === undefined) x = { ...x, legal_name_source: "owner" };
  } else if (x.legal_name_source !== undefined && String(cur.legal_name ?? "").trim()) {
    x = { ...x, legal_name_source: undefined };
  }
  // Every list value must be a live value of its own list (no free text sneaking a new category in).
  for (const [k, kind] of Object.entries(LIST_KIND)) {
    const v = (x as Record<string, unknown>)[k];
    if (v === undefined || v === null) continue;
    const vals = Array.isArray(v) ? [...new Set(v as string[])] : [v as string];
    if (!vals.length) continue;
    const ok = (await c.query<{ value: string }>(
      `SELECT value FROM perfume.catalog_values WHERE kind = $1 AND archived_at IS NULL AND value = ANY($2::text[])`, [kind, vals])).rows.map((r) => r.value);
    const bad = vals.filter((s) => !ok.includes(s));
    if (bad.length) throw new CompanyDetailsError("not_in_list", `"${bad[0]}" is not in the ${kind === "industry" ? "Industry" : "Review tags"} list — add it on Catalogs first.`);
  }
  // Other phones are compared with the main phone as it will be after this same save.
  const otherPhones = x.other_phones === undefined ? undefined : dedupeOtherPhones(x.other_phones, x.phone === undefined ? (cur.phone as string | null) : x.phone);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  const sets: string[] = []; const args: unknown[] = [id];
  for (const k of DETAIL_COLUMNS) {
    const v = k === "other_phones" ? otherPhones : x[k];
    if (v === undefined) continue;
    const next = Array.isArray(v) ? [...new Set(v)] : v;
    const before = cur[k];
    if (JSON.stringify(before ?? null) === JSON.stringify(next ?? null)) continue;
    changes[k] = { from: before ?? null, to: next ?? null };
    args.push(next); sets.push(`${k} = $${args.length}${Array.isArray(next) ? "::text[]" : ""}`);
  }
  if (!sets.length) return { changed: 0 };
  await c.query(`UPDATE perfume.contact_companies SET ${sets.join(", ")}, updated_at = now() WHERE id = $1::uuid`, args);
  await logEvent(c, uid, { entity: "company", entity_id: id, company_id: id, action: "details_edited", detail: changes });
  // ROUND 175.2: a legal name just written on a company NAMED AFTER AN EMAIL becomes its trade name too (never any other company).
  const renamed = changes.legal_name ? await promoteEmailNamedCompany(c, uid, id, "owner") : null;
  // ROUND 148.1: a queued research value that this save just wrote is answered — marked in the same transaction.
  const ledger = await reconcileCompanyOnWrite(c, uid, id);
  return { changed: Object.keys(changes).length, ...(ledger.applied ? { research_reconciled: ledger.applied } : {}),
    ...(renamed?.promoted ? { renamed: { from: renamed.from, to: renamed.to } } : {}) };
}
