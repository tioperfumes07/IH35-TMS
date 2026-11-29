/**
 * PERFUME catalog cleanup — owner 2026-11-27 17:35 CT: "SHOULDNT THE ITEM PRODUCT TYPES BE REGULAR, TESTER, SET, MINI, DUPES, SAMPLE, VIAL,
 * ETC. AND THEN THE GENDER ASSIGNED FROM THE GENDER CATALOG? AND CUSTOMER TYPES SHOULD BE CLEANER, YOU HAVE MULTIPLE THAT I BELIEVE ARE
 * OVERLAPPING OR THE SAME, JUST OTHER WORDING".
 *
 * Measured on production 2026-11-27 (perfume.items, perfume.catalog_values):
 *   * product types mixed the kind with the gender — "Woman" 6,447 items, "Man" 5,250, "Unisex" 3,819, "Tester Woman" 1,678,
 *     "Man Set" 1,251, "Woman Set" 1,235, "Tester Man" 1,060 — and every one of those items already carries the same gender in its own
 *     gender column (W / M / U), so moving the kind to "Regular" / "Tester" / "Set" loses nothing.
 *   * customer types had 28 values, several the same thing in other words; vendor types had "Brand direct" and "Brand-direct".
 *
 * CLEANUP_PLAN is the proposal, one row per value: merge it into another value (its contacts / items move, the old value is archived,
 * history on every item and on the catalog value). New values the owner named are added. Nothing runs until the owner ticks the rows
 * and presses Apply; a row whose value is already gone shows as done.
 */
import type pg from "pg";
import { z } from "zod";
import { logEvent, logEvents } from "./leads.events.js";
import { CATALOG_LABELS, moveCatalogCarriers, type CatalogKind } from "./leads.service.js";

/** op: merge (default) — the value becomes another value of the same list; to_tag — a review note leaves Relationship / Industry and
 *  becomes a review tag; directory — "X (Market Directory)" becomes X plus the review tag "Market Directory"; rel_out — a relationship
 *  value copied into the industry list leaves it (and fills the relationship when that is empty). */
export type CleanupRow = { key: string; kind: CatalogKind; from: string; to: string; why: string; op?: "merge" | "to_tag" | "directory" | "rel_out" | "type_to_category" | "industry_to_business_type" }; // industry_to_business_type: no plan row uses it (owner 19:58 CT)

const P = (kind: CatalogKind, to: string, why: string, ...from: string[]): CleanupRow[] =>
  from.map((f) => ({ key: `${kind}:${f}`, kind, from: f, to, why }));

export const CLEANUP_PLAN: CleanupRow[] = [
  // Item product types: the kind only; the gender stays in the gender column.
  ...P("product_type", "Regular", "A regular bottle — the gender is already on the item", "Woman", "Man", "Unisex", "Perfume"),
  ...P("product_type", "Tester", "A tester — the gender is already on the item", "Tester Man", "Tester Woman"),
  ...P("product_type", "Set", "A set — the gender is already on the item", "Man Set", "Woman Set"),
  // Customer types: one value per kind of customer.
  ...P("customer_type", "Beer depot", "Same kind of customer", "Beer"),
  ...P("customer_type", "Beauty & cosmetics supply", "Same kind of customer", "Cosmetics"),
  ...P("customer_type", "Distributor", "Same kind of customer", "Distributor / exporter", "Niche & luxury distributor"),
  ...P("customer_type", "Importer", "Same kind of customer", "Importer / wholesaler", "Perfume importer (customs record)"),
  ...P("customer_type", "Wholesale", "Same kind of customer", "Formal wholesale", "Perfume wholesale"),
  ...P("customer_type", "Liquor store", "Same kind of customer", "Wine & liquor"),
  ...P("customer_type", "Perfume retail", "Same kind of customer (a shop that sells perfume)", "Perfume / fragrance retail", "Perfume shop", "Perfume seller", "Perfume retailer/maker", "Retailer"),
  // Business types (segment): the Sección Amarilla import wrote Spanish web slugs beside the English names (measured 2026-11-27:
  // depositos-de-cerveza 265, perfumerias 69, vinos-y-licores 66, cosmeticos 65, cervezas 35, perfumes 20, puros-y-tabacos 12).
  ...P("segment", "Beer depot", "Spanish web slug of the same business type", "depositos-de-cerveza", "cervezas"),
  ...P("segment", "Beauty supply / cosmetics", "Spanish web slug of the same business type", "cosmeticos"),
  ...P("segment", "Perfume (retail/brand)", "Spanish web slug of the same business type", "perfumerias", "perfumes"),
  ...P("segment", "Liquor store", "Spanish web slug of the same business type", "vinos-y-licores"),
  ...P("segment", "Tobacco / smoke shop", "Spanish web slug of the same business type", "puros-y-tabacos"),
  // Contacts: one list per thing (owner 16:54 CT "not mix"; migration 202617200100).
  ...["Phone: Mexico - review", "Phone: Mexico perfume / business", "Phone: US other / personal", "Phone: likely distributor (NJ/NY/FL/CA area code)",
    "Phone: perfume / distributor / business", "US - OTHER", "International contact"].map((v): CleanupRow => ({
    key: `split:tag:${v}`, kind: "review_tag", from: v, to: v, op: "to_tag", why: "A review note, not a relationship or industry — moves to Review tags" })),
  ...["Potential customer (Market Directory)", "Supplier / Brand (Market Directory)"].map((v): CleanupRow => ({
    key: `split:dir:${v}`, kind: "category", from: v, to: v.replace(" (Market Directory)", ""), op: "directory",
    why: "Same relationship; where it came from is kept as the review tag Market Directory" })),
  ...["Potential customer", "Customer", "Supplier / Brand", "Other business contact"].map((v): CleanupRow => ({
    key: `split:rel:${v}`, kind: "category", from: v, to: v, op: "rel_out", why: "A relationship copied into the industry list — stays the relationship only" })),
  // Vendor types.
  ...P("vendor_type", "Brand direct", "Same thing, other spelling", "Brand-direct", "Manufacturer / brand"),
  // PLAN v2 — owner 2026-11-28 19:28 CT: "read each list, some are just worded different but duplicated … each is individual … the names
  // should not be mixed". Measured on production 01:40 UTC 11-29: 12 item product types are the SAME words as item categories (Body Mist 538
  // items, Body care 680, Deodorant 267, Bag 261, Cosmetics 138, Home fragrance 114, Gift with purchase 92, Hair care 68, Accessory 25,
  // Display 18, Box / Packaging 4, Blotter 1). A product type says what form the bottle is in (Regular, Tester, Set, Mini, Sample, Vial,
  // Dupe, Kids); the category says what the product is. Each item keeps the category it has unless it is blank or the default
  // "Perfume" — then the category becomes the value; its product type becomes Regular. History on every item.
  ...["Body Mist", "Body care", "Deodorant", "Bag", "Cosmetics", "Home fragrance", "Gift with purchase", "Hair care", "Accessory", "Display", "Box / Packaging", "Blotter"]
    .map((v): CleanupRow => ({ key: `split:type:${v}`, kind: "product_type", from: v, to: v, op: "type_to_category",
      why: "An item category, not a product type — the item's category becomes it (when blank / Perfume) and its product type Regular" })),
  // Owner 2026-11-28 19:58 CT: customer types (wholesale, retail, retail chain, distributor …), vendor types (brand direct, distributor,
  // trader, dupe, niche brands …) and business type (perfumes, cosmetics, liquor, tobacco …) are three different lists; he cleans the
  // catalogs himself. No row here moves a value from one list to another on P1's reading.
];

/** Values the owner named that the catalogs must carry (added once, never duplicated). */
export const CLEANUP_ADD: Array<{ kind: CatalogKind; value: string }> = [
  { kind: "product_type", value: "Regular" }, { kind: "product_type", value: "Kids" }, { kind: "product_type", value: "Dupe" },
  { kind: "product_type", value: "Sample" }, { kind: "product_type", value: "Vial" }, { kind: "customer_type", value: "Perfume retail" }, { kind: "segment", value: "Beer depot" },
];

type Q = Pick<pg.PoolClient, "query">;

async function splitUsage(c: Q, r: CleanupRow): Promise<number> {
  if (r.op === "type_to_category") return (await c.query<{ n: number }>(`SELECT count(*)::int n FROM perfume.items WHERE product_type = $1 AND merged_into_id IS NULL`, [r.from])).rows[0]!.n;
  const sql = r.op === "industry_to_business_type" ? `SELECT count(*)::int n FROM perfume.contact_companies WHERE archived_at IS NULL AND $1 = ANY(categories)`
    : r.op === "rel_out"
    ? `SELECT count(*)::int n FROM perfume.contact_companies WHERE archived_at IS NULL AND $1 = ANY(categories)`
    : `SELECT count(*)::int n FROM perfume.contact_companies WHERE archived_at IS NULL AND (main_category = $1 OR $1 = ANY(categories))`;
  return (await c.query<{ n: number }>(sql, [r.from])).rows[0]!.n;
}

async function usage(c: Q, kind: CatalogKind, value: string): Promise<number> {
  const sql = kind === "product_type" ? `SELECT count(*)::int n FROM perfume.items WHERE product_type = $1 AND merged_into_id IS NULL`
    : kind === "customer_type" ? `SELECT count(*)::int n FROM perfume.contact_companies WHERE customer_type = $1 AND archived_at IS NULL`
    : kind === "segment" ? `SELECT count(*)::int n FROM perfume.contact_companies WHERE segment = $1 AND archived_at IS NULL`
    : `SELECT count(*)::int n FROM perfume.contact_companies WHERE vendor_type = $1 AND archived_at IS NULL`;
  return (await c.query<{ n: number }>(sql, [value])).rows[0]!.n;
}

/** The plan with what each row would move now (items for product types, companies for customer / vendor types). */
export async function previewCleanup(c: Q) {
  const live = new Set((await c.query<{ k: string }>(`SELECT kind || ':' || value AS k FROM perfume.catalog_values WHERE archived_at IS NULL`)).rows.map((r) => r.k));
  const rows = [];
  for (const r of CLEANUP_PLAN) {
    if (r.op && r.op !== "merge") {
      const n = await splitUsage(c, r);
      rows.push({ ...r, list: r.op === "to_tag" ? "Review tags" : r.op === "type_to_category" ? "Item categories" : r.op === "industry_to_business_type" ? "Business types" : "Relationship", carriers: n, done: n === 0 });
      continue;
    }
    const n = await usage(c, r.kind, r.from);
    rows.push({ ...r, list: CATALOG_LABELS[r.kind], carriers: n, done: !live.has(`${r.kind}:${r.from}`) && n === 0 });
  }
  const adds = CLEANUP_ADD.map((a) => ({ ...a, list: CATALOG_LABELS[a.kind], exists: live.has(`${a.kind}:${a.value}`) }));
  const asOf = (await c.query<{ d: string }>(`SELECT (now() AT TIME ZONE 'America/Chicago')::date::text AS d`)).rows[0]!.d;
  return { rows: rows.map((r) => ({ ...r, counted_on: asOf })), adds };
}

export const applyCleanupSchema = z.object({ keys: z.array(z.string().min(3).max(300)).min(1).max(200) });

/** Applies the picked rows: the values to add first, then each merge (carriers move, the old value archived, history written). */
export async function applyCleanup(c: pg.PoolClient, uid: string, keys: string[]) {
  const picked = CLEANUP_PLAN.filter((r) => keys.includes(r.key));
  for (const a of CLEANUP_ADD) {
    await c.query(
      `INSERT INTO perfume.catalog_values (kind, value, created_by) SELECT $1, $2, $3
        WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values WHERE kind = $1 AND lower(btrim(value)) = lower(btrim($2)) AND archived_at IS NULL)`, [a.kind, a.value, uid]);
  }
  const done: Array<{ key: string; moved: number }> = [];
  for (const r of picked) {
    if (r.op && r.op !== "merge") { done.push({ key: r.key, moved: await applySplit(c, uid, r) }); continue; }
    const to = (await c.query<{ id: string }>(`SELECT id FROM perfume.catalog_values WHERE kind = $1 AND lower(btrim(value)) = lower(btrim($2)) AND archived_at IS NULL`, [r.kind, r.to])).rows[0];
    if (!to) await c.query(`INSERT INTO perfume.catalog_values (kind, value, created_by) VALUES ($1, $2, $3)`, [r.kind, r.to, uid]);
    const m = await moveCatalogCarriers(c, r.kind, r.from, r.to, uid, "catalog_cleanup");
    const old = await c.query<{ id: string }>(
      `UPDATE perfume.catalog_values SET archived_at = now(), updated_at = now() WHERE kind = $1 AND value = $2 AND archived_at IS NULL RETURNING id`, [r.kind, r.from]);
    for (const o of old.rows) {
      await logEvent(c, uid, { entity: "catalog_value", entity_id: o.id, action: "merged", detail: { kind: r.kind, from: r.from, to: r.to, contacts_moved: m.moved, items_moved: m.itemsMoved } });
    }
    done.push({ key: r.key, moved: m.moved + m.itemsMoved });
  }
  return { applied: done.length, moved: done.reduce((s, d) => s + d.moved, 0), rows: done };
}

export class CatalogMergeError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

/**
 * Owner 2026-11-27 16:57 CT: "WE SHOULD NOT HAVE DUPLICATE ITEMS IN LISTS, IF SO, WE SOULD BE ABLE TO MERGE". One value merges into another
 * of the SAME list: every contact / item / family carrying it moves (history on each item and family), the merged value is archived
 * (never deleted) and the catalog history says where it went.
 */
export async function mergeCatalogValue(c: pg.PoolClient, uid: string, fromId: string, intoId: string) {
  if (fromId === intoId) throw new CatalogMergeError("same_value", "Pick a different value to merge into.");
  const rows = (await c.query<{ id: string; kind: CatalogKind; value: string }>(
    `SELECT id::text, kind, value FROM perfume.catalog_values WHERE id = ANY($1::uuid[]) AND archived_at IS NULL FOR UPDATE`, [[fromId, intoId]])).rows;
  const from = rows.find((r) => r.id === fromId), into = rows.find((r) => r.id === intoId);
  if (!from || !into) throw new CatalogMergeError("not_found", "That value is no longer in the list.");
  if (from.kind !== into.kind) throw new CatalogMergeError("other_list", "A value merges only into a value of the same list.");
  if (from.kind === "source_kind") throw new CatalogMergeError("source_kind_fixed", "Lead source kinds come from where a lead was found; archive instead.");
  const m = await moveCatalogCarriers(c, from.kind, from.value, into.value, uid, "catalog_merge");
  await c.query(`UPDATE perfume.catalog_values SET archived_at = now(), updated_at = now() WHERE id = $1::uuid`, [fromId]);
  await logEvent(c, uid, { entity: "catalog_value", entity_id: fromId, action: "merged", detail: { kind: from.kind, from: from.value, to: into.value, into_id: intoId, contacts_moved: m.moved, items_moved: m.itemsMoved } });
  await logEvent(c, uid, { entity: "catalog_value", entity_id: intoId, action: "merged_in", detail: { kind: from.kind, from: from.value, from_id: fromId, contacts_moved: m.moved, items_moved: m.itemsMoved } });
  return { moved: m.moved + m.itemsMoved, into: into.value };
}

/** One contact-category split row (owner 16:54 CT): every company carrying the value moves, one history row each (perfume.lead_events). */
/** A product type that is really an item category: the item keeps its own category unless blank or the default "Perfume", then takes
 *  the value; its product type becomes Regular. One item history row each; the product-type value is archived (never deleted). */
async function typeToCategory(c: pg.PoolClient, uid: string, r: CleanupRow): Promise<number> {
  await c.query(`INSERT INTO perfume.catalog_values (kind, value, created_by) SELECT 'item_category', $1, $2
                  WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values WHERE kind = 'item_category' AND lower(btrim(value)) = lower(btrim($1)) AND archived_at IS NULL)`, [r.from, uid]);
  const res = await c.query<{ id: string; old_category: string | null; new_category: string | null }>(
    `WITH t AS (SELECT id, category AS old_category FROM perfume.items WHERE product_type = $1 AND merged_into_id IS NULL FOR UPDATE)
     UPDATE perfume.items i SET product_type = 'Regular',
            category = CASE WHEN t.old_category IS NULL OR t.old_category = 'Perfume' THEN $1 ELSE t.old_category END, updated_at = now()
       FROM t WHERE i.id = t.id RETURNING i.id::text, t.old_category, i.category AS new_category`, [r.from]);
  if (res.rows.length) {
    await c.query(
      `INSERT INTO perfume.item_events (item_id, kind, detail, created_by)
       SELECT (x->>'id')::uuid, 'attributes', jsonb_build_object('from', jsonb_build_object('product_type', $2::text, 'category', x->'old'),
                'to', jsonb_build_object('product_type', 'Regular', 'category', x->'new'), 'via', 'catalog_cleanup_v2'), $3
         FROM jsonb_array_elements($1::jsonb) x`,
      [JSON.stringify(res.rows.map((x) => ({ id: x.id, old: x.old_category, new: x.new_category }))), r.from, uid]);
  }
  const old = await c.query<{ id: string }>(`UPDATE perfume.catalog_values SET archived_at = now(), updated_at = now() WHERE kind = 'product_type' AND value = $1 AND archived_at IS NULL RETURNING id::text`, [r.from]);
  for (const o of old.rows) await logEvent(c, uid, { entity: "catalog_value", entity_id: o.id, action: "merged", detail: { kind: "product_type", from: r.from, to: `item category ${r.from}`, items_moved: res.rowCount ?? 0 } });
  return res.rowCount ?? 0;
}

async function applySplit(c: pg.PoolClient, uid: string, r: CleanupRow): Promise<number> {
  if (r.op === "type_to_category") return typeToCategory(c, uid, r);
  let q: string;
  if (r.op === "industry_to_business_type") {
    q = `UPDATE perfume.contact_companies SET business_types = (SELECT array(SELECT DISTINCT unnest(business_types || ARRAY[$1::text]))),
            segment = coalesce(segment, $1), categories = array_remove(categories, $1), updated_at = now()
          WHERE archived_at IS NULL AND $1 = ANY(categories) RETURNING id::text`;
  } else if (r.op === "to_tag") {
    q = `UPDATE perfume.contact_companies SET review_tags = (SELECT array(SELECT DISTINCT unnest(review_tags || ARRAY[$1::text]))),
            main_category = CASE WHEN main_category = $1 THEN (SELECT x FROM unnest(categories) x WHERE x IN ('Potential customer', 'Customer', 'Supplier / Brand', 'Other business contact') LIMIT 1) ELSE main_category END,
            categories = array_remove(categories, $1), updated_at = now()
          WHERE archived_at IS NULL AND (main_category = $1 OR $1 = ANY(categories)) RETURNING id::text`;
  } else if (r.op === "directory") {
    q = `UPDATE perfume.contact_companies SET review_tags = (SELECT array(SELECT DISTINCT unnest(review_tags || ARRAY['Market Directory']))),
            main_category = CASE WHEN main_category = $1 OR main_category IS NULL THEN $2 ELSE main_category END,
            categories = array_remove(array_remove(categories, $1), $2), updated_at = now()
          WHERE archived_at IS NULL AND (main_category = $1 OR $1 = ANY(categories)) RETURNING id::text`;
  } else {
    q = `UPDATE perfume.contact_companies SET main_category = coalesce(main_category, $1), categories = array_remove(categories, $1), updated_at = now()
          WHERE archived_at IS NULL AND $1 = ANY(categories) RETURNING id::text`;
  }
  const res = await c.query<{ id: string }>(q, r.op === "directory" ? [r.from, r.to] : [r.from]);
  await logEvents(c, uid, res.rows.map((x) => ({ entity: "company" as const, entity_id: x.id, company_id: x.id, action: "category_split", detail: { op: r.op, value: r.from, to: r.to } })));
  if (r.op === "directory" || r.op === "industry_to_business_type") {
    const kind = r.op === "directory" ? "category" : "industry";
    const old = await c.query<{ id: string }>(`UPDATE perfume.catalog_values SET archived_at = now(), updated_at = now() WHERE kind = $2 AND value = $1 AND archived_at IS NULL RETURNING id::text`, [r.from, kind]);
    for (const o of old.rows) await logEvent(c, uid, { entity: "catalog_value", entity_id: o.id, action: "merged", detail: { kind, from: r.from, to: r.to, contacts_moved: res.rowCount ?? 0 } });
  }
  return res.rowCount ?? 0;
}

export type CatalogDuplicateEntry = { id: string; value: string; contacts: number };
export type CatalogDuplicateGroup = { kind: string; label: string; norm: string; entries: CatalogDuplicateEntry[] };

/** Computed duplicate detector (L.60.3): finds near-duplicate groups (case/space-insensitive) across catalog_values + person_titles. */
export async function findCatalogDuplicates(c: Q): Promise<{ groups: CatalogDuplicateGroup[] }> {
  // catalog_values: group by kind + normalized value (lowercase, trim, collapse whitespace)
  const catRows = (await c.query<{ kind: string; norm: string; ids: string[]; values: string[] }>(`
    SELECT kind,
           lower(regexp_replace(btrim(value), '[[:space:]]+', ' ', 'g')) AS norm,
           array_agg(id::text ORDER BY created_at) AS ids,
           array_agg(value       ORDER BY created_at) AS values
    FROM perfume.catalog_values WHERE archived_at IS NULL
    GROUP BY kind, lower(regexp_replace(btrim(value), '[[:space:]]+', ' ', 'g'))
    HAVING count(*) > 1
    ORDER BY kind, norm
  `)).rows;

  // person_titles: group by normalized name
  const titleRows = (await c.query<{ norm: string; ids: string[]; names: string[]; counts: number[] }>(`
    WITH t AS (
      SELECT pt.id::text, pt.name, pt.created_at,
             lower(regexp_replace(btrim(pt.name), '[[:space:]]+', ' ', 'g')) AS norm,
             (SELECT count(*)::int FROM perfume.contact_people cp WHERE cp.title_id = pt.id AND cp.archived_at IS NULL) AS people
      FROM perfume.person_titles pt WHERE pt.archived_at IS NULL
    )
    SELECT norm,
           array_agg(id      ORDER BY created_at) AS ids,
           array_agg(name    ORDER BY created_at) AS names,
           array_agg(people  ORDER BY created_at) AS counts
    FROM t GROUP BY norm HAVING count(*) > 1 ORDER BY norm
  `)).rows;

  const groups: CatalogDuplicateGroup[] = [
    ...catRows.map((r) => ({
      kind: r.kind, label: CATALOG_LABELS[r.kind as CatalogKind] ?? r.kind, norm: r.norm,
      entries: r.ids.map((id, i) => ({ id, value: r.values[i]!, contacts: 0 })),
    })),
    ...titleRows.map((r) => ({
      kind: "person_title", label: "Job titles", norm: r.norm,
      entries: r.ids.map((id, i) => ({ id, value: r.names[i]!, contacts: r.counts[i]! })),
    })),
  ];

  return { groups };
}
