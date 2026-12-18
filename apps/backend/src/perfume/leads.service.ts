/**
 * PERFUME-LEADS — catalogs and the contacts Excel round trip (owner 2026-11-26 17:38 CT: "we need to update the customers and
 * vendors, the contacts … i need to be able to filter and categorize in an excel and then upload, and then see what is not
 * necessary … where is the lists or catalogs for types").
 *
 *  - Catalogs: the editable type lists (perfume.catalog_values) — vendor / customer types, categories, business types, lead
 *    source kinds, perfume product types, genders. The Excel download offers them as drop-downs.
 *  - Download: every contact as one Excel row per person (a company with nobody on file is one row), with its Company ID and
 *    Person ID, an Action column (Keep / Remove company / Remove person) and the type columns.
 *  - Upload → preview: nothing is written except the upload itself. Rows with an ID are compared field by field with what is
 *    on file; rows without an ID are new leads (the research / leaked-list / phone files the owner keeps in Excel), grouped by
 *    the file's Group ID and matched against the contacts with the same matcher the import uses. The preview lists every
 *    change, every removal, every new lead and every type the catalogs don't have yet.
 *  - Apply (owner's click): one transaction — field changes, removals archived (never deleted), new leads imported with their
 *    origin (a leaked row keeps the address the leak came from and the list number), unknown types added to the catalogs.
 */
import type { CompanyTypeKind, TypeSource } from "./company-type-source.service.js";
import { loadFreeMail, type FreeMailTest } from "./free-mail.js";
import { companyDisplayName } from "./company-display-name.js";
import type pg from "pg";
import { howStartedSql, personHowStartedSql } from "./how-started.js";
import ExcelJS from "exceljs";
import { addPickListsSheet, addPickValidation, addReviewSheets, applyReview, personRecommendations, pickLabels, planReview, type ReviewPlan, type ReviewRow } from "./contacts-review.service.js";
import { z } from "zod";
import { withCurrentUser } from "../auth/db.js";
import { emptyTally, findCompany, FREE_MAIL, importRecords, importRecordSchema, type ImportRecord } from "./contacts.import.js";
import { ContactMatcher, nameKeys, phone10 } from "./contacts.matcher.js";
import { contactWhere, type ContactListQuery } from "./contacts.service.js";
import { logEvent, logEvents, type LeadEvent } from "./leads.events.js";
import { GONE_ARCHIVED, rejectCandidatesOfGone } from "./research-reconcile.service.js";

/* ------------------------------------------------------------------ catalogs */

export const CATALOG_KINDS = ["vendor_type", "customer_type", "category", "industry", "segment", "source_kind", "review_tag", "product_type", "gender", "item_category", "olfactory_family", "origin_country", "shipping_method", "concentration", "size", "brand", "packaging_unit", "direct_brand_domain"] as const;
/** Lists whose values are carried by ITEMS (perfume.items), not contacts — counted and renamed on items (owner 2026-11-27 07:51 CT). */
export const ITEM_CATALOG_COLUMN: Partial<Record<string, "product_type" | "category" | "origin_country" | "conc" | "size_ml" | "brand" | "pack_unit">> = {
  product_type: "product_type", item_category: "category", origin_country: "origin_country", concentration: "conc", size: "size_ml",
  brand: "brand", packaging_unit: "pack_unit",
};
export type CatalogKind = typeof CATALOG_KINDS[number];
/** Owner 2026-11-29 18:59 CT ("Yes remove … I follow recommendations"): Relationship (category) duplicates the customer / vendor role and
 *  Business type (segment) duplicates Customer type — both retired (migration 202617550100 folded / moved their data and archived their
 *  values). Their columns stay as history; no screen offers them. */
export const RETIRED_CATALOG_KINDS: ReadonlySet<string> = new Set(["category", "segment"]);
/** The fold of migration 202617560100, for older files that still carry a Business type column. */
export const BUSINESS_TYPE_TO_CUSTOMER_TYPE: Record<string, string> = {
  "beauty supply / cosmetics": "Beauty & cosmetics supply", cosmeticos: "Beauty & cosmetics supply", "perfume (retail/brand)": "Perfume retail",
  perfumerias: "Perfume retail", perfumes: "Perfume retail", "perfume wholesale": "Wholesale" };
export const CATALOG_LABELS: Record<CatalogKind, string> = {
  vendor_type: "Vendor types", customer_type: "Customer types", category: "Relationship", industry: "Industry", segment: "Business types",
  source_kind: "Lead source kinds", review_tag: "Review tags", product_type: "Item product types", gender: "Genders", item_category: "Item categories",
  olfactory_family: "Scent families (olfactory)", origin_country: "Country of origin",
  shipping_method: "Shipping methods (quotes, orders, POs)",
  concentration: "Concentration (EDT · EDP · Parfum · Extrait …)", size: "Sizes (ml)",
  brand: "Brands", packaging_unit: "Units / packaging",
  direct_brand_domain: "Direct brand domains (house brands — always vendor only)",
};
export const catalogValueSchema = z.object({ kind: z.enum(CATALOG_KINDS), value: z.string().trim().min(1).max(200), sort: z.number().int().min(0).max(10000).optional() });

export class LeadsError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

/** Every catalog with its values, and how many contacts use each value (companies; origins for source kinds). */
export async function listCatalogs(c: pg.PoolClient) {
  const rows = (await c.query<{ id: string; kind: CatalogKind; value: string; sort: number; sales_tax_exempt: boolean }>(
    `SELECT id, kind, value, sort, sales_tax_exempt FROM perfume.catalog_values WHERE archived_at IS NULL ORDER BY kind, sort, lower(value)`)).rows;
  // Single scan per table via MATERIALIZED CTEs: was 7 scans of contact_companies + 5 scans of items.
  const used = (await c.query<{ kind: string; value: string; n: number }>(
    `WITH items AS MATERIALIZED (
       SELECT product_type, category, coalesce(conc, '') AS conc, size_ml, origin_country, brand
         FROM perfume.items WHERE merged_into_id IS NULL),
     companies AS MATERIALIZED (
       SELECT id, vendor_type, customer_type, main_category, categories, segment, review_tags, source_kind
         FROM perfume.contact_companies WHERE archived_at IS NULL),
     origins AS MATERIALIZED (
       SELECT o.company_id, o.source_kind FROM perfume.contact_origins o JOIN companies co ON co.id = o.company_id)
     SELECT 'vendor_type' AS kind, vendor_type AS value, count(*)::int AS n FROM companies WHERE vendor_type IS NOT NULL GROUP BY 2
     UNION ALL SELECT 'customer_type', customer_type, count(*)::int FROM companies WHERE customer_type IS NOT NULL GROUP BY 2
     UNION ALL SELECT 'category', v, count(DISTINCT id)::int FROM (SELECT id, unnest(array_remove(array_cat(ARRAY[main_category], categories), NULL)) AS v FROM companies) x GROUP BY 2
     UNION ALL SELECT 'segment', segment, count(*)::int FROM companies WHERE segment IS NOT NULL GROUP BY 2
     UNION ALL SELECT 'industry', v, count(DISTINCT id)::int FROM (SELECT id, unnest(categories) AS v FROM companies) x GROUP BY 2
     UNION ALL SELECT 'review_tag', v, count(DISTINCT id)::int FROM (SELECT id, unnest(array_cat(review_tags, CASE WHEN main_category IS NOT NULL THEN ARRAY[main_category] ELSE '{}'::text[] END) || categories) AS v FROM companies) x GROUP BY 2
     UNION ALL SELECT 'origin_country', origin_country, count(*)::int FROM items WHERE origin_country IS NOT NULL GROUP BY 2
     UNION ALL SELECT 'source_kind', k, count(DISTINCT company_id)::int FROM (
                 SELECT company_id, source_kind AS k FROM origins
                 UNION ALL SELECT id, source_kind FROM companies WHERE source_kind IS NOT NULL) y WHERE k IS NOT NULL GROUP BY 2
     UNION ALL SELECT 'product_type', product_type, count(*)::int FROM items WHERE product_type IS NOT NULL GROUP BY 2
     UNION ALL SELECT 'item_category', category, count(*)::int FROM items WHERE category IS NOT NULL GROUP BY 2
     UNION ALL SELECT 'concentration', conc, count(*)::int FROM items WHERE conc <> '' GROUP BY 2
     UNION ALL SELECT 'size', trim(trailing '.' FROM trim(trailing '0' FROM size_ml::text)), count(*)::int FROM items WHERE size_ml > 0 GROUP BY 2
     UNION ALL SELECT 'olfactory_family', olfactory_family, count(*)::int FROM perfume.item_families WHERE archived_at IS NULL AND olfactory_family IS NOT NULL GROUP BY 2
     UNION ALL SELECT 'brand', brand, count(*)::int FROM items WHERE brand IS NOT NULL AND brand <> '' GROUP BY 2`)).rows;
  const count = new Map(used.map((u) => [`${u.kind}\u0000${u.value.trim().toLowerCase()}`, u.n]));
  type Row = { id: string; value: string; sort: number; contacts: number; sales_tax_exempt: boolean };
  const out = Object.fromEntries(CATALOG_KINDS.map((k) => [k, [] as Row[]])) as Record<CatalogKind, Row[]>;
  for (const r of rows) out[r.kind].push({ id: r.id, value: r.value, sort: r.sort, contacts: count.get(`${r.kind}\u0000${r.value.trim().toLowerCase()}`) ?? 0,
    sales_tax_exempt: r.sales_tax_exempt });
  return { kinds: CATALOG_KINDS.filter((k) => !RETIRED_CATALOG_KINDS.has(k)).map((k) => ({ kind: k, label: CATALOG_LABELS[k], used_by: k === "olfactory_family" ? "families" as const : ITEM_CATALOG_COLUMN[k] ? "items" as const : "contacts" as const, values: out[k] })) };
}

export async function addCatalogValue(c: pg.PoolClient, uid: string, v: z.infer<typeof catalogValueSchema>) {
  if (v.kind === "origin_country" && !/^[A-Z]{2}$/.test(v.value)) throw new LeadsError("country_code", "A country of origin is its 2-letter code (FR, US, AE …) — the same code the items carry.");
  if (v.kind === "direct_brand_domain") {
    v = { ...v, value: v.value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "") };
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v.value)) throw new LeadsError("domain", "A direct brand domain is the part after @ (puig.com, chanel.com …).");
  }
  const r = await c.query<{ id: string }>(
    `INSERT INTO perfume.catalog_values (kind, value, sort, created_by)
     SELECT $1, $2, coalesce($3, 100), $4
      WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values WHERE kind = $1 AND lower(btrim(value)) = lower(btrim($2)) AND archived_at IS NULL)
     RETURNING id`, [v.kind, v.value, v.sort ?? null, uid]);
  if (!r.rowCount) throw new LeadsError("exists", `"${v.value}" is already in ${CATALOG_LABELS[v.kind]}.`);
  await logEvent(c, uid, { entity: "catalog_value", entity_id: r.rows[0]!.id, action: "added", detail: { kind: v.kind, value: v.value } });
  return { id: r.rows[0]!.id };
}

/**
 * Rename a value: the catalog row and every contact carrying the old text move together (a type is a label, so the
 * contacts follow it). Source kinds are computed from where a lead came from, so they can be added or archived, not renamed.
 */
export async function renameCatalogValue(c: pg.PoolClient, id: string, value: string, uid: string | null = null) {
  const cur = (await c.query<{ kind: CatalogKind; value: string }>(`SELECT kind, value FROM perfume.catalog_values WHERE id = $1 AND archived_at IS NULL`, [id])).rows[0];
  if (!cur) throw new LeadsError("not_found", "Catalog value not found.");
  if (cur.kind === "source_kind") throw new LeadsError("source_kind_fixed", "A source kind comes from where the lead was found; add a new one instead.");
  if (cur.kind === "origin_country" && !/^[A-Z]{2}$/.test(value)) throw new LeadsError("country_code", "A country of origin is its 2-letter code (FR, US, AE …) — the same code the items carry.");
  if (cur.kind === "direct_brand_domain") {
    value = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(value)) throw new LeadsError("domain", "A direct brand domain is the part after @ (puig.com, chanel.com …).");
  }
  const clash = await c.query(`SELECT 1 FROM perfume.catalog_values WHERE kind = $1 AND lower(btrim(value)) = lower(btrim($2)) AND id <> $3 AND archived_at IS NULL`, [cur.kind, value, id]);
  if (clash.rowCount) throw new LeadsError("exists", `"${value}" is already in ${CATALOG_LABELS[cur.kind]}.`);
  await c.query(`UPDATE perfume.catalog_values SET value = $2, updated_at = now() WHERE id = $1`, [id, value]);
  const { moved, itemsMoved } = await moveCatalogCarriers(c, cur.kind, cur.value, value, uid, "catalog_rename");
  await logEvent(c, uid, { entity: "catalog_value", entity_id: id, action: "renamed", detail: { kind: cur.kind, from: cur.value, to: value, contacts_moved: moved, items_moved: itemsMoved } });
  return { moved, items_moved: itemsMoved };
}

/**
 * Every contact / item / family carrying a catalog value's text moves to another text (a rename, or a merge into a value that already
 * exists — owner 2026-11-27 17:35 CT "overlapping or the same, just other wording"). Each item and family writes its own history row.
 */
export async function moveCatalogCarriers(c: pg.PoolClient, kind: CatalogKind, from: string, to: string, uid: string | null, via: string) {
  const col = kind === "vendor_type" ? "vendor_type" : kind === "customer_type" ? "customer_type" : kind === "segment" ? "segment" : null;
  let moved = 0;
  if (col) moved = (await c.query(`UPDATE perfume.contact_companies SET ${col} = $2, updated_at = now() WHERE ${col} = $1`, [from, to])).rowCount ?? 0;
  // Industry lives in categories[]; review tags in review_tags[] (migration 202617200100, owner 16:54 CT "not mix").
  if (kind === "industry") {
    moved = (await c.query(`UPDATE perfume.contact_companies SET categories = array_replace(categories, $1, $2), updated_at = now() WHERE $1 = ANY(categories)`, [from, to])).rowCount ?? 0;
  }
  if (kind === "review_tag") {
    moved = (await c.query(`UPDATE perfume.contact_companies SET review_tags = array_replace(review_tags, $1, $2), updated_at = now() WHERE $1 = ANY(review_tags)`, [from, to])).rowCount ?? 0;
  }
  if (kind === "category") {
    moved = (await c.query(
      `UPDATE perfume.contact_companies SET main_category = CASE WHEN main_category = $1 THEN $2 ELSE main_category END,
          categories = array_replace(categories, $1, $2), updated_at = now()
        WHERE main_category = $1 OR $1 = ANY(categories)`, [from, to])).rowCount ?? 0;
  }
  // Item lists: every item carrying the old value follows the rename, and each item's own history says so.
  const itemCol = ITEM_CATALOG_COLUMN[kind];
  let itemsMoved = 0;
  if (itemCol) {
    // Concentration and size are part of an item's name and match key (normalize.ts): a rename would change thousands of items'
    // names without re-matching them — refused; add the new value and move items in the item file instead.
    if (itemCol === "conc" || itemCol === "size_ml") throw new LeadsError("invalid", "Concentration and size values are not renamed — add the new value, then change the items in the item file.");
    const it = await c.query<{ id: string }>(
      `UPDATE perfume.items SET ${itemCol} = $2, updated_at = now() WHERE ${itemCol} = $1 AND merged_into_id IS NULL RETURNING id`, [from, to]);
    itemsMoved = it.rowCount ?? 0;
    if (it.rows.length) {
      await c.query(`INSERT INTO perfume.item_events (item_id, kind, detail, created_by) SELECT x, 'attributes', $2::jsonb, $3 FROM unnest($1::uuid[]) AS x`,
        [it.rows.map((r) => r.id), JSON.stringify({ from: { [itemCol]: from }, to: { [itemCol]: to }, via }), uid]);
    }
  }
  // Scent families are carried by item families: they follow the rename, and each family's history says so.
  if (kind === "olfactory_family") {
    const fs = await c.query<{ id: string }>(
      `UPDATE perfume.item_families SET olfactory_family = $2, updated_at = now() WHERE olfactory_family = $1 AND archived_at IS NULL RETURNING id`, [from, to]);
    itemsMoved = fs.rowCount ?? 0;
    for (const r of fs.rows) {
      await c.query(`INSERT INTO perfume.item_family_events (family_id, kind, detail, created_by) VALUES ($1, 'edited', $2::jsonb, $3)`,
        [r.id, JSON.stringify({ from: { olfactory_family: from }, to: { olfactory_family: to }, via }), uid]);
    }
  }
  return { moved, itemsMoved };
}

/** Item category: its items carry no sales tax (owner 2026-11-29 18:10 CT: liquor). Only an item_category value can be exempt. */
export async function setCatalogTaxExempt(c: pg.PoolClient, id: string, exempt: boolean) {
  const cur = (await c.query<{ kind: string }>(`SELECT kind FROM perfume.catalog_values WHERE id = $1 AND archived_at IS NULL`, [id])).rows[0];
  if (!cur) throw new LeadsError("not_found", "Catalog value not found");
  if (cur.kind !== "item_category") throw new LeadsError("invalid", "Only an item category can carry no sales tax");
  await c.query(`UPDATE perfume.catalog_values SET sales_tax_exempt = $2, updated_at = now() WHERE id = $1`, [id, exempt]);
  return { ok: true, sales_tax_exempt: exempt };
}

export async function archiveCatalogValue(c: pg.PoolClient, id: string, uid: string | null = null, note?: string) {
  const r = await c.query<{ kind: string; value: string }>(`UPDATE perfume.catalog_values SET archived_at = now(), updated_at = now() WHERE id = $1 AND archived_at IS NULL RETURNING kind, value`, [id]);
  if (r.rowCount) await logEvent(c, uid, { entity: "catalog_value", entity_id: id, action: "archived", detail: { kind: r.rows[0]!.kind, value: r.rows[0]!.value, ...(note ? { note } : {}) } });
}

/** Reorder catalog values: write each row's new sort integer. Noop rows (sort unchanged) are skipped. */
export async function reorderCatalogValues(c: pg.PoolClient, uid: string, items: Array<{ id: string; sort: number }>) {
  if (!items.length) return { updated: 0 };
  let updated = 0;
  for (const { id, sort } of items) {
    const r = await c.query(`UPDATE perfume.catalog_values SET sort = $2, updated_at = now() WHERE id = $1 AND archived_at IS NULL AND sort IS DISTINCT FROM $2`, [id, sort]);
    updated += r.rowCount ?? 0;
  }
  if (updated > 0) await logEvent(c, uid, { entity: "catalog_value", entity_id: items[0]!.id, action: "reordered", detail: { count: updated } });
  return { updated };
}

/** Set vendor_type or customer_type on companies that have none (or on explicit ids). Fills blanks only, never replaces a type
 *  (correctCompanyType does that); `source` says who decided it and is written beside the type. One history row per company. */
export async function bulkSetCompanyType(c: pg.PoolClient, uid: string, kind: CompanyTypeKind, value: string, source: TypeSource, company_ids?: string[]) {
  const col = kind === "vendor_type" ? "vendor_type" : "customer_type";
  const srcCol = kind === "vendor_type" ? "vendor_type_source" : "customer_type_source";
  const roleFilter = kind === "vendor_type" ? `role IN ('vendor','both')` : `role IN ('customer','both')`;
  const set = `UPDATE perfume.contact_companies SET ${col} = $1, ${srcCol} = $2, updated_at = now() WHERE archived_at IS NULL AND ${col} IS NULL`;
  const r = company_ids?.length
    ? await c.query<{ id: string }>(`${set} AND id = ANY($3::uuid[]) RETURNING id::text`, [value, source, company_ids])
    : await c.query<{ id: string }>(`${set} AND ${roleFilter} RETURNING id::text`, [value, source]);
  await logEvents(c, uid, r.rows.map((co) => ({ entity: "company" as const, entity_id: co.id, company_id: co.id, action: "bulk_set_type", detail: { kind, value, source, previous: null } })));
  return { updated: r.rows.length };
}

/** Count companies with no vendor_type or customer_type, filtered by role. */
export async function countUntypedCompanies(c: pg.PoolClient, kind: "vendor_type" | "customer_type") {
  const col = kind === "vendor_type" ? "vendor_type" : "customer_type";
  const roleFilter = kind === "vendor_type" ? `role IN ('vendor','both')` : `role IN ('customer','both')`;
  const r = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM perfume.contact_companies WHERE archived_at IS NULL AND ${col} IS NULL AND ${roleFilter}`);
  return { count: r.rows[0]?.n ?? 0 };
}

/* ------------------------------------------------------------------ download */

const ROLE_TEXT: Record<string, string> = { vendor: "Vendor", customer: "Customer", both: "Vendor + customer" };
const STATUS_TEXT: Record<string, string> = { prospect: "Prospect", active: "Active", dormant: "Dormant", do_not_email: "Do not email" };
export const ACTIONS = ["Keep", "Remove company", "Remove person"] as const;

/** The columns of the download, in order. `edit` marks the ones an upload applies; the rest are for reading and filtering. */
export const EXPORT_COLUMNS: Array<{ key: string; header: string; width: number; edit?: boolean; list?: CatalogKind | "role" | "status" | "action" }> = [
  { key: "company_id", header: "Company ID", width: 12 },
  { key: "person_id", header: "Person ID", width: 12 },
  { key: "action", header: "Action", width: 16, edit: true, list: "action" },
  { key: "contact_code", header: "Code", width: 8 },
  { key: "company", header: "Company", width: 34, edit: true },
  // ROUND 175.1: the registered name and the full name, read-only — Company stays the trade name the import reads.
  { key: "legal_name", header: "Legal name", width: 30 },
  { key: "full_name", header: "Full name (legal dba trade)", width: 40 },
  { key: "role", header: "Role", width: 18, edit: true, list: "role" },
  { key: "vendor_type", header: "Vendor type", width: 18, edit: true, list: "vendor_type" },
  { key: "customer_type", header: "Customer type", width: 20, edit: true, list: "customer_type" },
  { key: "other_categories", header: "Industry", width: 26, edit: true },
  { key: "status", header: "Status", width: 14, edit: true, list: "status" },
  { key: "source_kinds", header: "Source kinds", width: 30 },
  { key: "source", header: "Source", width: 22 },
  { key: "how_started", header: "How it started", width: 22 },
  { key: "leaked_from", header: "Leaked from", width: 34 },
  { key: "person", header: "Person", width: 24, edit: true },
  { key: "title", header: "Title", width: 18, edit: true },
  { key: "email", header: "Email", width: 30, edit: true },
  { key: "phones", header: "Phones", width: 24, edit: true },
  { key: "country", header: "Country", width: 14, edit: true },
  { key: "state", header: "State", width: 14, edit: true },
  { key: "city", header: "City", width: 16, edit: true },
  { key: "region", header: "Region", width: 14, edit: true },
  { key: "address", header: "Address", width: 30, edit: true },
  { key: "website", header: "Website", width: 24, edit: true },
  { key: "first_contact", header: "First contact", width: 12 },
  { key: "last_email", header: "Last email", width: 12 },
  { key: "notes", header: "Notes", width: 30, edit: true },
  // Owner 2026-11-29 17:53 CT: organize by domain and the recommended company, then upload — a person moves only to the company ID
  // the owner writes in "Move to company ID" (copy the Recommended company ID to accept it). Nothing moves on its own.
  { key: "domain", header: "Domain", width: 20 },
  { key: "rec_company", header: "Recommended company", width: 28 },
  { key: "rec_company_id", header: "Recommended company ID", width: 14 },
  { key: "rec_match", header: "Match %", width: 9 },
  { key: "move_to_company", header: "Move to company", width: 34, edit: true },
  { key: "move_to_company_id", header: "Move to company ID", width: 16, edit: true },
];

type ExportRow = Record<string, string | null>;

export async function exportRows(c: pg.PoolClient, q: ContactListQuery): Promise<ExportRow[]> {
  const { where, args } = contactWhere(q);
  const r = await c.query(
    `SELECT co.id AS company_id, p.id AS person_id, co.contact_code, co.name AS company, co.legal_name, co.role, co.vendor_type, co.customer_type, co.main_category AS category,
            array_to_string(co.categories, '; ') AS other_categories, co.segment, co.status,
            (SELECT string_agg(k, '; ' ORDER BY k) FROM (SELECT o.source_kind AS k FROM perfume.contact_origins o WHERE o.company_id = co.id
                                   UNION SELECT co.source_kind) z WHERE k IS NOT NULL) AS source_kinds,
            co.source,
            CASE WHEN p.id IS NOT NULL AND p.how_started IN ('Sends list', 'Email', 'They just email', 'Leaked') THEN ${personHowStartedSql("p", "co")} ELSE ${howStartedSql()} END AS how_started,
            (SELECT string_agg(x, '; ' ORDER BY x) FROM (SELECT concat_ws(' ', substr(o.source, 11), CASE WHEN o.sender_email IS NOT NULL THEN '<' || o.sender_email || '>' END) AS x
                                    FROM perfume.contact_origins o WHERE o.company_id = co.id AND o.source_kind = 'Leaked email' AND o.source ILIKE 'Copied by %'
                                     AND (p.id IS NULL OR o.person_id IS NULL OR o.person_id = p.id) GROUP BY 1) lk) AS leaked_from,
            p.name AS person, p.title, p.email, array_to_string(p.phones, '; ') AS phones,
            co.country, co.state, co.city, co.region, co.address, coalesce(co.website, co.domain) AS website,
            to_char(coalesce(p.first_contact_on, co.first_contact_on), 'YYYY-MM-DD') AS first_contact,
            to_char(coalesce(p.last_email_on, co.last_email_on), 'YYYY-MM-DD') AS last_email, co.notes,
            coalesce(nullif(split_part(lower(coalesce(p.email, '')), '@', 2), ''), co.domain) AS domain
       FROM perfume.contact_companies co
       LEFT JOIN perfume.contact_people p ON p.company_id = co.id AND p.archived_at IS NULL
      WHERE ${where.join(" AND ")}
      ORDER BY lower(co.name), co.id, p.email NULLS LAST, p.name`, args);
  return r.rows.map((x) => ({
    ...x, action: "Keep", role: x.role ? ROLE_TEXT[x.role] ?? x.role : null, status: x.status ? STATUS_TEXT[x.status] ?? x.status : null,
    company_id: x.company_id, person_id: x.person_id ?? null,
  }));
}

export async function exportWorkbook(c: pg.PoolClient, q: ContactListQuery) {
  const recs = await personRecommendations(c);
  const rows = (await exportRows(c, q)).map((r): ExportRow => {
    const rec = r.person_id ? recs.get(r.person_id) : undefined;
    return { ...r, full_name: companyDisplayName(r.company, r.legal_name, r.contact_code), rec_company: rec?.rec_company ?? null, rec_company_id: rec?.rec_company_id ?? null, rec_match: rec ? String(rec.rec_match) : null, move_to_company: null, move_to_company_id: null };
  });
  const cats = await listCatalogs(c);
  const wb = new ExcelJS.Workbook();
  wb.creator = "TIO Perfumes";
  // Owner 2026-11-29 17:53 CT: one tab for my email contacts, one for leaked emails (each row on ONE tab, so an edit is never read twice);
  // contacts with no email (research, phone-made companies) on their own tab.
  const leaked = rows.filter((r) => r.leaked_from || /Leaked email|Shared list/.test(r.source_kinds ?? ""));
  const leakedIds = new Set(leaked);
  const emails = rows.filter((r) => !leakedIds.has(r) && r.email);
  const other = rows.filter((r) => !leakedIds.has(r) && !r.email);
  const tabs = [["Email contacts", emails], ["Leaked emails", leaked], ["Other leads (no email)", other]] as const;
  const leadSheets = tabs.map(([name, list]) => {
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", xSplit: 4, ySplit: 1 }] });
    ws.columns = EXPORT_COLUMNS.map((col) => ({ header: col.header, key: col.key, width: col.width }));
    for (const r of list) ws.addRow(r);
    const head = ws.getRow(1);
    head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF14314F" } };
    head.height = 20;
    // Read-only columns are grey so the owner sees at a glance what an upload changes.
    EXPORT_COLUMNS.forEach((col, i) => {
      if (!col.edit) ws.getColumn(i + 1).font = { color: { argb: "FF6B7280" } };
    });
    head.font = { bold: true, color: { argb: "FFFFFFFF" } };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: EXPORT_COLUMNS.length } };
    return { ws, n: list.length };
  });
  const labels = await pickLabels(c);
  const moveCol = EXPORT_COLUMNS.findIndex((x) => x.key === "move_to_company") + 1;
  for (const { ws, n: count } of leadSheets) addPickValidation(ws, moveCol, count, "companies", labels.companies.length);
  const review = await addReviewSheets(c, wb, labels);
  addPickListsSheet(wb, labels);

  // The drop-down lists live on their own sheet; every list column of Leads points at its column there.
  const lists = wb.addWorksheet("Lists");
  const listCols: Array<{ name: string; values: string[] }> = [
    { name: "action", values: [...ACTIONS] },
    { name: "role", values: Object.values(ROLE_TEXT) },
    { name: "status", values: Object.values(STATUS_TEXT) },
    ...cats.kinds.filter((k) => k.kind !== "source_kind" && k.kind !== "product_type" && k.kind !== "gender").map((k) => ({ name: k.kind, values: k.values.map((v) => v.value) })),
  ];
  listCols.forEach((l, i) => {
    const col = i + 1;
    lists.getCell(1, col).value = l.name;
    lists.getCell(1, col).font = { bold: true };
    l.values.forEach((v, j) => { lists.getCell(j + 2, col).value = v; });
    lists.getColumn(col).width = 26;
  });
  for (const { ws, n: count } of leadSheets) {
    const last = Math.max(count + 1, 2) + 2000; // room for rows the owner adds
    EXPORT_COLUMNS.forEach((col, i) => {
      if (!col.list) return;
      const li = listCols.findIndex((l) => l.name === col.list);
      if (li < 0) return;
      const letter = lists.getColumn(li + 1).letter;
      const n = Math.max(listCols[li]!.values.length, 1);
      const colLetter = ws.getColumn(i + 1).letter;
      // Lists are offered, not forced: a new type typed by hand is shown in the upload preview and added to the catalog on Apply.
      (ws as unknown as { dataValidations: { add: (range: string, v: unknown) => void } }).dataValidations.add(`${colLetter}2:${colLetter}${last}`, {
        type: "list", allowBlank: true, showErrorMessage: false, formulae: [`Lists!$${letter}$2:$${letter}$${n + 1}`],
      });
    });
  }

  const help = wb.addWorksheet("How to use");
  [
    "1. Tabs: Email contacts · Leaked emails · Other leads (no email) · Phone contacts · Removed from phone · Removed from emails. Filter and sort any tab by name, email, phone, domain or recommended company. Change any white column; grey columns are for reading.",
    "1a. Nothing is assigned on its own. Pick the company in Move to company (people) or Assign to company (phone contacts) — type part of the name (jor…) and the drop-down shows every match (Excel 365). Or pick the person in Or assign to person when the phone contact is someone already on file. Copying a company ID into the ID column works too.",
    "1b. Phone contacts: Action Delete removes one (it goes to Removed from phone). Removed from phone / Removed from emails: Action Put back brings one back.",
    "2. Action: Keep (default), Remove company (the whole company and its people), Remove person (only that person).",
    "3. Role / types / category / status offer drop-downs from the app's Catalogs. A new value you type is shown before it is saved.",
    "4. New leads: add rows at the bottom with no Company ID — or upload a research / leaked-list / phone file as its own sheet.",
    "5. Upload the file on Leads → Excel. The app shows every change, removal and new lead first. Nothing is saved until you press Apply.",
    "Removed contacts are archived, never deleted.",
  ].forEach((t, i) => { help.getCell(i + 1, 1).value = t; });
  help.getColumn(1).width = 120;
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const stamp = new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago", month: "2-digit", day: "2-digit", year: "numeric" }).replace(/\//g, "-");
  return { buf, fileName: `${stamp}-TIO-Perfumes-Contacts-Review.xlsx`, rows: rows.length + review.phones + review.removed_phones + review.removed_companies };
}

/* ------------------------------------------------------------------ upload → preview */

export const uploadSchema = z.object({
  file_name: z.string().trim().min(1).max(300),
  sheets: z.array(z.object({
    name: z.string().max(200),
    rows: z.array(z.array(z.union([z.string().max(4000), z.number(), z.boolean(), z.null()])).max(120)).max(25000),
  })).min(1).max(20),
});
export type UploadInput = z.infer<typeof uploadSchema>;

const norm = (h: unknown) => String(h ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
/** Header names this reads, from the app's own download and from the organized contacts files (Emails / Leaked emails / Phone contacts). */
const ALIASES: Record<string, string[]> = {
  company_id: ["companyid"], person_id: ["personid"], action: ["action"],
  phone_contact_id: ["phonecontactid"], deleted_company_id: ["deletedcompanyid"], assign_to_company_id: ["assigntocompanyid"], move_to_company_id: ["movetocompanyid"],
  assign_to_company: ["assigntocompany"], assign_to_person: ["orassigntoperson", "assigntoperson"], move_to_company: ["movetocompany"],
  company: ["company", "companyname", "companyyourrecords"],
  role: ["role"], vendor_type: ["vendortype"], customer_type: ["customertype"], category: ["category"], other_categories: ["othercategories", "industry", "industries"],
  segment: ["businesstype", "segment"], status: ["status"],
  person: ["person", "fullname", "contactname", "nameintheemail", "contactnameyourrecords", "name"], title: ["title"],
  email: ["email", "emails", "exposedemailtocc"], phones: ["phones", "phone", "phoneyourrecords"],
  country: ["country", "countryfromphonecode", "countryfromphone", "countryrecords"], state: ["state"], city: ["city"], region: ["region"], address: ["address"], website: ["website"],
  zip: ["zip", "zipcode", "postalcode"],
  notes: ["notes", "note"], first_contact: ["firstemail", "firstcontact"], last_email: ["lastemail"],
  leak_no: ["leak"], leak_subject: ["leakedlistemailsubject"], leak_sender: ["leakedfromsenderaddress"], leak_sender_company: ["sendercompany"],
  date_sent: ["datesent"], found_on: ["foundon", "listfoundon", "sourceswherefound", "sources"], record_type: ["recordtype"],
  group: ["groupidlinksalltabs", "groupidemailsphonestab", "groupidemailsfull", "groupid"], subjects: ["samplesubjects"],
  // The final contacts file (owner 2026-11-26 18:55 CT): research rows carry their Source / Type; phone rows say whether the number is real.
  research_source: ["source"], research_type: ["type"], valid: ["validnumber"], section: ["section"], why_removed: ["whyremoved"],
};
const HEADER_LOOKUP = new Map<string, string>();
for (const [field, names] of Object.entries(ALIASES)) for (const n of names) if (!HEADER_LOOKUP.has(n)) HEADER_LOOKUP.set(n, field);

export type SheetKind = "export" | "email" | "leaked" | "phone" | "research" | "removed" | "other" | "phone_review" | "deleted_review";
export function sheetKind(name: string, fields: Set<string>): SheetKind {
  const n = name.toLowerCase();
  // The review tabs of the download (owner 2026-11-29 17:53 CT): read by their ID column, never as new leads.
  if (fields.has("phone_contact_id")) return "phone_review";
  if (fields.has("deleted_company_id")) return "deleted_review";
  if (fields.has("company_id")) return "export";
  if (fields.has("why_removed") || /^removed/.test(n)) return "removed";
  if (fields.has("leak_sender") || /leak/.test(n)) return "leaked";
  if (/prospect|research/.test(n) || (fields.has("research_source") && fields.has("research_type"))) return "research";
  if (/contacts?-?full/.test(n)) return "phone";
  if (/phone/.test(n)) return "phone";
  if (/e-?mail/.test(n)) return "email";
  return "other";
}
const SKIP_SHEETS = /^(summary|lists|pick lists|how to use|readme|catalogs?)$/i;

type Cell = string | number | boolean | null;
export type ParsedRow = { sheet: string; kind: SheetKind; row: number; f: Record<string, string> };

/** The header row is whichever of the first 8 rows names the most known columns (2 at least); a row with no name, email or phone is skipped. */
export function parseSheets(input: UploadInput) {
  const out: ParsedRow[] = [];
  const sheets: Array<{ name: string; kind: SheetKind | "skipped"; header_row: number | null; rows: number; used: number; columns: string[] }> = [];
  for (const sh of input.sheets) {
    if (SKIP_SHEETS.test(sh.name.trim())) { sheets.push({ name: sh.name, kind: "skipped", header_row: null, rows: sh.rows.length, used: 0, columns: [] }); continue; }
    let best = -1; let bestHits = 1;
    sh.rows.slice(0, 8).forEach((r, i) => {
      const hits = new Set(r.map((h) => HEADER_LOOKUP.get(norm(h))).filter(Boolean)).size;
      if (hits > bestHits) { best = i; bestHits = hits; }
    });
    if (best < 0) { sheets.push({ name: sh.name, kind: "skipped", header_row: null, rows: sh.rows.length, used: 0, columns: [] }); continue; }
    const head = sh.rows[best]!.map((h) => HEADER_LOOKUP.get(norm(h)) ?? null);
    // A header named twice ("Country" and "Country (from phone code)") keeps its first column.
    const colOf = new Map<string, number>();
    head.forEach((f, i) => { if (f && !colOf.has(f)) colOf.set(f, i); });
    const fields = new Set(colOf.keys());
    const kind = sheetKind(sh.name, fields);
    let used = 0;
    sh.rows.slice(best + 1).forEach((r: Cell[], j) => {
      const f: Record<string, string> = {};
      for (const [k, i] of colOf) { const v = r[i]; if (v != null && String(v).trim() !== "") f[k] = String(v).trim(); }
      if (!f.company && !f.person && !f.email && !f.phones && !f.company_id && !f.phone_contact_id && !f.deleted_company_id) return;
      // Section rows ("USA  -  1702 phone rows") carry only the first column.
      if (kind === "phone" && !f.phones && !f.email) return;
      // A phone the file marks as not a real number (the extra +1 / +52 copy of a number saved without a code) never comes in.
      if (kind === "phone" && f.valid && /^no/i.test(f.valid)) return;
      // Owner 2026-11-26: "no i do not want the inegi data in the app, it is inaccurate" — INEGI rows are never read.
      if (kind === "research" && f.research_source && /inegi/i.test(f.research_source)
        && !f.research_source.split(/\s*\+\s*/).some((x) => !/inegi/i.test(x))) return;
      out.push({ sheet: sh.name, kind, row: best + j + 2, f });
      used += 1;
    });
    sheets.push({ name: sh.name, kind, header_row: best + 1, rows: sh.rows.length - best - 1, used, columns: [...fields] });
  }
  return { rows: out, sheets };
}

const blank = (v: string | null | undefined) => (v == null || v.trim() === "" ? null : v.trim());
const ROLE_IN: Record<string, "vendor" | "customer" | "both"> = { vendor: "vendor", customer: "customer", both: "both", "vendor + customer": "both", "vendor and customer": "both", "vendor/customer": "both" };
const STATUS_IN: Record<string, string> = { prospect: "prospect", active: "active", dormant: "dormant", "do not email": "do_not_email", do_not_email: "do_not_email" };
export function roleIn(v: string | null | undefined): "vendor" | "customer" | "both" | null | undefined {
  const t = blank(v); if (t == null) return null; return ROLE_IN[t.toLowerCase()];
}
export function actionIn(v: string | null | undefined): "keep" | "remove_company" | "remove_person" {
  const t = (blank(v) ?? "keep").toLowerCase();
  if (/person/.test(t) && /(remove|delete|drop|quitar|borrar)/.test(t)) return "remove_person";
  if (/^(remove|delete|drop|quitar|borrar|no|not necessary|no necesario)/.test(t)) return "remove_company";
  return "keep";
}
const splitList = (v: string | null | undefined) => (blank(v) ? v!.split(/[;,\n|]+/).map((x) => x.trim()).filter(Boolean) : []);
const isoDate = (v: string | null | undefined) => { const t = blank(v); const m = t ? /^(\d{4})-(\d{2})-(\d{2})/.exec(t) : null; return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A file category like "1 Perfume vendor - sent offers/lists" → "Perfume vendor - sent offers/lists"; 1 and 2 are vendors. */
export function fileCategory(v: string | null | undefined): { label: string | null; role: "vendor" | "customer" | null } {
  const t = blank(v); if (!t) return { label: null, role: null };
  const label = t.replace(/^[1-9]\s+/, "").trim();
  // The words say it: "Perfume vendor / supplier", "Linked to a perfume vendor" → vendor; "Perfume customer", "Mexico customer", "Buyer …" → customer.
  const role = /\b(vendor|supplier)\b/i.test(label) ? "vendor" : /\b(customer|buyer)\b/i.test(label) ? "customer" : null;
  return { label, role };
}
/** A research row's Source ("BBB + Customs / key importer") → each source on its own, INEGI left out. */
export function researchSources(v: string | null | undefined): string[] {
  return (blank(v) ?? "").split(/\s*\+\s*/).map((x) => x.trim()).filter((x) => x && !/inegi/i.test(x));
}
const COUNTRY_UNKNOWN = /^(not verified|unknown.*|incomplete.*|usa\/canada.*)$/i;

type CompanyRow = { id: string; name: string; role: string | null; vendor_type: string | null; customer_type: string | null; main_category: string | null;
  categories: string[]; segment: string | null; status: string; country: string | null; state: string | null; city: string | null; region: string | null;
  address: string | null; website: string | null; notes: string | null };
type PersonRow = { id: string; company_id: string; name: string | null; title: string | null; email: string | null; phones: string[] };

const COMPANY_EDIT = ["company", "role", "vendor_type", "customer_type", "other_categories", "status", "country", "state", "city", "region", "address", "website", "notes"] as const;
const PERSON_EDIT = ["person", "title", "email", "phones"] as const;

export type Plan = {
  company_updates: Array<{ id: string; set: Record<string, unknown> }>;
  person_updates: Array<{ id: string; set: Record<string, unknown> }>;
  remove_companies: string[];
  remove_people: string[];
  records: Array<{ rec: ImportRecord; categories: string[]; kind: SheetKind }>;
  unknown: Partial<Record<CatalogKind, string[]>>;
  /** ROUND 178.1: rows whose only address is freemail and that name no company — a person, never minted as a company. */
  skipped_freemail?: number;
  /** Contacts on file that the upload's Removed-Check sheet lists (by email or phone) — archived on Apply unless left out. */
  removed_check?: { people: string[]; companies: string[] };
  /** The review tabs: phone contacts assigned / deleted / put back, people moved, deleted companies put back (owner 2026-11-29 17:53 CT). */
  review?: ReviewPlan;
};

function currentCompanyValue(co: CompanyRow, k: typeof COMPANY_EDIT[number]): string | null {
  switch (k) {
    case "company": return co.name;
    case "role": return co.role;
    case "other_categories": return co.categories.join("; ") || null;
    default: return (co as unknown as Record<string, string | null>)[k] ?? null;
  }
}

/** A row's value for a field, in the form it is stored (role/status codes, lists joined), or undefined when it can't be read. */
function incomingCompanyValue(k: typeof COMPANY_EDIT[number], f: Record<string, string>): string | null | undefined {
  if (k === "role") return roleIn(f.role);
  if (k === "status") { const t = blank(f.status); return t == null ? undefined : STATUS_IN[t.toLowerCase()]; }
  if (k === "company") return blank(f.company) ?? undefined; // a company name is never blanked by an empty cell
  if (k === "other_categories") return splitList(f.other_categories).join("; ") || null;
  return blank(f[k]);
}

function personKey(p: { email?: string | null; phones?: string[]; name?: string | null }) {
  return p.email ? `e:${p.email}` : p.phones?.length ? `p:${phone10(p.phones[0]) ?? p.phones[0]}` : `n:${(p.name ?? "").toLowerCase()}`;
}

/** A row without an ID → the record it adds to (grouped by the file's Group ID, else by email, phone, then name). */
function newRecordKey(r: ParsedRow, free: FreeMailTest): string {
  const f = r.f;
  if (f.group) return `g:${f.group}`;
  const email = blank(f.email)?.toLowerCase();
  if (email) {
    const dom = email.split("@")[1] ?? "";
    // Owner 2026-11-29 15:23 CT: every kind groups by the company's own domain — the leaked-list exception split 19 notino.com people
    // into 19 "Notino" companies (prod, import 11-29 02:35 CT). A personal / ISP address stays its own record.
    if (!free(dom)) return `d:${dom}`;
    return `e:${email}`;
  }
  const ph = phone10(f.phones);
  if (ph) return `p:${ph}`;
  return `n:${(f.company ?? f.person ?? "").toLowerCase()}`;
}

/** ROUND 178.1 — THE ROOT CAUSE of the 465 companies named after an email (owner 12-16 06:08 CT: "you probably created the email as
 *  a company"; the owner deleted them 12:16Z): a row with no company and a freemail address fell through to `person ?? email` and was
 *  minted as its own contact_company named after the address. A freemail address is a PERSON and says nothing about a company:
 *  such a row now returns null — no company is created from it (the preview counts it in skipped_freemail). */
function companyNameFor(r: ParsedRow, free: FreeMailTest): string | null {
  const f = r.f;
  if (blank(f.company)) return f.company!;
  const email = blank(f.email)?.toLowerCase();
  const dom = email?.split("@")[1];
  if (dom && !free(dom)) { const base = dom.split(".")[0] ?? dom; return base.charAt(0).toUpperCase() + base.slice(1); }
  if (dom) return null;
  return blank(f.person) ?? blank(f.phones) ?? "(no name)";
}

const SOURCE_OF: Record<SheetKind, string> = {
  export: "Excel upload", other: "Excel upload", email: "Mailbox (organized contacts file)", leaked: "Leaked vendor lists", phone: "Phone contacts (organized file)",
  research: "Research (final contacts file)", removed: "Removed", phone_review: "Phone contacts review", deleted_review: "Removed from emails",
};

export async function previewUpload(c: pg.PoolClient, input: UploadInput) {
  const { rows, sheets } = parseSheets(input);
  const companies = new Map((await c.query<CompanyRow>(
    `SELECT id, name, role, vendor_type, customer_type, main_category, categories, segment, status, country, state, city, region, address,
            coalesce(website, domain) AS website, notes FROM perfume.contact_companies WHERE archived_at IS NULL`)).rows.map((r) => [r.id, r]));
  const people = new Map((await c.query<PersonRow>(
    `SELECT id, company_id, name, title, email, phones FROM perfume.contact_people WHERE archived_at IS NULL`)).rows.map((r) => [r.id, r]));
  const catalog = new Map<string, Set<string>>();
  for (const r of (await c.query<{ kind: string; value: string }>(`SELECT kind, value FROM perfume.catalog_values WHERE archived_at IS NULL`)).rows) {
    if (!catalog.has(r.kind)) catalog.set(r.kind, new Set());
    catalog.get(r.kind)!.add(r.value.trim().toLowerCase());
  }
  const unknown: Partial<Record<CatalogKind, Set<string>>> = {};
  const checkCatalog = (kind: CatalogKind, v: string | null | undefined) => {
    for (const x of kind === "industry" ? splitList(v) : [blank(v)]) {
      if (!x || catalog.get(kind)?.has(x.toLowerCase())) continue;
      (unknown[kind] ??= new Set()).add(x);
    }
  };

  const plan: Plan = { company_updates: [], person_updates: [], remove_companies: [], remove_people: [], records: [], unknown: {} };
  const changes: Array<{ company: string; person: string | null; field: string; from: string | null; to: string | null }> = [];
  const conflicts: Array<{ company: string; field: string; values: string[] }> = [];
  const notFound: Array<{ sheet: string; row: number; id: string }> = [];
  let existingRows = 0;
  const coEdits = new Map<string, Map<string, Set<string>>>(); // company id → field → distinct new values ("\u0000" = null)
  const removeCo = new Set<string>(); const removePe = new Set<string>();
  const newRows: ParsedRow[] = [];
  const sheetCols = new Map(sheets.map((x) => [x.name, x.columns]));

  const removedEmails = new Set<string>(); const removedPhones = new Set<string>();
  const reviewPhone: ReviewRow[] = []; const reviewDeleted: ReviewRow[] = [];
  const personMoves: Array<{ sheet: string; row: number; person_id: string; to: string; to_name?: string }> = [];
  for (const r of rows) {
    if (r.kind === "phone_review") { reviewPhone.push(r); continue; }
    if (r.kind === "deleted_review") { reviewDeleted.push(r); continue; }
    if (r.kind === "removed") {
      for (const e of splitList(r.f.email)) if (/@/.test(e)) removedEmails.add(e.toLowerCase());
      for (const ph of splitList(r.f.phones)) { const k = phone10(ph); if (k) removedPhones.add(k); }
      continue;
    }
    const cid = r.f.company_id && UUID.test(r.f.company_id) ? r.f.company_id.toLowerCase() : null;
    if (!cid) { newRows.push(r); continue; }
    existingRows += 1;
    const co = companies.get(cid);
    if (!co) { notFound.push({ sheet: r.sheet, row: r.row, id: cid }); continue; }
    const act = actionIn(r.f.action);
    const pid = r.f.person_id && UUID.test(r.f.person_id) ? r.f.person_id.toLowerCase() : null;
    if (act === "remove_company" || (act === "remove_person" && !pid)) { removeCo.add(cid); continue; }
    if (act === "remove_person" && pid) { if (people.has(pid)) removePe.add(pid); continue; }
    const cols = sheetCols.get(r.sheet) ?? [];
    for (const k of COMPANY_EDIT) {
      // A column the sheet doesn't have is left alone; an empty cell in a column it has blanks that field.
      if (!cols.includes(k)) continue;
      const nv = incomingCompanyValue(k, r.f);
      if (nv === undefined) continue;
      if ((currentCompanyValue(co, k) ?? null) === (nv ?? null)) continue;
      if (!coEdits.has(cid)) coEdits.set(cid, new Map());
      const m = coEdits.get(cid)!;
      if (!m.has(k)) m.set(k, new Set());
      m.get(k)!.add(nv ?? "\u0000");
    }
    if (r.f.vendor_type) checkCatalog("vendor_type", r.f.vendor_type);
    if (r.f.customer_type) checkCatalog("customer_type", r.f.customer_type);
    if (r.f.other_categories) checkCatalog("industry", r.f.other_categories);
    if (pid) {
      const pe = people.get(pid);
      if (!pe) { notFound.push({ sheet: r.sheet, row: r.row, id: pid }); continue; }
      const toName = blank(r.f.move_to_company);
      const to = blank(r.f.move_to_company_id)?.toLowerCase();
      if (toName) personMoves.push({ sheet: r.sheet, row: r.row, person_id: pid, to: "", to_name: toName });
      else if (to && to !== pe.company_id) personMoves.push({ sheet: r.sheet, row: r.row, person_id: pid, to });
      const set: Record<string, unknown> = {};
      if (cols.includes("person") && (blank(r.f.person) ?? null) !== (pe.name ?? null)) set.name = blank(r.f.person);
      if (cols.includes("title") && (blank(r.f.title) ?? null) !== (pe.title ?? null)) set.title = blank(r.f.title);
      const em = blank(r.f.email)?.toLowerCase() ?? null;
      if (cols.includes("email") && em !== (pe.email ?? null) && (em == null || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em))) set.email = em;
      const ph = splitList(r.f.phones);
      if (cols.includes("phones") && ph.join("; ") !== pe.phones.join("; ")) set.phones = ph;
      if (Object.keys(set).length) {
        plan.person_updates.push({ id: pid, set });
        for (const [k, v] of Object.entries(set)) changes.push({ company: co.name, person: pe.name ?? pe.email, field: k === "name" ? "person" : k,
          from: k === "phones" ? pe.phones.join("; ") || null : (pe as unknown as Record<string, string | null>)[k] ?? null, to: Array.isArray(v) ? v.join("; ") || null : (v as string | null) });
      }
    }
  }

  for (const [cid, fields] of coEdits) {
    if (removeCo.has(cid)) continue;
    const co = companies.get(cid)!;
    const set: Record<string, unknown> = {};
    for (const [k, vals] of fields) {
      if (vals.size > 1) { conflicts.push({ company: co.name, field: k, values: [...vals].map((v) => (v === "\u0000" ? "(blank)" : v)) }); continue; }
      const v = [...vals][0]!; const val = v === "\u0000" ? null : v;
      set[k] = k === "other_categories" ? splitList(val) : val;
      changes.push({ company: co.name, person: null, field: k, from: currentCompanyValue(co, k as typeof COMPANY_EDIT[number]), to: val });
    }
    if (Object.keys(set).length) plan.company_updates.push({ id: cid, set });
  }
  plan.remove_companies = [...removeCo];
  plan.remove_people = [...removePe].filter((pid) => !removeCo.has(people.get(pid)!.company_id));

  // The file's Removed-Check sheet: contacts already on file with one of its emails or phones are proposed for archive too
  // (owner 2026-11-26 18:11 CT: "REMOVING JUNK ONCE MORE … IN CONTACTS OR PHONE CONTACTS"). A company goes only when every
  // live person of it is on that list.
  const rcPeople = new Set<string>();
  if (removedEmails.size || removedPhones.size) {
    for (const p of people.values()) {
      if ((p.email && removedEmails.has(p.email)) || p.phones.some((x) => { const k = phone10(x); return k ? removedPhones.has(k) : false; })) rcPeople.add(p.id);
    }
  }
  const livePeopleOf = new Map<string, string[]>();
  for (const p of people.values()) { if (!livePeopleOf.has(p.company_id)) livePeopleOf.set(p.company_id, []); livePeopleOf.get(p.company_id)!.push(p.id); }
  const rcCompanies = [...livePeopleOf.entries()].filter(([cid, ids]) => !removeCo.has(cid) && ids.length && ids.every((id) => rcPeople.has(id))).map(([cid]) => cid);
  const rcCoSet = new Set(rcCompanies);
  plan.removed_check = { companies: rcCompanies, people: [...rcPeople].filter((id) => !rcCoSet.has(people.get(id)!.company_id) && !removeCo.has(people.get(id)!.company_id)) };

  // New leads: rows without an ID, grouped into one record each.
  const groups = new Map<string, ParsedRow[]>();
  const free = await loadFreeMail(c);
  for (const r of newRows) { const k = newRecordKey(r, free); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(r); }
  for (const rs of groups.values()) {
    const first = rs.find((r) => r.kind === "email") ?? rs.find((r) => blank(r.f.company)) ?? rs[0]!;
    const cats = new Set<string>();
    let role: "vendor" | "customer" | "both" | null = null;
    const merge = (a: typeof role, b: typeof role) => (!a ? b : !b || a === b ? a : "both");
    const peopleBy = new Map<string, ImportRecord["people"][number]>();
    const origins: NonNullable<ImportRecord["origins"]> = [];
    const name = companyNameFor(first, free);
    if (name === null) { plan.skipped_freemail = (plan.skipped_freemail ?? 0) + rs.length; continue; }
    const co: Record<string, unknown> = { name, source: SOURCE_OF[first.kind] };
    // The company's own web domain (from a work address) so the matcher links the next file to this company, not a copy.
    const workDom = rs.map((r) => blank(r.f.email)?.toLowerCase().split(/[;,\s]+/)[0]?.split("@")[1]).find((d): d is string => Boolean(d && d.includes(".") && !free(d)));
    if (workDom) co.domain = workDom;
    for (const r of rs) {
      const f = r.f;
      const fc = fileCategory(f.category);
      if (fc.label) cats.add(fc.label);
      // The file's own Role column wins (Vendor / Customer / Both); otherwise the category's words; a leaked-list buyer is a customer.
      const fileRole = roleIn(f.role);
      if (fileRole) role = merge(role, fileRole);
      else if (r.kind !== "export" && r.kind !== "other" && fc.role) role = merge(role, fc.role);
      if (r.kind === "leaked") role = merge(role, "customer");
      if (r.kind === "research") {
        const t = blank(f.research_type) ?? "";
        if (/vendor|supplier|brand|maker|exporter/i.test(t)) role = merge(role, "vendor"); else if (/customer|importer|buyer/i.test(t)) role = merge(role, "customer");
        if (t) cats.add(t);
      }
      for (const k of ["vendor_type", "customer_type", "state", "city", "zip", "region", "address", "website", "notes"] as const) if (blank(f[k]) && co[k] == null) co[k] = blank(f[k]);
      // An older file's Business type fills an empty Customer type (Business type folded into Customer type — owner 2026-11-29 18:59 CT).
      if (blank(f.segment) && co.customer_type == null) co.customer_type = BUSINESS_TYPE_TO_CUSTOMER_TYPE[blank(f.segment)!.toLowerCase()] ?? blank(f.segment);
      const country = blank(f.country);
      if (country && !COUNTRY_UNKNOWN.test(country) && co.country == null) co.country = country;
      for (const x of splitList(f.other_categories)) cats.add(x);
      const email = blank(f.email)?.toLowerCase().split(/[;,\s]+/)[0] ?? null;
      const okEmail = email && /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) ? email : null;
      const phones = splitList(f.phones);
      // A research row often repeats the company as its "contact": that is not a person.
      const name = blank(f.person) && blank(f.person)!.toLowerCase() !== (blank(f.company) ?? "").toLowerCase() ? blank(f.person) : null;
      let rowPersonKey: string | null = null;
      if (okEmail || phones.length || name) {
        const p = { name, title: blank(f.title), email: okEmail, phones, first_contact_on: isoDate(f.first_contact ?? f.date_sent), last_email_on: isoDate(f.last_email ?? f.date_sent),
          how_started: r.kind === "leaked" ? "Leaked" : r.kind === "phone" ? "Phone contacts" : r.kind === "email" ? "Email"
            : r.kind === "research" ? researchSources(f.research_source)[0] ?? "Research" : "Excel upload", found_in: blank(f.found_on) };
        // The same person across tabs of one group: same email, or (no email on this row) the same name or one of the same phones.
        let key = personKey(p);
        if (!okEmail && !peopleBy.has(key)) {
          const k10 = new Set(phones.map(phone10).filter(Boolean));
          const hit = [...peopleBy.entries()].find(([, q]) => (name && q.name && q.name.toLowerCase() === name.toLowerCase())
            || (q.phones ?? []).some((x) => k10.has(phone10(x))));
          if (hit) key = hit[0];
        }
        const had = peopleBy.get(key);
        if (had) { had.phones = [...new Set([...(had.phones ?? []), ...phones])]; had.name = had.name ?? name; }
        else if (peopleBy.size < 200) peopleBy.set(key, p);
        rowPersonKey = key;
      }
      const pi = [...peopleBy.keys()].indexOf(rowPersonKey ?? personKey({ email: okEmail, phones, name }));
      if (r.kind === "leaked") {
        const sender = blank(f.leak_sender_company) ?? blank(f.leak_sender) ?? "unknown sender";
        origins.push({ how: "Copied on vendor email", source: `Copied by ${sender}`.slice(0, 300), occurred_on: isoDate(f.date_sent), person_index: pi >= 0 ? pi : null,
          detail: [blank(f.leak_subject), blank(f.found_on) ? `found on ${f.found_on}` : null].filter(Boolean).join(" · ").slice(0, 2000) || null,
          sender_email: blank(f.leak_sender)?.toLowerCase() ?? null, leak_no: f.leak_no && /^\d+$/.test(f.leak_no) ? Number(f.leak_no) : null });
      } else if (r.kind === "phone") {
        origins.push({ how: "Phone contacts", source: `Phone contacts (${blank(f.found_on) ?? blank(f.record_type) ?? "file"})`.slice(0, 300), person_index: pi >= 0 ? pi : null, occurred_on: null });
      } else if (r.kind === "research") {
        // One origin per research source on the row ("BBB + Customs / key importer" → two), so each lead keeps every place it was found.
        for (const src of researchSources(f.research_source)) origins.push({ how: src.slice(0, 200), source: `Research: ${src}`.slice(0, 300), occurred_on: null, person_index: pi >= 0 ? pi : null,
          detail: blank(f.notes)?.slice(0, 2000) ?? null });
      } else if (r.kind === "email") {
        origins.push({ how: "Email", source: `Mailbox (${blank(f.found_on) ?? "file"})`.slice(0, 300), occurred_on: isoDate(f.first_contact), person_index: pi >= 0 ? pi : null,
          detail: blank(f.subjects)?.slice(0, 2000) ?? null });
      } else {
        origins.push({ how: "Excel upload", source: `Excel upload (${input.file_name})`.slice(0, 300), occurred_on: null, person_index: pi >= 0 ? pi : null });
      }
    }
    const dedupOrigins = [...new Map(origins.map((o) => [`${o.how}|${o.source}|${o.person_index}|${o.occurred_on}`, o])).values()].slice(0, 200);
    const cat = [...cats];
    for (const x of cat) checkCatalog("industry", x);
    if (co.vendor_type) checkCatalog("vendor_type", co.vendor_type as string);
    if (co.customer_type) checkCatalog("customer_type", co.customer_type as string);
    const parsed = importRecordSchema.safeParse({
      company: { ...co, role, categories: cat.slice(0, 50) },
      people: [...peopleBy.values()], origins: dedupOrigins,
    });
    if (parsed.success) plan.records.push({ rec: parsed.data, categories: cat, kind: first.kind });
  }

  // Would each new lead join a contact on file, or be new? Same matcher and keys the import uses — read-only here.
  const m = await ContactMatcher.load(c);
  const keys = await nameKeys(c, plan.records.map((r) => r.rec.company.name));
  let wouldMatch = 0;
  const newSamples: Array<{ name: string; kind: SheetKind; category: string | null; email: string | null; phone: string | null; country: string | null; leaked_from: string | null; match: string | null }> = [];
  const byCategory: Record<string, { records: number; match: number }> = {};
  const byKind: Record<string, number> = {};
  plan.records.forEach((r, i) => {
    const [id] = findCompany(m, r.rec, keys[i] || null);
    if (id) wouldMatch += 1;
    const cat = r.categories[0] ?? "(no category)";
    byCategory[cat] ??= { records: 0, match: 0 };
    byCategory[cat].records += 1; if (id) byCategory[cat].match += 1;
    byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
    if (newSamples.length < 300) newSamples.push({ name: r.rec.company.name, kind: r.kind, category: r.categories[0] ?? null, email: r.rec.people.find((p) => p.email)?.email ?? null,
      phone: r.rec.people.find((p) => p.phones?.length)?.phones?.[0] ?? null, country: (r.rec.company.country as string | null) ?? null,
      leaked_from: r.rec.origins?.find((o) => o.how === "Copied on vendor email")?.source.slice(10) ?? null, match: id ? companies.get(id)?.name ?? "on file" : null });
  });
  plan.unknown = Object.fromEntries(Object.entries(unknown).map(([k, v]) => [k, [...v!].sort()])) as Plan["unknown"];
  const review = await planReview(c, { phone: reviewPhone, removedCompanies: reviewDeleted, personMoves });
  plan.review = review.plan;
  // A person moved is named in the preview (the plan keeps the id).
  for (const x of review.summary.list) if (x.what === "Move person") { const pe = people.get(x.who); if (pe) x.who = `${pe.name ?? pe.email ?? x.who} (${companies.get(pe.company_id)?.name ?? ""})`; }

  const summary = {
    file_name: input.file_name, sheets,
    existing: { rows: existingRows, companies_changed: plan.company_updates.length, people_changed: plan.person_updates.length,
      remove_companies: plan.remove_companies.length, remove_people: plan.remove_people.length, not_found: notFound.length, conflicts: conflicts.length },
    changes: changes.slice(0, 500), changes_total: changes.length, conflicts: conflicts.slice(0, 100), not_found: notFound.slice(0, 100),
    removals: [
      ...plan.remove_companies.slice(0, 300).map((id) => ({ scope: "company" as const, company: companies.get(id)?.name ?? id, person: null })),
      ...plan.remove_people.slice(0, 300).map((id) => { const p = people.get(id)!; return { scope: "person" as const, company: companies.get(p.company_id)?.name ?? "", person: p.name ?? p.email }; }),
    ],
    new: { records: plan.records.length, would_match: wouldMatch, would_insert: plan.records.length - wouldMatch, skipped_freemail: plan.skipped_freemail ?? 0,
      people: plan.records.reduce((t, r) => t + r.rec.people.length, 0), by_kind: byKind, by_category: byCategory, samples: newSamples },
    unknown: plan.unknown,
    review: review.summary,
    removed_check: {
      companies: plan.removed_check?.companies.length ?? 0, people: plan.removed_check?.people.length ?? 0,
      list: [
        ...(plan.removed_check?.companies ?? []).slice(0, 300).map((id) => ({ scope: "company" as const, company: companies.get(id)?.name ?? id, person: null })),
        ...(plan.removed_check?.people ?? []).slice(0, 300).map((id) => { const p = people.get(id)!; return { scope: "person" as const, company: companies.get(p.company_id)?.name ?? "", person: p.name ?? p.email }; }),
      ],
    },
  };
  return { summary, plan };
}

export async function saveUpload(c: pg.PoolClient, uid: string, input: UploadInput) {
  const { summary, plan } = await previewUpload(c, input);
  const r = await c.query<{ id: string }>(
    `INSERT INTO perfume.contact_uploads (file_name, summary, plan, created_by) VALUES ($1, $2, $3, $4) RETURNING id`,
    [input.file_name, JSON.stringify(summary), JSON.stringify(plan), uid]);
  return { id: r.rows[0]!.id, summary };
}

export async function listUploads(c: pg.PoolClient) {
  return (await c.query(
    `SELECT id, file_name, status, created_at, applied_at, error, summary->'existing' AS existing, ((summary->'new') - 'samples') - 'by_category' AS new, result, options
       FROM perfume.contact_uploads ORDER BY created_at DESC LIMIT 50`)).rows;
}

export async function getUpload(c: pg.PoolClient, id: string) {
  const r = (await c.query(`SELECT id, file_name, status, summary, options, result, error, created_at, applied_at FROM perfume.contact_uploads WHERE id = $1`, [id])).rows[0];
  if (!r) throw new LeadsError("not_found", "Upload not found.");
  return r;
}

export async function discardUpload(c: pg.PoolClient, id: string) {
  await c.query(`UPDATE perfume.contact_uploads SET status = 'discarded', plan = '{}'::jsonb, updated_at = now() WHERE id = $1 AND status = 'previewed'`, [id]);
}

/* ------------------------------------------------------------------ apply */

export const applySchema = z.object({
  skip_categories: z.array(z.string().max(300)).max(200).default([]),
  skip_kinds: z.array(z.enum(["export", "email", "leaked", "phone", "research", "removed", "other"])).max(7).default([]),
  add_unknown: z.boolean().default(true),
  /** Archive the contacts on file that the upload's Removed-Check sheet lists. Off unless the owner ticks it: that sheet is a
   *  "check and tell me" list (the final file's own words), and it holds real business — Coppel, Lux America — measured 2026-11-27. */
  apply_removed_check: z.boolean().default(false),
});
export type ApplyOptions = z.infer<typeof applySchema>;

const COMPANY_SET_SQL: Record<string, string> = {
  company: "name", role: "role", vendor_type: "vendor_type", customer_type: "customer_type", status: "status",
  country: "country", state: "state", city: "city", region: "region", address: "address", website: "website", notes: "notes",
};

/** Applies a previewed upload in one transaction. Removals archive; nothing is deleted. */
export async function applyPlan(c: pg.PoolClient, uid: string, plan: Plan, opt: ApplyOptions, uploadId: string | null = null) {
  const events: LeadEvent[] = [];
  const result = { companies_changed: 0, people_changed: 0, companies_removed: 0, people_removed: 0, records: 0, inserted: 0, matched: 0,
    people_inserted: 0, origins: 0, skipped: 0, catalog_added: 0, errors: [] as string[] };
  for (const u of plan.company_updates) {
    const sets: string[] = []; const args: unknown[] = [u.id];
    for (const [k, v] of Object.entries(u.set)) {
      if (k === "other_categories") { args.push(v); sets.push(`categories = array_remove(ARRAY(SELECT DISTINCT unnest($${args.length}::text[])), NULL)`); continue; }
      const col = COMPANY_SET_SQL[k]; if (!col) continue;
      args.push(v); sets.push(`${col} = $${args.length}`);
      // ROUND 181.1: an uploaded type is the app's (the file does not say who decided it); a cleared type has no source.
      if (col === "vendor_type" || col === "customer_type") sets.push(`${col}_source = ${v ? "'app'" : "NULL"}`);
    }
    if (!sets.length) continue;
    await c.query("SAVEPOINT u");
    try {
      await c.query(`UPDATE perfume.contact_companies SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 AND archived_at IS NULL`, args); await c.query("RELEASE SAVEPOINT u"); result.companies_changed += 1;
      events.push({ entity: "company", entity_id: u.id, company_id: u.id, action: "edited_in_excel", detail: u.set, upload_id: uploadId });
    }
    catch (e) { await c.query("ROLLBACK TO SAVEPOINT u"); result.errors.push(`company ${u.id}: ${(e as Error).message}`); }
  }
  for (const u of plan.person_updates) {
    const sets: string[] = []; const args: unknown[] = [u.id];
    for (const [k, v] of Object.entries(u.set)) { if (!["name", "title", "email", "phones"].includes(k)) continue; args.push(v); sets.push(`${k} = $${args.length}${k === "phones" ? "::text[]" : ""}`); }
    if (!sets.length) continue;
    await c.query("SAVEPOINT p");
    try {
      const pr = await c.query<{ company_id: string }>(`UPDATE perfume.contact_people SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 AND archived_at IS NULL RETURNING company_id`, args);
      await c.query("RELEASE SAVEPOINT p"); result.people_changed += 1;
      if (pr.rowCount) events.push({ entity: "person", entity_id: u.id, company_id: pr.rows[0]!.company_id, action: "edited_in_excel", detail: u.set, upload_id: uploadId });
    }
    catch (e) { await c.query("ROLLBACK TO SAVEPOINT p"); result.errors.push(`person ${u.id}: ${(e as Error).message.includes("contact_people_email_uq") ? "that email already belongs to another contact" : (e as Error).message}`); }
  }
  if (plan.remove_companies.length) {
    const gone = await c.query<{ id: string }>(`UPDATE perfume.contact_companies SET archived_at = now(), updated_at = now() WHERE id = ANY($1::uuid[]) AND archived_at IS NULL RETURNING id`, [plan.remove_companies]);
    result.companies_removed = gone.rowCount ?? 0;
    await rejectCandidatesOfGone(c, uid, gone.rows.map((g) => g.id), GONE_ARCHIVED);   // ROUND 148.1
    for (const g of gone.rows) events.push({ entity: "company", entity_id: g.id, company_id: g.id, action: "archived_in_excel", upload_id: uploadId });
    await c.query(`UPDATE perfume.contact_people SET archived_at = now(), updated_at = now() WHERE company_id = ANY($1::uuid[]) AND archived_at IS NULL`, [plan.remove_companies]);
  }
  if (opt.apply_removed_check && plan.removed_check) {
    const rc = plan.removed_check;
    if (rc.companies.length) {
      const gone = await c.query<{ id: string }>(`UPDATE perfume.contact_companies SET archived_at = now(), updated_at = now() WHERE id = ANY($1::uuid[]) AND archived_at IS NULL RETURNING id`, [rc.companies]);
      result.companies_removed += gone.rowCount ?? 0;
      await rejectCandidatesOfGone(c, uid, gone.rows.map((g) => g.id), GONE_ARCHIVED);   // ROUND 148.1
      for (const g of gone.rows) events.push({ entity: "company", entity_id: g.id, company_id: g.id, action: "archived_removed_check", upload_id: uploadId });
      await c.query(`UPDATE perfume.contact_people SET archived_at = now(), updated_at = now() WHERE company_id = ANY($1::uuid[]) AND archived_at IS NULL`, [rc.companies]);
    }
    if (rc.people.length) {
      const gone = await c.query<{ id: string; company_id: string }>(`UPDATE perfume.contact_people SET archived_at = now(), updated_at = now() WHERE id = ANY($1::uuid[]) AND archived_at IS NULL RETURNING id, company_id`, [rc.people]);
      result.people_removed += gone.rowCount ?? 0;
      for (const g of gone.rows) events.push({ entity: "person", entity_id: g.id, company_id: g.company_id, action: "archived_removed_check", upload_id: uploadId });
    }
  }
  if (plan.remove_people.length) {
    const gone = await c.query<{ id: string; company_id: string }>(`UPDATE perfume.contact_people SET archived_at = now(), updated_at = now() WHERE id = ANY($1::uuid[]) AND archived_at IS NULL RETURNING id, company_id`, [plan.remove_people]);
    result.people_removed = gone.rowCount ?? 0;
    for (const g of gone.rows) events.push({ entity: "person", entity_id: g.id, company_id: g.company_id, action: "archived_in_excel", upload_id: uploadId });
  }
  const skipCats = new Set(opt.skip_categories);
  const keep = plan.records.filter((r) => !opt.skip_kinds.includes(r.kind as typeof opt.skip_kinds[number]) && !(r.categories.length && r.categories.every((x) => skipCats.has(x))) && !(skipCats.has("(no category)") && !r.categories.length));
  result.skipped = plan.records.length - keep.length;
  for (let i = 0; i < keep.length; i += 500) {
    const t = await importRecords(c, keep.slice(i, i + 500).map((r) => r.rec), uid, emptyTally(), (cid, inserted, rec) => {
      events.push({ entity: "company", entity_id: cid, company_id: cid, action: inserted ? "added_from_upload" : "joined_from_upload",
        detail: { source: rec.company.source, people: rec.people.length, origins: (rec.origins ?? []).map((o) => o.how).slice(0, 20) }, upload_id: uploadId });
    });
    result.records += t.records; result.inserted += t.inserted; result.matched += t.matched; result.people_inserted += t.people_inserted; result.origins += t.origins;
  }
  if (opt.add_unknown) {
    // Only the types still used after the skips go to the catalogs.
    const used = new Set(keep.flatMap((r) => [...r.categories.map((x) => `industry\u0000${x.toLowerCase()}`),
      ...(["vendor_type", "customer_type"] as const).map((k) => `${k}\u0000${String(r.rec.company[k] ?? "").toLowerCase()}`)]));
    const fromEdits = new Set(plan.company_updates.flatMap((u) => Object.entries(u.set).flatMap(([k, v]) =>
      k === "other_categories" ? (v as string[]).map((x) => `industry\u0000${x.toLowerCase()}`) : [`${k}\u0000${String(v ?? "").toLowerCase()}`])));
    for (const [kind, vals] of Object.entries(plan.unknown) as Array<[CatalogKind, string[]]>) {
      for (const v of vals) {
        const key = `${kind}\u0000${v.toLowerCase()}`;
        if (!used.has(key) && !fromEdits.has(key)) continue;
        const r = await c.query(`INSERT INTO perfume.catalog_values (kind, value, sort, created_by) SELECT $1, $2, 500, $3
          WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values WHERE kind = $1 AND lower(btrim(value)) = lower(btrim($2)) AND archived_at IS NULL)`, [kind, v, uid]);
        result.catalog_added += r.rowCount ?? 0;
      }
    }
  }
  const review = plan.review ? await applyReview(c, uid, plan.review, result.errors) : null;
  await logEvents(c, uid, events);
  return { ...result, review };
}

const applying = new Set<string>();
/** Starts Apply in the background (an upload of thousands of leads takes longer than one request); the screen polls the upload. */
export async function startApply(uid: string, id: string, opt: ApplyOptions) {
  const ok = await withCurrentUser(uid, async (c) => (await c.query(
    `UPDATE perfume.contact_uploads SET status = 'applying', options = $2, updated_at = now() WHERE id = $1 AND status IN ('previewed', 'failed') RETURNING id`,
    [id, JSON.stringify(opt)])).rowCount);
  if (!ok) throw new LeadsError("not_applicable", "This upload was already applied or discarded — upload the file again.");
  applying.add(id);
  void (async () => {
    try {
      const result = await withCurrentUser(uid, async (c) => {
        const plan = (await c.query<{ plan: Plan }>(`SELECT plan FROM perfume.contact_uploads WHERE id = $1`, [id])).rows[0]!.plan;
        const res = await applyPlan(c, uid, plan, opt, id);
        await c.query(`UPDATE perfume.contact_uploads SET status = 'applied', result = $2, applied_at = now(), error = NULL, updated_at = now() WHERE id = $1`, [id, JSON.stringify(res)]);
        return res;
      });
      return result;
    } catch (e) {
      await withCurrentUser(uid, (c) => c.query(`UPDATE perfume.contact_uploads SET status = 'failed', error = $2, updated_at = now() WHERE id = $1`, [id, (e as Error).message.slice(0, 2000)])).catch(() => undefined);
    } finally { applying.delete(id); }
  })();
  return { status: "applying" as const };
}

/** An upload left "applying" by a restart (nothing running for it here) is marked failed, so it can be applied again. */
export async function healStaleApplies(uid: string) {
  await withCurrentUser(uid, (c) => c.query(
    `UPDATE perfume.contact_uploads SET status = 'failed', error = 'Stopped by a restart before it finished — nothing was saved; apply again.', updated_at = now()
      WHERE status = 'applying' AND updated_at < now() - interval '10 minutes' AND NOT (id = ANY($1::uuid[]))`, [[...applying]]));
}
