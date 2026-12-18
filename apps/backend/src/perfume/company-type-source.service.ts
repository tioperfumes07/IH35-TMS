/**
 * PERFUME — who set a company's vendor / customer type, and the owner's correction (ROUND 181.1).
 *  - owner: the owner chose it · app: an app path wrote it (import, Excel, Google, brand rule) · inferred: worked out from evidence.
 *  - bulkSetCompanyType (leads.service.ts) fills blanks only; correctCompanyType is the route that replaces a type on file.
 */
import type pg from "pg";
import { z } from "zod";
import { logEvent } from "./leads.events.js";

export const TYPE_SOURCES = ["owner", "app", "inferred"] as const;
export type TypeSource = (typeof TYPE_SOURCES)[number];
export const COMPANY_TYPE_KINDS = ["vendor_type", "customer_type"] as const;
export type CompanyTypeKind = (typeof COMPANY_TYPE_KINDS)[number];

export const bulkSetTypeSchema = z.object({
  kind: z.enum(COMPANY_TYPE_KINDS), value: z.string().min(1).max(200), source: z.enum(TYPE_SOURCES),
  company_ids: z.array(z.string().uuid()).optional(),
});
export const correctTypeSchema = z.object({
  company_id: z.string().uuid(), kind: z.enum(COMPANY_TYPE_KINDS), value: z.string().trim().min(1).max(200), reason: z.string().trim().min(1).max(1000),
});
export const typesBySourceSchema = z.object({ source: z.enum(TYPE_SOURCES) });

export class CompanyTypeError extends Error {
  constructor(public readonly code: "not_found" | "no_type_on_file" | "not_in_list" | "brand_direct_vendor_only", message: string) { super(message); }
}

/** The owner's ruling replaces a type already on file; the event keeps what it replaced. */
export async function correctCompanyType(c: pg.PoolClient, uid: string, b: z.infer<typeof correctTypeSchema>) {
  const col = b.kind === "vendor_type" ? "vendor_type" : "customer_type";
  const srcCol = b.kind === "vendor_type" ? "vendor_type_source" : "customer_type_source";
  const co = (await c.query<{ name: string; role: string | null; previous: string | null; previous_source: TypeSource | null }>(
    `SELECT name, role, ${col} AS previous, ${srcCol} AS previous_source
       FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE`, [b.company_id])).rows[0];
  if (!co) throw new CompanyTypeError("not_found", "Company not found.");
  const label = b.kind === "vendor_type" ? "vendor" : "customer";
  if (!co.previous?.trim()) throw new CompanyTypeError("no_type_on_file", `${co.name} has no ${label} type to correct; set it with bulk-set-type.`);
  const ok = (await c.query(`SELECT 1 FROM perfume.catalog_values WHERE kind = $1 AND value = $2 AND archived_at IS NULL`, [b.kind, b.value])).rowCount;
  if (!ok) throw new CompanyTypeError("not_in_list", `"${b.value}" is not a ${label} type in Catalogs.`);
  // L.70.2: a Brand direct company is vendor-only (the same rule setCompanyRole keeps).
  if (b.kind === "vendor_type" && b.value === "Brand direct" && (co.role === "customer" || co.role === "both"))
    throw new CompanyTypeError("brand_direct_vendor_only", "Direct brands are vendors only");
  await c.query(`UPDATE perfume.contact_companies SET ${col} = $2, ${srcCol} = 'owner', updated_at = now() WHERE id = $1::uuid`, [b.company_id, b.value]);
  await logEvent(c, uid, { entity: "company", entity_id: b.company_id, company_id: b.company_id, action: "type_corrected",
    detail: { kind: b.kind, value: b.value, source: "owner", previous: co.previous, previous_source: co.previous_source, reason: b.reason } });
  return { company_id: b.company_id, name: co.name, kind: b.kind, value: b.value, source: "owner" as const, previous: co.previous, previous_source: co.previous_source };
}

/** Every type set by one source, one row per company and kind. Archived companies are listed too, and marked, so none is missed. */
export async function typesBySource(c: pg.PoolClient, source: TypeSource) {
  const rows = (await c.query<{ company_id: string; contact_code: number | null; name: string; kind: CompanyTypeKind; value: string; archived: boolean }>(
    `SELECT co.id::text AS company_id, co.contact_code, co.name, t.kind, t.value, co.archived_at IS NOT NULL AS archived
       FROM perfume.contact_companies co
       CROSS JOIN LATERAL (VALUES ('vendor_type', co.vendor_type, co.vendor_type_source), ('customer_type', co.customer_type, co.customer_type_source)) AS t(kind, value, source)
      WHERE t.source = $1 AND t.value IS NOT NULL
      ORDER BY t.kind DESC, t.value, lower(co.name), co.id`, [source])).rows;
  return { source, count: rows.length, companies: rows };
}
