/**
 * PERFUME-ITEM-FILE (owner 2026-11-26 22:51 CT): "IN ITEMS, I ALREADY PROVIDED YOU WITH UPCS AND TIO PERFUMES INTERNAL CODES AS
 * WELL AS HK INTERNAL CODES, WE NEED THE ITEM FILE FOR EACH ITEM ETC SO WE CAN EDIT, ETC AND THE LINKAGE SCREEN THAT SHOWS THE
 * ITEM UPC AND LINKED TO AND DESCRIPTIONS TO ALL LINKED".
 *
 * Where each code lives (read from his own files on prod, 2026-11-27):
 *   - UPC            perfume.item_upcs (one item per UPC; an item can carry several — new presentations, seasonal sets).
 *   - HK code        the item number on his HK inventory report (HK-TIO-inventory, column 2) and the first column of his offer
 *                    list — the same numbers (581 of 582 offer lines match the HK file). Remembered per item in
 *                    perfume.item_aliases under his own lists (vendors of kind inventory / offer).
 *   - TIO code       perfume.items.internal_code ("My code" on the desk; one per item). His offer list carries a second code
 *                    column (column 3); "Fill codes from my lists" copies it where it names exactly one item — he presses it.
 * Every edit is one perfume.item_events row. Moving a UPC or an HK code to another item is how a wrong link is corrected;
 * nothing is deleted. Never accounting.
 */
import type pg from "pg";
import { z } from "zod";
import { embeddedUpcsOf, identify, looseKey, normalizeUpc } from "./normalize.js";
import { displayNameOf } from "./matching.js";
import { itemProfile } from "./profiles.service.js";
import { confirmRow, invalidateGridCache } from "./desk.service.js";
import { identityFromKey, majorityDecision, upcMajority, type KeyVote } from "./upc-majority.js";
import { setItemFamily } from "./families.service.js";
import { carryItemLinkOnMerge, returnItemLinkOnSplit } from "../scentsx/item-links.service.js";
import { textKeyOf } from "./matching.js";

export class ItemInvalid extends Error {}
export class ItemNotFound extends Error { constructor() { super("not_found"); } }

async function event(c: pg.PoolClient, itemId: string, uid: string | null, kind: string, detail: Record<string, unknown> = {}) {
  await c.query(`INSERT INTO perfume.item_events (item_id, kind, detail, created_by) VALUES ($1, $2, $3::jsonb, $4)`, [itemId, kind, JSON.stringify(detail), uid]);
}
async function liveItem(c: pg.PoolClient, id: string) {
  const r = (await c.query<{ id: string; display_name: string; internal_code: string | null; brand: string; name: string; size_ml: string | null; conc: string | null;
    gender: string | null; flags: string[] | null; identity_key: string; model: string | null; product_type: string | null; category: string | null; description: string | null;
    case_pack: number | null; min_order_qty: number | null; weight_g: string | null; origin_country: string | null; hs_code: string | null } & ControlRow>(
    `SELECT id, display_name, internal_code, brand, name, size_ml::text, conc, gender, flags, identity_key, model, product_type, category, description,
            case_pack, min_order_qty, weight_g::text, origin_country, hs_code, pos_code, ticket_description, sold_by, pack_unit, units_per_pack, preferred_vendor_id, is_stock_item, is_active, special_price_cents::float8 AS special_price_cents, min_price_cents::float8 AS min_price_cents, price_locked, is_exclusive, is_new_launch
       FROM perfume.items WHERE id = $1 AND merged_into_id IS NULL FOR UPDATE`, [id])).rows[0];
  if (!r) throw new ItemNotFound();
  return r;
}
const nameOf = async (c: pg.PoolClient, id: string) => (await c.query<{ display_name: string }>(`SELECT display_name FROM perfume.items WHERE id = $1`, [id])).rows[0]?.display_name ?? "another item";

/* ------------------------------------------------------------------ the item file list */

const MINE_KINDS = `('inventory', 'offer')`;
const csvText = z.string().max(4000).optional().transform((v) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean).slice(0, 200) : []));
const csv = <T extends string>(allowed: readonly T[]) =>
  z.string().max(400).optional().transform((v) => (v ? v.split(",").map((x) => x.trim()).filter((x): x is T => (allowed as readonly string[]).includes(x)) : [] as T[]));
/** Set-based (one pass per table, never a sub-query per item — FORCE RLS makes per-row sub-queries slow, see listItemFile):
 *  IN_STOCK = on hand > 0 across every location; BOUGHT = ever bought: an opening / receipt stock move, a purchase order line
 *  received, or a cost on file (perfume.item_costs, from my inventory); LOW = below its minimum at a location. */
const IN_STOCK_IDS = `(SELECT item_id FROM perfume.item_stock GROUP BY item_id HAVING sum(qty) > 0)`;
const BOUGHT_IDS = `(SELECT item_id FROM perfume.stock_moves WHERE kind IN ('opening', 'receipt')
  UNION SELECT item_id FROM perfume.purchase_order_lines WHERE qty_received > 0 AND item_id IS NOT NULL UNION SELECT item_id FROM perfume.item_costs)`;
const LOW_IDS = `(SELECT item_id FROM perfume.item_stock WHERE min_qty IS NOT NULL AND qty < min_qty)`;
export const listQuery = z.object({
  q: z.string().trim().max(200).optional(),
  has: z.enum(["tio", "no_tio", "hk", "no_hk", "upc", "no_upc", "mine", "active", "inactive"]).optional(),
  /** Owner 23:23 CT: "SHOW ALL ITEMS OUR AND VENDORS BUT HAVE TOGGLE ONLY OUR ITEMS AND THEN ONLY VENDORS OR ALL". Ours = on my
   *  inventory / offer list in use; vendors = on a supplier's or competitor's list in use and not on mine. */
  scope: z.enum(["mine", "vendors", "all"]).default("all"),
  /** Owner 2026-11-27 17:28 CT: "IN ITEMS WE SHOLD ALSO HAVE FILTERS, MULTIPLE DROP DOWN, IN STOCK, NEVER PURCHASED, OUT OF STOCK".
   *  Comma lists; empty = all. stock: in_stock · out_of_stock (bought before, none on hand) · never_purchased · below_min. */
  stock: csv(["in_stock", "out_of_stock", "never_purchased", "below_min"]),
  brand: csvText, product_type: csvText, gender: csvText, category: csvText, conc: csvText, origin: csvText, scent: csvText,
  family: csvText,
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
function filters(f: z.infer<typeof listQuery>, args: unknown[]) {
  const where = ["i.merged_into_id IS NULL"];
  const hk = `EXISTS (SELECT 1 FROM perfume.item_aliases a JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind IN ${MINE_KINDS} WHERE a.item_id = i.id AND a.sku IS NOT NULL)`;
  const upc = `EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = i.id)`;
  if (f.q) {
    const q = f.q.trim();
    args.push(`%${q.toLowerCase()}%`); const like = `$${args.length}`;
    args.push(q); const exact = `$${args.length}`;
    args.push(normalizeUpc(q) || null); const u = `$${args.length}`;
    where.push(`(lower(i.display_name) LIKE ${like} OR lower(i.brand || ' ' || i.name) LIKE ${like} OR i.internal_code = ${exact} OR upper(i.pos_code) = upper(${exact})
      OR EXISTS (SELECT 1 FROM perfume.item_upcs x WHERE x.item_id = i.id AND x.upc = ${u})
      OR EXISTS (SELECT 1 FROM perfume.item_aliases a WHERE a.item_id = i.id AND a.sku = ${exact}))`);
  }
  if (f.has === "tio") where.push("i.internal_code IS NOT NULL");
  if (f.has === "no_tio") where.push("i.internal_code IS NULL");
  if (f.has === "hk") where.push(hk);
  if (f.has === "no_hk") where.push(`NOT ${hk}`);
  if (f.has === "upc") where.push(upc);
  if (f.has === "no_upc") where.push(`NOT ${upc}`);
  if (f.has === "active") where.push("i.is_active");
  if (f.has === "inactive") where.push("NOT i.is_active");
  const onMine = `EXISTS (SELECT 1 FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = i.id AND v.kind IN ${MINE_KINDS} AND l.is_current AND l.voided_at IS NULL)`;
  const onVendor = `EXISTS (SELECT 1 FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = i.id AND v.kind NOT IN ${MINE_KINDS} AND l.is_current AND l.voided_at IS NULL)`;
  if (f.scope === "mine") where.push(onMine);
  if (f.scope === "vendors") where.push(`${onVendor} AND NOT ${onMine}`);
  const list = (vals: string[] | undefined, expr: string) => { if (vals?.length) { args.push(vals); where.push(`${expr} = ANY($${args.length}::text[])`); } };
  list(f.brand, "i.brand"); list(f.product_type, "coalesce(i.product_type, '')"); list(f.gender, "coalesce(i.gender, '')");
  list(f.category, "coalesce(i.category, '')"); list(f.conc, "coalesce(i.conc, '')"); list(f.origin, "coalesce(i.origin_country, '')");
  list(f.family, "coalesce(i.family_id::text, '')");
  if (f.scent?.length) { args.push(f.scent); where.push(`i.family_id IN (SELECT id FROM perfume.item_families WHERE olfactory_family = ANY($${args.length}::text[]))`); }
  if (f.stock?.length) {
    const st: Record<string, string> = {
      in_stock: `i.id IN ${IN_STOCK_IDS}`, out_of_stock: `(i.id NOT IN ${IN_STOCK_IDS} AND i.id IN ${BOUGHT_IDS})`, never_purchased: `i.id NOT IN ${BOUGHT_IDS}`,
      below_min: `i.id IN ${LOW_IDS}`,
    };
    where.push(`(${f.stock.map((k) => st[k]).join(" OR ")})`);
  }
  if (f.has === "mine") where.push(`EXISTS (SELECT 1 FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = i.id AND v.kind IN ${MINE_KINDS} AND l.is_current AND l.voided_at IS NULL)`);
  return where.join(" AND ");
}
/** One pass per table for the page's ids (never a sub-query per item): every row read pays the FORCE RLS owner check, so the
 *  first build — one correlated sub-query per item and per KPI — took 26 s on prod (measured 2026-11-27 in the owner's browser). */
export async function listItemFile(c: pg.PoolClient, f: z.infer<typeof listQuery>) {
  const args: unknown[] = [];
  const where = filters(f, args);
  const total = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM perfume.items i WHERE ${where}`, args)).rows[0]!.n;
  args.push(f.limit, f.offset);
  const page = (await c.query<{ id: string; display_name: string; brand: string; name: string; size_ml: number | null; conc: string | null; gender: string | null;
    flags: string[] | null; tio_code: string | null; model: string | null; product_type: string | null; category: string | null; description: string | null; family_id: string | null; family: string | null;
    case_pack: number | null; min_order_qty: number | null; weight_g: number | null; origin_country: string | null; hs_code: string | null } & ControlRow & { preferred_vendor: string | null }>(
    `SELECT i.id, i.display_name, i.brand, i.name, i.size_ml::float8 AS size_ml, i.conc, i.gender, i.flags, i.internal_code AS tio_code,
            i.model, i.product_type, i.category, i.description, i.family_id,
            i.case_pack, i.min_order_qty, i.weight_g::float8 AS weight_g, i.origin_country, i.hs_code,
            i.pos_code, i.ticket_description, i.sold_by, i.pack_unit, i.units_per_pack, i.preferred_vendor_id, i.is_stock_item, i.is_active,
            i.special_price_cents::float8 AS special_price_cents, i.min_price_cents::float8 AS min_price_cents, i.price_locked, i.is_exclusive, i.is_new_launch,
            (SELECT v.name FROM perfume.vendors v WHERE v.id = i.preferred_vendor_id) AS preferred_vendor,
            (SELECT f.name FROM perfume.item_families f WHERE f.id = i.family_id) AS family
       FROM perfume.items i WHERE ${where} ORDER BY i.display_name, i.id LIMIT $${args.length - 1} OFFSET $${args.length}`, args)).rows;
  if (!page.length) return { total, rows: [] };
  const ids = page.map((r) => r.id);
  const upcs = await c.query<{ item_id: string; upcs: string[] }>(
    `SELECT item_id, array_agg(upc ORDER BY upc) AS upcs FROM perfume.item_upcs WHERE item_id = ANY($1::uuid[]) GROUP BY item_id`, [ids]);
  const hks = await c.query<{ item_id: string; codes: string[] }>(
    `SELECT a.item_id, array_agg(DISTINCT a.sku) AS codes FROM perfume.item_aliases a JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind IN ${MINE_KINDS}
      WHERE a.item_id = ANY($1::uuid[]) AND a.sku IS NOT NULL GROUP BY a.item_id`, [ids]);
  const lines = await c.query<{ item_id: string; lists_linked: number; best: number | null; last: number | null }>(
    `SELECT r.item_id, count(DISTINCT l.vendor_id)::int AS lists_linked,
            min(r.price_cents) FILTER (WHERE v.kind = 'buy' AND r.price_cents > 0)::int AS best,
            round(avg(r.price_cents) FILTER (WHERE v.kind = 'inventory' AND r.price_cents >= 100))::int AS last
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = ANY($1::uuid[]) GROUP BY r.item_id`, [ids]);
  const avg = await c.query<{ item_id: string; avg_cost_cents: number | null }>(`SELECT item_id, avg_cost_cents FROM perfume.item_costs WHERE item_id = ANY($1::uuid[])`, [ids]);
  const U = new Map(upcs.rows.map((r) => [r.item_id, r.upcs])), H = new Map(hks.rows.map((r) => [r.item_id, r.codes]));
  const L = new Map(lines.rows.map((r) => [r.item_id, r])), A = new Map(avg.rows.map((r) => [r.item_id, r.avg_cost_cents]));
  return {
    total,
    rows: page.map((p) => ({
      ...p, upcs: U.get(p.id) ?? [], hk_codes: H.get(p.id) ?? [], lists_linked: L.get(p.id)?.lists_linked ?? 0,
      best_cost_cents: L.get(p.id)?.best ?? null, my_avg_cost_cents: A.get(p.id) ?? null, my_last_cost_cents: L.get(p.id)?.last ?? null,
    })),
  };
}
/** The filter drop-downs: every value on live items with how many carry it ('' = not set), and the stock counts. */
export async function itemFileFacets(c: pg.PoolClient) {
  const facet = async (expr: string) => (await c.query<{ value: string; count: number }>(
    `SELECT ${expr} AS value, count(*)::int AS count FROM perfume.items i WHERE i.merged_into_id IS NULL GROUP BY 1 ORDER BY 2 DESC, 1`)).rows;
  const fam = (await c.query<{ value: string; label: string; count: number }>(
    `SELECT f.id::text AS value, concat_ws(' · ', f.brand, f.name) AS label, count(i.id)::int AS count
       FROM perfume.item_families f JOIN perfume.items i ON i.family_id = f.id AND i.merged_into_id IS NULL WHERE f.archived_at IS NULL GROUP BY 1, 2 ORDER BY 2`)).rows;
  const stock = (await c.query<{ in_stock: number; out_of_stock: number; never_purchased: number; below_min: number }>(
    `WITH live AS (SELECT id FROM perfume.items WHERE merged_into_id IS NULL), ins AS ${IN_STOCK_IDS}, b AS ${BOUGHT_IDS}, lo AS ${LOW_IDS}
     SELECT count(*) FILTER (WHERE ins.item_id IS NOT NULL)::int AS in_stock,
            count(*) FILTER (WHERE ins.item_id IS NULL AND b.item_id IS NOT NULL)::int AS out_of_stock,
            count(*) FILTER (WHERE b.item_id IS NULL)::int AS never_purchased,
            count(*) FILTER (WHERE live.id IN (SELECT item_id FROM lo))::int AS below_min
       FROM live LEFT JOIN ins ON ins.item_id = live.id LEFT JOIN (SELECT DISTINCT item_id FROM b) b ON b.item_id = live.id`)).rows[0]!;
  return {
    brand: await facet("coalesce(i.brand, '')"), product_type: await facet("coalesce(i.product_type, '')"), gender: await facet("coalesce(i.gender, '')"),
    category: await facet("coalesce(i.category, '')"), conc: await facet("coalesce(i.conc, '')"), origin: await facet("coalesce(i.origin_country, '')"),
    scent: (await c.query<{ value: string; count: number }>(
      `SELECT f.olfactory_family AS value, count(i.id)::int AS count FROM perfume.item_families f JOIN perfume.items i ON i.family_id = f.id AND i.merged_into_id IS NULL
        WHERE f.archived_at IS NULL AND f.olfactory_family IS NOT NULL GROUP BY 1 ORDER BY 2 DESC, 1`)).rows,
    family: fam, stock,
  };
}

export async function itemFileCounts(c: pg.PoolClient) {
  return (await c.query(
    `WITH live AS (SELECT id, internal_code FROM perfume.items WHERE merged_into_id IS NULL),
          cur AS (SELECT r.item_id, v.kind FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
                    JOIN perfume.vendors v ON v.id = l.vendor_id WHERE r.item_id IS NOT NULL),
          mine AS (SELECT DISTINCT item_id FROM cur WHERE kind IN ${MINE_KINDS}),
          vend AS (SELECT DISTINCT item_id FROM cur WHERE kind NOT IN ${MINE_KINDS})
     SELECT (SELECT count(*) FROM live)::int AS items,
            (SELECT count(*) FROM live WHERE internal_code IS NOT NULL)::int AS with_tio,
            (SELECT count(DISTINCT a.item_id) FROM perfume.item_aliases a JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind IN ${MINE_KINDS}
               JOIN live ON live.id = a.item_id WHERE a.sku IS NOT NULL)::int AS with_hk,
            (SELECT count(DISTINCT u.item_id) FROM perfume.item_upcs u JOIN live ON live.id = u.item_id)::int AS with_upc,
            (SELECT count(*) FROM mine)::int AS mine,
            (SELECT count(*) FROM (SELECT item_id FROM vend EXCEPT SELECT item_id FROM mine) x)::int AS vendors_only`)).rows[0];
}

/* ------------------------------------------------------------------ one item's file */

export async function getItemFile(c: pg.PoolClient, id: string) {
  const p = await itemProfile(c, id);
  if ("merged_into_id" in p) return p;
  const hk = (await c.query(
    `SELECT a.id, a.sku, v.name AS list, a.method, a.confirmed_at FROM perfume.item_aliases a JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind IN ${MINE_KINDS}
      WHERE a.item_id = $1 AND a.sku IS NOT NULL ORDER BY a.sku, v.name`, [id])).rows;
  const costs = (await c.query(
    `SELECT (SELECT avg_cost_cents FROM perfume.item_costs WHERE item_id = $1) AS my_avg_cost_cents,
            (SELECT round(avg(r.price_cents))::int FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
              WHERE r.item_id = $1 AND v.kind = 'inventory' AND l.is_current AND l.voided_at IS NULL AND r.price_cents >= 100) AS my_last_cost_cents`, [id])).rows[0];
  const events = (await c.query(
    `SELECT e.id, e.kind, e.detail, e.created_at, u.email AS by_email FROM perfume.item_events e LEFT JOIN identity.users u ON u.id = e.created_by
      WHERE e.item_id = $1 ORDER BY e.created_at, e.id`, [id])).rows;
  return { ...p, hk_codes: hk, costs, events };
}

/* ------------------------------------------------------------------ edits */

/** Owner 2026-11-29 16:23 CT: concentration is a catalog (Catalogs → Concentration), not a fixed list. Written upper case; checked against
 *  the catalog on save (concentrationOk). The matcher still recognises its six (normalize.ts); a value it does not know is written as picked. */
const concField = z.string().trim().max(40).transform((v) => v.toUpperCase()).optional();
const MATCHER_CONCS = new Set(["", "EDT", "EDP", "PARFUM", "EXTRAIT", "EDC", "MIST"]);
async function assertConcentration(c: pg.PoolClient, raw: string | undefined) {
  const conc = raw?.trim().toUpperCase();
  if (!conc) return;
  const ok = (await c.query(`SELECT 1 FROM perfume.catalog_values WHERE kind = 'concentration' AND upper(btrim(value)) = $1 AND archived_at IS NULL LIMIT 1`, [conc])).rowCount;
  if (!ok) throw new ItemInvalid(`"${conc}" is not in Catalogs → Concentration — add it there first.`);
}
const concOut = (raw: string | undefined, derived: string) => { const picked = raw?.trim().toUpperCase(); return picked && !MATCHER_CONCS.has(picked) ? picked : derived; };
/** A size on an item is a size in Catalogs → Sizes (ml): a new one joins the list (a size is a fact of the bottle, never a duplicate). */
async function noteSize(c: pg.PoolClient, ml: number | null | undefined) {
  if (ml == null || !(ml > 0)) return;
  const v = String(Number(ml));
  await c.query(`INSERT INTO perfume.catalog_values (kind, value, sort) SELECT 'size', $1, 9999
                  WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values WHERE kind = 'size' AND value = $1 AND archived_at IS NULL)`, [v]);
}

export const itemEditSchema = z.object({
  brand: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1).max(200).optional(),
  size_ml: z.number().min(0).max(10000).nullable().optional(),
  conc: concField,
  gender: z.enum(["M", "W", "U", ""]).optional(),
  flags: z.array(z.enum(["TESTER", "SET", "MINI", "REFILL", "DAMAGED", "UNBOXED"])).max(6).optional(),
  // L.108 (12-10, measured: 9 GWP make-up pouches carried BODY and 16 empty pouches / bags carried SET with no way to take
  // BODY off — the merge below kept every BODY / VARIOUS / OIL an item ever had). Given, these replace the item's
  // BODY / VARIOUS / OIL; left out, the item keeps its own and gains what its name reads (unchanged).
  kinds: z.array(z.enum(["BODY", "VARIOUS", "OIL"])).max(3).optional(),
  tio_code: z.string().trim().max(40).nullable().optional(),
  // Owner 2026-11-27 07:22 CT — descriptive attributes, each its own field (migration 202617000100); never part of identity_key.
  model: z.string().trim().max(120).nullable().optional(),
  product_type: z.string().trim().max(60).nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  // Owner 2026-11-27 08:10 CT — the item's family (one fragrance line over its sizes / testers / sets); null takes it out.
  family_id: z.string().uuid().nullable().optional(),
  // Owner 2026-11-27 12:03 CT — a tester's regular (non-tester) version, whose price the tester sells at a % of; null takes it off.
  regular_item_id: z.string().uuid().nullable().optional(),
  // Trade data (migration 202617060100): case pack, minimum order, unit weight, country of origin, HS tariff code.
  case_pack: z.number().int().min(1).max(100000).nullable().optional(),
  min_order_qty: z.number().int().min(1).max(1000000).nullable().optional(),
  weight_g: z.number().positive().max(1000000).nullable().optional(),
  origin_country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Country of origin is 2 letters (FR, US, AE …)").nullable().optional(),
  hs_code: z.string().trim().transform((v) => v.replace(/[.\s]/g, "")).pipe(z.string().regex(/^[0-9]{6,10}$/, "HS code is 6 to 10 digits")).nullable().optional(),
  // CONTROL item fields (migration 202617100100, LEAD L.20): POS code, ticket description, sold by piece / pack, preferred vendor,
  // stock item, active, special and minimum price, change-price lock.
  pos_code: z.string().trim().regex(/^[A-Za-z0-9.*-]{1,30}$/, "POS code is letters, digits, . * or - (up to 30)").nullable().optional(),
  ticket_description: z.string().trim().max(60, "Ticket description is up to 60 characters").nullable().optional(),
  sold_by: z.enum(["piece", "pack"]).optional(),
  // L.70.2 (migration 202617600700): the packaging unit label (e.g. "case") — service-validated against catalog_values kind=packaging_unit.
  pack_unit: z.string().trim().max(60).nullable().optional(),
  units_per_pack: z.number().int().min(2, "A pack has 2 or more units").max(100000).nullable().optional(),
  preferred_vendor_id: z.string().uuid().nullable().optional(),
  is_stock_item: z.boolean().optional(),
  is_active: z.boolean().optional(),
  special_price_cents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  min_price_cents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  price_locked: z.boolean().optional(),
  // Margin groups (migration 202617150100): the owner's own Exclusive / New launch marks.
  is_exclusive: z.boolean().optional(),
  is_new_launch: z.boolean().optional(),
});
const ATTRS = ["model", "product_type", "category", "description"] as const;
const TRADE = ["case_pack", "min_order_qty", "weight_g", "origin_country", "hs_code"] as const;

/** CONTROL item fields (migration 202617100100 + 202617600700 adds pack_unit). */
type ControlRow = { pos_code: string | null; ticket_description: string | null; sold_by: "piece" | "pack"; pack_unit: string | null; units_per_pack: number | null;
  preferred_vendor_id: string | null; is_stock_item: boolean; is_active: boolean; special_price_cents: number | null; min_price_cents: number | null; price_locked: boolean;
  is_exclusive: boolean; is_new_launch: boolean };
const CONTROL = ["pos_code", "ticket_description", "sold_by", "pack_unit", "units_per_pack", "preferred_vendor_id", "is_stock_item", "is_active",
  "special_price_cents", "min_price_cents", "price_locked", "is_exclusive", "is_new_launch"] as const;
type ControlIn = Partial<{ [K in (typeof CONTROL)[number]]: unknown }>;
/** What the CONTROL fields become after this edit, checked: one live item per POS code, a live vendor, a pack has its units. */
async function controlTarget(c: pg.PoolClient, id: string | null, cur: ControlRow, x: ControlIn) {
  const want: ControlRow = { ...cur };
  for (const k of CONTROL) if (x[k] !== undefined) (want as Record<string, unknown>)[k] = typeof x[k] === "string" ? (x[k] as string).trim() || null : x[k];
  if (x.sold_by === "piece" && x.units_per_pack === undefined) want.units_per_pack = null; // piece clears the units unless they were typed (then refused below)
  if (want.sold_by === "pack" && !want.units_per_pack) throw new ItemInvalid("Sold by pack: type the units per pack (2 or more).");
  if (want.sold_by === "piece" && want.units_per_pack != null) throw new ItemInvalid("Units per pack is only for an item sold by pack.");
  if (x.pack_unit !== undefined && want.pack_unit) {
    const ok = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM perfume.catalog_values WHERE kind = 'packaging_unit' AND value = $1 AND archived_at IS NULL`, [want.pack_unit])).rows[0]!.n;
    if (!ok) throw new ItemInvalid(`"${want.pack_unit}" is not in Catalogs → Packaging units — add it there first.`);
  }
  if (want.pos_code && want.pos_code !== cur.pos_code) {
    const used = (await c.query<{ display_name: string }>(
      `SELECT display_name FROM perfume.items WHERE upper(pos_code) = upper($1) AND merged_into_id IS NULL AND id IS DISTINCT FROM $2::uuid LIMIT 1`, [want.pos_code, id])).rows[0];
    if (used) throw new ItemInvalid(`POS code ${want.pos_code} is already on "${used.display_name}".`);
  }
  if (want.preferred_vendor_id && want.preferred_vendor_id !== cur.preferred_vendor_id) {
    const v = (await c.query(`SELECT 1 FROM perfume.vendors WHERE id = $1 AND archived_at IS NULL`, [want.preferred_vendor_id])).rowCount;
    if (!v) throw new ItemInvalid("The preferred vendor must be a vendor in the file.");
  }
  if (want.special_price_cents != null && want.min_price_cents != null && want.special_price_cents < want.min_price_cents) {
    throw new ItemInvalid("The special price is below the minimum price.");
  }
  return want;
}
const CONTROL_DEFAULT: ControlRow = { pos_code: null, ticket_description: null, sold_by: "piece", pack_unit: null, units_per_pack: null, preferred_vendor_id: null,
  is_stock_item: true, is_active: true, special_price_cents: null, min_price_cents: null, price_locked: false, is_exclusive: false, is_new_launch: false };
/** The item's name, brand, size, type, gender and flags go through the same reading every list line goes through, so the item
 *  keeps matching vendors' lines; when another item already IS that reading, the edit is refused and names it. */
/** A tester's regular version (migration 202617070100). Only a TESTER takes one; the regular must be a live, non-tester item. One 'attributes' event. */
export async function setRegularItem(c: pg.PoolClient, uid: string, id: string, regularId: string | null) {
  const it = (await c.query<{ flags: string[] | null; regular_item_id: string | null }>(`SELECT flags, regular_item_id FROM perfume.items WHERE id = $1`, [id])).rows[0];
  if (!it) throw new ItemInvalid("That item is not on the desk.");
  if ((it.regular_item_id ?? null) === regularId) return false;
  if (regularId) {
    if (!(it.flags ?? []).includes("TESTER")) throw new ItemInvalid("Only a tester has a regular version — mark the item TESTER first.");
    if (regularId === id) throw new ItemInvalid("An item can't be its own regular version.");
    const r = (await c.query<{ flags: string[] | null; merged_into_id: string | null }>(`SELECT flags, merged_into_id FROM perfume.items WHERE id = $1`, [regularId])).rows[0];
    if (!r || r.merged_into_id) throw new ItemInvalid("The regular version must be a live item.");
    if ((r.flags ?? []).includes("TESTER")) throw new ItemInvalid("The regular version can't itself be a tester.");
  }
  await c.query(`UPDATE perfume.items SET regular_item_id = $2, updated_at = now() WHERE id = $1`, [id, regularId]);
  await event(c, id, uid, "attributes", { from: { regular_item_id: it.regular_item_id }, to: { regular_item_id: regularId } });
  return true;
}

export async function updateItemFile(c: pg.PoolClient, uid: string, id: string, x: z.infer<typeof itemEditSchema>) {
  const b = await liveItem(c, id);
  const before = { brand: b.brand, name: b.name, size_ml: b.size_ml == null ? null : Number(b.size_ml), conc: b.conc ?? "", gender: b.gender ?? "", flags: b.flags ?? [] };
  const want = { brand: x.brand ?? before.brand, name: x.name ?? before.name, size_ml: x.size_ml !== undefined ? x.size_ml : before.size_ml,
    conc: x.conc ?? before.conc, gender: x.gender ?? before.gender, flags: x.flags ?? before.flags };
  // L.98: sending the flags re-reads the item even when they are unchanged — BODY / VARIOUS follow the name, so an item
  // filed before a reading rule existed (a GWP bracelet filed as SET) is put right by saving its flags.
  // L.157: a save whose name is unchanged still re-reads the item when what is SHOWN differs from that name (items renamed before
  // L.154 kept the reader's display: '9 AM POUR FEMME' stored, '9 AM' shown — measured 12-12, re-saving was a no-op).
  const typedN = (() => { const t = String(x.name ?? "").toUpperCase().replace(/\s+/g, " ").trim(); const bw = String(want.brand ?? "").toUpperCase();
    return bw && t.startsWith(bw + " ") && t.length > bw.length + 1 ? t.slice(bw.length + 1) : t; })();
  const displayStale = x.name !== undefined && typedN !== "" && !String(b.display_name ?? "").toUpperCase().includes(` ${typedN} `.trim() === typedN ? `· ${typedN} ·` : typedN);
  const identityChanged = JSON.stringify(want) !== JSON.stringify(before) || x.flags !== undefined || x.kinds !== undefined || displayStale;
  if (x.conc !== undefined) await assertConcentration(c, x.conc);
  if (identityChanged) {
    // L.96b (12-10, measured live): the flags used to be appended to the text that is read ("… 50ML EDP SET"), so a
    // flag edit wrote the word SET into the item's key ("RAGHBA DEO SET"), and a size printed in the name ("BODY MIST
    // 250ML") beat the size field. The name is read on its own; the size, type and flags fields are then applied as given.
    const id0 = identify({ description: [want.name, want.conc].filter(Boolean).join(" "),
      brand: want.brand, gender: want.gender === "M" ? "Men" : want.gender === "W" ? "Women" : want.gender === "U" ? "Unisex" : null });
    const EDITABLE = new Set(["TESTER", "SET", "MINI", "REFILL", "DAMAGED", "UNBOXED"]);
    const KINDS = new Set(["BODY", "VARIOUS", "OIL"]);
    const sizeMl = want.size_ml != null ? Number(want.size_ml) : id0.sizeMl;
    const fl = new Set<string>([
      ...(x.flags ?? before.flags.filter((f) => EDITABLE.has(f))),
      // BODY / VARIOUS are not edited here: an item keeps the ones it has (a body mist's name need not say BODY) and
      // gains the ones its name reads (L.98b — the L.98 plan measured 1,028 body items whose names do not say BODY).
      ...(x.kinds ? [...before.flags.filter((f) => !EDITABLE.has(f) && !KINDS.has(f)), ...x.kinds]
        : [...before.flags, ...id0.flags].filter((f) => !EDITABLE.has(f))),
    ]);
    if (!x.flags && id0.flags.includes("MINI")) fl.add("MINI");
    if (sizeMl != null && sizeMl <= 15 && !fl.has("SET")) fl.add("MINI");
    const flags2 = [...fl].sort();
    const key2 = [id0.brand || "?", id0.nameWords.join(" "), sizeMl ?? "?", id0.conc || "?", id0.gender || "?", flags2.join("+")].join("|");
    const id2 = { ...id0, sizeMl, flags: flags2, key: id0.contents ? `${key2}|${id0.contents}` : key2 };
    if (!id2.nameWords.length && !id2.brand) throw new ItemInvalid("The item needs a name.");
    const noop = id2.key === b.identity_key && JSON.stringify(want) === JSON.stringify(before) && !displayStale;
    if (!noop) {
    const other = (await c.query<{ id: string; display_name: string }>(
      `SELECT id, display_name FROM perfume.items WHERE identity_key = $1 AND merged_into_id IS NULL AND id <> $2 LIMIT 1`, [id2.key, id])).rows[0];
    if (other) throw new ItemInvalid(`That is already the item "${other.display_name}". Move this item's UPCs / codes to it instead.`);
    await c.query(
      `UPDATE perfume.items SET brand = $2, name = $3, size_ml = $4, conc = $5, gender = $6, flags = $7, identity_key = $8, loose_key = $9, display_name = $10, updated_at = now()
        WHERE id = $1`,
      // F22: store the owner's typed name, not id2.nameText (which strips CAP/FOR/MAN and rewrites)
      [id, id2.brand || want.brand, want.name, id2.sizeMl, concOut(want.conc, id2.conc), id2.gender, id2.flags, id2.key, looseKey(id2), ownerDisplayName(id2, want.name)]);
    await noteSize(c, id2.sizeMl);
    await event(c, id, uid, "edited", { from: { ...before, display_name: b.display_name }, to: { ...want, display_name: ownerDisplayName(id2, want.name) } });
    }
  }
  // Descriptive attributes: written as typed (blank = cleared), one event with every field that changed.
  const attrFrom: Record<string, string | null> = {}, attrTo: Record<string, string | null> = {};
  for (const k of ATTRS) {
    if (x[k] === undefined) continue;
    const v = x[k]?.trim() || null;
    const was = b[k];
    if ((was ?? null) !== v) { attrFrom[k] = was ?? null; attrTo[k] = v; }
  }
  if (Object.keys(attrTo).length) {
    const keys = Object.keys(attrTo);
    await c.query(`UPDATE perfume.items SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => attrTo[k])]);
    await event(c, id, uid, "attributes", { from: attrFrom, to: attrTo });
  }
  // Trade data: written as given (null clears), one 'attributes' event with what changed.
  const tFrom: Record<string, unknown> = {}, tTo: Record<string, unknown> = {};
  for (const k of TRADE) {
    if (x[k] === undefined) continue;
    const v = x[k] === "" ? null : x[k];
    const was = b[k] == null ? null : (k === "weight_g" ? Number(b[k]) : b[k]);
    if (was !== (v ?? null)) { tFrom[k] = was; tTo[k] = v ?? null; }
  }
  if (Object.keys(tTo).length) {
    const keys = Object.keys(tTo);
    await c.query(`UPDATE perfume.items SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => tTo[k])]);
    await event(c, id, uid, "attributes", { from: tFrom, to: tTo });
  }
  // CONTROL fields: checked together (pack ↔ units, POS code unique, vendor live), one 'attributes' event with what changed.
  if (CONTROL.some((k) => x[k] !== undefined)) {
    const cur: ControlRow = Object.fromEntries(CONTROL.map((k) => [k, b[k]])) as ControlRow;
    const want = await controlTarget(c, id, cur, x);
    const cFrom: Record<string, unknown> = {}, cTo: Record<string, unknown> = {};
    for (const k of CONTROL) if ((cur[k] ?? null) !== (want[k] ?? null)) { cFrom[k] = cur[k] ?? null; cTo[k] = want[k] ?? null; }
    if (Object.keys(cTo).length) {
      const keys = Object.keys(cTo);
      await c.query(`UPDATE perfume.items SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => cTo[k])]);
      await event(c, id, uid, "attributes", { from: cFrom, to: cTo });
      invalidateGridCache();
    }
  }
  if (x.family_id !== undefined) await setItemFamily(c, uid, id, x.family_id, b.display_name);
  if (x.regular_item_id !== undefined) await setRegularItem(c, uid, id, x.regular_item_id);
  if (x.tio_code !== undefined) {
    const code = x.tio_code?.trim() || null;
    if (code !== b.internal_code) {
      if (code) {
        const used = (await c.query<{ id: string; display_name: string }>(
          `SELECT id, display_name FROM perfume.items WHERE internal_code = $1 AND merged_into_id IS NULL AND id <> $2`, [code, id])).rows[0];
        if (used) throw new ItemInvalid(`TIO code ${code} is already on "${used.display_name}".`);
      }
      await c.query(`UPDATE perfume.items SET internal_code = $2, updated_at = now() WHERE id = $1`, [id, code]);
      await event(c, id, uid, "tio_code", { from: b.internal_code, to: code });
    }
  }
  return { ok: true };
}

/**
 * Item creator (owner 2026-11-27 07:37 CT "in the item creator it should have those rows and should be able to select from list for
 * each one"). Same identity rules as the desk: the name is read the same way, and an item that is already in the file is refused with
 * its name (open it instead). TIO code and UPC are optional and checked like the editor does. History: one 'created' row.
 */
export const itemCreateSchema = z.object({
  brand: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  size_ml: z.number().min(0).max(10000).nullable().optional(),
  conc: concField,
  gender: z.enum(["M", "W", "U", ""]).optional(),
  flags: z.array(z.enum(["TESTER", "SET", "MINI", "REFILL", "DAMAGED", "UNBOXED"])).max(6).optional(),
  model: z.string().trim().max(120).nullable().optional(),
  product_type: z.string().trim().max(60).nullable().optional(),
  category: z.string().trim().max(60).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  tio_code: z.string().trim().max(40).nullable().optional(),
  upc: z.string().trim().max(40).nullable().optional(),
  // Owner 2026-11-27 13:58 CT "we should have our internal codes, and we should have hk globals skus as well. all linked" — the HK code
  // (his HK inventory report / offer list item number) filed on the new item through addHkCode, which also links his own lists' lines.
  hk_code: z.string().trim().max(40).nullable().optional(),
  family_id: z.string().uuid().nullable().optional(),
  // Trade data (migration 202617060100): case pack, minimum order, unit weight, country of origin, HS tariff code.
  case_pack: z.number().int().min(1).max(100000).nullable().optional(),
  min_order_qty: z.number().int().min(1).max(1000000).nullable().optional(),
  weight_g: z.number().positive().max(1000000).nullable().optional(),
  origin_country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Country of origin is 2 letters (FR, US, AE …)").nullable().optional(),
  hs_code: z.string().trim().transform((v) => v.replace(/[.\s]/g, "")).pipe(z.string().regex(/^[0-9]{6,10}$/, "HS code is 6 to 10 digits")).nullable().optional(),
  // CONTROL item fields (migration 202617100100, LEAD L.20): POS code, ticket description, sold by piece / pack, preferred vendor,
  // stock item, active, special and minimum price, change-price lock.
  pos_code: z.string().trim().regex(/^[A-Za-z0-9.*-]{1,30}$/, "POS code is letters, digits, . * or - (up to 30)").nullable().optional(),
  ticket_description: z.string().trim().max(60, "Ticket description is up to 60 characters").nullable().optional(),
  sold_by: z.enum(["piece", "pack"]).optional(),
  pack_unit: z.string().trim().max(60).nullable().optional(),
  units_per_pack: z.number().int().min(2, "A pack has 2 or more units").max(100000).nullable().optional(),
  preferred_vendor_id: z.string().uuid().nullable().optional(),
  is_stock_item: z.boolean().optional(),
  is_active: z.boolean().optional(),
  special_price_cents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  min_price_cents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  price_locked: z.boolean().optional(),
  // Margin groups (migration 202617150100): the owner's own Exclusive / New launch marks.
  is_exclusive: z.boolean().optional(),
  is_new_launch: z.boolean().optional(),
});
/** L.154 (owner 12-12 14:04 CT "the newest one should say new … not mislabeled"): a name the owner TYPES is shown as typed. The
 *  reader drops NEW as vendor noise ("(NEW PACK)") and reads GIRL / FEMME as gender, so "KIDS GIRL NEW" showed "GIRL KIDS" and
 *  "9 AM POUR FEMME" showed "9 AM" (measured live 12-12). The identity key still comes from the reader. */
export function ownerDisplayName(id2: Parameters<typeof displayNameOf>[0], typed: string | null | undefined): string {
  const t = (typed ?? "").toUpperCase().replace(/\s+/g, " ").trim();
  if (!t) return displayNameOf(id2);
  const bw = (id2.brand ?? "").toUpperCase();
  const name = bw && t.startsWith(bw + " ") && t.length > bw.length + 1 ? t.slice(bw.length + 1) : t;
  return displayNameOf({ ...id2, nameText: name });
}

export async function createItem(c: pg.PoolClient, uid: string, x: z.infer<typeof itemCreateSchema>) {
  const flags = x.flags ?? [];
  await assertConcentration(c, x.conc);
  // RC12: load brand_aliases so identify() canonicalises the brand before dedup; prevents creating a twin of an item
  // filed under the canonical brand (e.g. typing "TUBBEES" when GRANDEUR already has that item).
  const brandAliases = Object.fromEntries(
    (await c.query<{ alias: string; brand: string }>(`SELECT alias, brand FROM perfume.brand_aliases`)).rows.map(r => [r.alias, r.brand])
  );
  const id2 = identify({ description: [x.name, x.size_ml != null ? `${x.size_ml}ML` : "", x.conc ?? "", flags.join(" ")].filter(Boolean).join(" "),
    brand: x.brand, gender: x.gender === "M" ? "Men" : x.gender === "W" ? "Women" : x.gender === "U" ? "Unisex" : null, brandAliases });
  if (!id2.nameWords.length && !id2.brand) throw new ItemInvalid("The item needs a name.");
  const same = (await c.query<{ id: string; display_name: string }>(
    `SELECT id, display_name FROM perfume.items WHERE identity_key = $1 AND merged_into_id IS NULL LIMIT 1`, [id2.key])).rows[0];
  if (same) throw new ItemInvalid(`That item is already in the file: "${same.display_name}". Open it instead.`);
  const code = x.tio_code?.trim() || null;
  if (code) {
    const used = (await c.query<{ display_name: string }>(`SELECT display_name FROM perfume.items WHERE internal_code = $1 AND merged_into_id IS NULL`, [code])).rows[0];
    if (used) throw new ItemInvalid(`TIO code ${code} is already on "${used.display_name}".`);
  }
  const upc = x.upc?.trim() ? normalizeUpc(x.upc) : null;
  if (x.upc?.trim() && !upc) throw new ItemInvalid("That is not a UPC (8 to 14 digits).");
  if (upc) {
    const had = (await c.query<{ display_name: string }>(
      `SELECT i.display_name FROM perfume.item_upcs u JOIN perfume.items i ON i.id = u.item_id WHERE u.upc = $1`, [upc])).rows[0];
    if (had) throw new ItemInvalid(`UPC ${upc} is already on "${had.display_name}" — open that item instead.`);
  }
  const hk = x.hk_code?.trim() || null;
  if (hk) {
    if (!/^[A-Za-z0-9-]{1,40}$/.test(hk)) throw new ItemInvalid("Type the HK code (letters / digits).");
    const had = (await c.query<{ display_name: string }>(
      `SELECT i.display_name FROM perfume.item_aliases a JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind IN ${MINE_KINDS} JOIN perfume.items i ON i.id = a.item_id
        WHERE a.sku = $1 AND i.merged_into_id IS NULL LIMIT 1`, [hk])).rows[0];
    if (had) throw new ItemInvalid(`HK code ${hk} is already on "${had.display_name}" — open that item instead.`);
  }
  const control = await controlTarget(c, null, CONTROL_DEFAULT, x);
  const attr = (v: string | null | undefined) => v?.trim() || null;
  const ins = await c.query<{ id: string }>(
    `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, flags, identity_key, loose_key, display_name, internal_code, model, product_type, category, description, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
    // F22: store owner's typed name; use id2 only for brand/size/conc/gender/flags/key
    [id2.brand || x.brand || '', x.name, id2.sizeMl, concOut(x.conc, id2.conc), id2.gender, id2.flags, id2.key, looseKey(id2), ownerDisplayName(id2, x.name), code,
     attr(x.model), attr(x.product_type), attr(x.category), attr(x.description), uid]);
  const id = ins.rows[0]!.id;
  await noteSize(c, id2.sizeMl);
  if (upc) await c.query(`INSERT INTO perfume.item_upcs (upc, item_id) VALUES ($1, $2)`, [upc, id]);
  await event(c, id, uid, "created", { ...x, flags, upc });
  if (x.family_id) await setItemFamily(c, uid, id, x.family_id, ownerDisplayName(id2, x.name));
  if (hk) await addHkCode(c, uid, id, hk);
  const trade = TRADE.filter((k) => x[k] != null);
  if (trade.length) await c.query(`UPDATE perfume.items SET ${trade.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [id, ...trade.map((k) => x[k])]);
  const ctl = CONTROL.filter((k) => control[k] !== CONTROL_DEFAULT[k]);
  if (ctl.length) await c.query(`UPDATE perfume.items SET ${ctl.map((k, i) => `${k} = $${i + 2}`).join(", ")} WHERE id = $1`, [id, ...ctl.map((k) => control[k])]);
  invalidateGridCache();
  return { id, display_name: ownerDisplayName(id2, x.name) };
}

/** The choices the creator offers: brands, models and sizes already in the file (most used first). */
export async function itemOptions(c: pg.PoolClient) {
  const col = async (sql: string) => (await c.query<{ v: string }>(sql)).rows.map((r) => r.v);
  return {
    brands: await col(`SELECT brand AS v FROM perfume.items WHERE merged_into_id IS NULL AND btrim(brand) <> '' GROUP BY brand ORDER BY count(*) DESC, brand LIMIT 3000`),
    models: await col(`SELECT model AS v FROM perfume.items WHERE merged_into_id IS NULL AND model IS NOT NULL GROUP BY model ORDER BY count(*) DESC, model LIMIT 3000`),
    sizes: await col(`SELECT (size_ml::float8)::text AS v FROM perfume.items WHERE merged_into_id IS NULL AND size_ml IS NOT NULL GROUP BY size_ml ORDER BY count(*) DESC LIMIT 40`),
  };
}

/**
 * Bulk edit (owner 2026-11-27 07:22 CT "multiple selector … to edit in mass and bulk"): the same edit applied to every selected item
 * through updateItemFile, so each item gets its own history event and the same identity checks. All or nothing: if one item cannot
 * take the change (e.g. it would become a copy of another item), nothing is saved and the answer names that item. Flags are added
 * or removed, never replaced wholesale.
 */
export const itemBulkSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  set: itemEditSchema.omit({ name: true, tio_code: true, flags: true, pos_code: true, ticket_description: true }),
  flags_add: z.array(z.enum(["TESTER", "SET", "MINI", "REFILL", "DAMAGED", "UNBOXED"])).max(6).optional(),
  flags_remove: z.array(z.enum(["TESTER", "SET", "MINI", "REFILL", "DAMAGED", "UNBOXED"])).max(6).optional(),
});
export async function bulkEditItems(c: pg.PoolClient, uid: string, x: z.infer<typeof itemBulkSchema>) {
  const ids = [...new Set(x.ids)];
  const hasSet = Object.values(x.set).some((v) => v !== undefined);
  if (!hasSet && !x.flags_add?.length && !x.flags_remove?.length) throw new ItemInvalid("Choose at least one field to change.");
  await c.query("SAVEPOINT bulk_items");
  try {
    for (const id of ids) {
      const it = await liveItem(c, id);
      let flags: string[] | undefined;
      if (x.flags_add?.length || x.flags_remove?.length) {
        const cur = new Set<string>(it.flags ?? []);
        for (const f of x.flags_add ?? []) cur.add(f);
        for (const f of x.flags_remove ?? []) cur.delete(f);
        flags = [...cur];
      }
      try {
        await updateItemFile(c, uid, id, { ...x.set, ...(flags ? { flags: flags as z.infer<typeof itemEditSchema>["flags"] } : {}) });
      } catch (e) {
        if (e instanceof ItemInvalid) throw new ItemInvalid(`"${it.display_name}": ${e.message} Nothing was saved.`);
        throw e;
      }
    }
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT bulk_items");
    throw e;
  }
  await c.query("RELEASE SAVEPOINT bulk_items");
  return { updated: ids.length };
}

/** L.168 (owner 12-13 "if fixes are needed create them"): take a wrong UPC off an item — a UPC typed onto the wrong product. The
 *  UPC row goes; the item's file keeps an 'edited' history row (field upc, from → null) (who, when, which UPC). Lines on lists keep their own UPC text. */
export async function removeUpc(c: pg.PoolClient, uid: string, id: string, raw: string) {
  await liveItem(c, id);
  // L.169c (measured 12-13): a UPC copied with a typo from a vendor file (wrong check digit — "3641273947763" for My Way Nectar's
  // 3614273947763) is stored as typed; normalizeUpc refuses it, so it could never be taken off. Taking a code off accepts the
  // digits exactly as stored.
  const typed = String(raw ?? "").trim();
  const upc = normalizeUpc(typed) || (/^\d{8,14}$/.test(typed) ? typed : "");
  if (!upc) throw new ItemInvalid("That is not a UPC (8 to 14 digits).");
  const gone = await c.query(`DELETE FROM perfume.item_upcs WHERE item_id = $1 AND upc = $2`, [id, upc]);
  if (!gone.rowCount) throw new ItemInvalid("That UPC is not on this item.");
  // item_events_kind_check allows no new kind without a migration; a UPC taken off is an edit of the item's UPC field.
  await event(c, id, uid, "edited", { field: "upc", from: upc, to: null, why: "UPC removed: it is not this product" });
  invalidateGridCache();
  return { upc, removed: true };
}

/** A UPC onto this item: new, or moved from the item that had it (both items' files say so). */
export async function addUpc(c: pg.PoolClient, uid: string, id: string, raw: string) {
  await liveItem(c, id);
  const upc = normalizeUpc(raw);
  if (!upc) throw new ItemInvalid("That is not a UPC (8 to 14 digits).");
  const had = (await c.query<{ item_id: string }>(`SELECT item_id FROM perfume.item_upcs WHERE upc = $1 FOR UPDATE`, [upc])).rows[0];
  // Already this item's UPC: no move, but the lines still go on below. Owner 2026-11-27 13:09 CT ("if most have same UPC and
  // description, then that is it"): confirming the UPC on the item most vendors name is what brings a vendor's wrongly named
  // line (a tester / case pack priced on the retail UPC) onto it. Returning early here left those lines on the other item.
  if (had?.item_id === id) {
    // nothing to move in perfume.item_upcs
  } else if (had) {
    await c.query(`UPDATE perfume.item_upcs SET item_id = $2 WHERE upc = $1`, [upc, id]);
    await event(c, had.item_id, uid, "upc_moved_out", { upc, to_item_id: id, to: await nameOf(c, id) });
    await event(c, id, uid, "upc_moved_in", { upc, from_item_id: had.item_id, from: await nameOf(c, had.item_id) });
  } else {
    await c.query(`INSERT INTO perfume.item_upcs (upc, item_id) VALUES ($1, $2)`, [upc, id]);
    await event(c, id, uid, "upc_added", { upc });
  }
  // Lines carrying this UPC on current lists follow it (the owner's word is the authority on what a barcode is).
  const lines = await c.query(
    `UPDATE perfume.price_list_rows r SET item_id = $2, match_method = 'confirmed', match_status = 'matched', suggestions = '[]'::jsonb
       FROM perfume.price_lists l WHERE l.id = r.list_id AND l.is_current AND l.voided_at IS NULL AND ltrim(r.upc, '0') = $1 AND r.item_id IS DISTINCT FROM $2`, [upc, id]);
  if (had?.item_id === id && (lines.rowCount ?? 0) > 0) await event(c, id, uid, "line_linked", { by_upc: upc, lines: lines.rowCount });
  return { upc, moved_from: had && had.item_id !== id ? had.item_id : null, lines_relinked: lines.rowCount ?? 0 };
}

/** An HK code onto this item (his inventory list's item number): new, or moved from the item that had it. */
export async function addHkCode(c: pg.PoolClient, uid: string, id: string, raw: string) {
  await liveItem(c, id);
  const sku = raw.trim();
  if (!/^[A-Za-z0-9-]{1,40}$/.test(sku)) throw new ItemInvalid("Type the HK code (letters / digits).");
  const inv = (await c.query<{ id: string }>(`SELECT id FROM perfume.vendors WHERE kind = 'inventory' AND archived_at IS NULL ORDER BY created_at LIMIT 1`)).rows[0];
  if (!inv) throw new ItemInvalid("Upload your inventory list first — HK codes are filed under it.");
  const had = (await c.query<{ item_id: string }>(
    `SELECT a.item_id FROM perfume.item_aliases a JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind IN ${MINE_KINDS} WHERE a.sku = $1 AND a.item_id <> $2 LIMIT 1`, [sku, id])).rows[0];
  const moved = await c.query(
    `UPDATE perfume.item_aliases a SET item_id = $2, method = 'confirmed', confirmed_by = $3, confirmed_at = now() FROM perfume.vendors v
      WHERE v.id = a.vendor_id AND v.kind IN ${MINE_KINDS} AND a.sku = $1`, [sku, id, uid]);
  if (!moved.rowCount) {
    await c.query(`INSERT INTO perfume.item_aliases (item_id, vendor_id, sku, method, confirmed_by, confirmed_at) VALUES ($1, $2, $3, 'confirmed', $4, now())`, [id, inv.id, sku, uid]);
  }
  if (had) {
    await event(c, had.item_id, uid, "hk_code_moved_out", { hk_code: sku, to_item_id: id, to: await nameOf(c, id) });
    await event(c, id, uid, "hk_code_moved_in", { hk_code: sku, from_item_id: had.item_id, from: await nameOf(c, had.item_id) });
  } else await event(c, id, uid, "hk_code_added", { hk_code: sku });
  const lines = await c.query(
    `UPDATE perfume.price_list_rows r SET item_id = $2, match_method = 'confirmed', match_status = 'matched', suggestions = '[]'::jsonb
       FROM perfume.price_lists l JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE l.id = r.list_id AND v.kind IN ${MINE_KINDS} AND l.is_current AND l.voided_at IS NULL AND r.sku = $1 AND r.item_id IS DISTINCT FROM $2`, [sku, id]);
  // L.150 (owner 12-12 13:33 CT "they are two different item. Yes split"): the HK code IS the HK item number, so its HK stock lines
  // (every non-voided report), sales periods and HK sales lines go with it. Measured 12-12: moving HK 111198 (Malul Ocean Noir PARFUM)
  // off the EDP item left 30 stock lines and 5 sales lines on the EDP — the engine and exports still priced them as the EDP.
  const stock = await c.query(
    `UPDATE perfume.inventory_snapshot_lines x SET item_id = $2 FROM perfume.inventory_snapshots s
      WHERE s.id = x.snapshot_id AND s.voided_at IS NULL AND x.item_number = $1 AND x.item_id IS DISTINCT FROM $2`, [sku, id]);
  const periods = await c.query(
    `UPDATE perfume.item_sales_periods SET item_id = $2 WHERE item_number = $1 AND item_id IS DISTINCT FROM $2`, [sku, id]);
  const sales = await c.query(
    `UPDATE perfume.hk_sales_lines SET item_id = $2 WHERE item_number = $1 AND item_id IS DISTINCT FROM $2`, [sku, id]);
  if ((stock.rowCount ?? 0) + (periods.rowCount ?? 0) + (sales.rowCount ?? 0) > 0)
    await event(c, id, uid, "line_linked", { hk_stock_moved_in: true, hk_code: sku, stock_lines: stock.rowCount, sales_periods: periods.rowCount, sales_lines: sales.rowCount });
  return { hk_code: sku, moved_from: had?.item_id ?? null, lines_relinked: lines.rowCount ?? 0,
    stock_lines: stock.rowCount ?? 0, sales_periods: periods.rowCount ?? 0, sales_lines: sales.rowCount ?? 0 };
}

/* ------------------------------------------------------------------ fill codes from his own lists (he presses it) */

// Owner 2026-11-28 19:19 CT: "THE TIO CODE IS THE UPC? … MY COMPANY CODES ARE FOR EXAMPLE 360 RED MEN, WOULD BE H360R, THAT IS WHAT I
// TYPE IN MY SYSTEM". A TIO code is HIS company code: it starts with a letter and carries a number (H360R). A plain number is an HK
// item number / supplier number / UPC and is NEVER a TIO code (the 19:01 fill wrote 3,326 HK numbers — undone, history kept).
// The HK inventory SKU column is the HK item number and belongs in HK codes — it is not a TIO code source (L.46.2 source removed).
export const TIO_CODE_SHAPE = "^[A-Za-z][A-Za-z0-9-]*[0-9][A-Za-z0-9-]*$";
const OFFER_TIO = `SELECT r.item_id, upper(btrim(r.raw->>'2')) AS code
    FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
   WHERE v.kind = 'offer' AND l.is_current AND l.voided_at IS NULL AND r.item_id IS NOT NULL AND btrim(coalesce(r.raw->>'2', '')) ~ '${TIO_CODE_SHAPE}'`;
const ALL_CODES = OFFER_TIO;
/** What "Fill codes from my lists" would do: each TIO code from the offer list (column 2) or inventory SKU that names exactly
 *  one item, on an item that has none, and is on no other item. Conflicts (one item with two different codes across sources,
 *  or one code on two items) are returned separately so the owner can resolve them. */
export async function fillCodesPreview(c: pg.PoolClient) {
  const r = (await c.query<{ code: string; item_id: string; display_name: string }>(
    `WITH o AS (${ALL_CODES}), one AS (SELECT code, min(item_id::text)::uuid AS item_id FROM o GROUP BY code HAVING count(DISTINCT item_id) = 1),
          per_item AS (SELECT item_id FROM one GROUP BY item_id HAVING count(*) = 1)
     SELECT one.code, one.item_id, i.display_name FROM one JOIN per_item USING (item_id) JOIN perfume.items i ON i.id = one.item_id
      WHERE i.internal_code IS NULL AND i.merged_into_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM perfume.items x WHERE x.internal_code = one.code AND x.merged_into_id IS NULL)
      ORDER BY i.display_name`)).rows;
  const all = (await c.query<{ n: number }>(`SELECT count(DISTINCT code)::int AS n FROM (${ALL_CODES}) o`)).rows[0]!.n;
  // Items with two different codes across sources — owner must pick, we never guess.
  const conflicts = (await c.query<{ item_id: string; display_name: string; code_a: string; code_b: string }>(
    `WITH o AS (${ALL_CODES}), by_item AS (SELECT item_id, min(code) AS code_a, max(code) AS code_b FROM o GROUP BY item_id HAVING count(DISTINCT code) > 1)
     SELECT bi.item_id, i.display_name, bi.code_a, bi.code_b FROM by_item bi JOIN perfume.items i ON i.id = bi.item_id
      WHERE i.internal_code IS NULL AND i.merged_into_id IS NULL ORDER BY i.display_name LIMIT 100`)).rows;
  return { codes_on_list: all, will_fill: r.length, sample: r.slice(0, 50), conflicts };
}
export async function fillCodesApply(c: pg.PoolClient, uid: string) {
  const p = await fillCodesPreview(c);
  const r = await c.query<{ id: string; internal_code: string }>(
    `WITH o AS (${ALL_CODES}), one AS (SELECT code, min(item_id::text)::uuid AS item_id FROM o GROUP BY code HAVING count(DISTINCT item_id) = 1),
          per_item AS (SELECT item_id FROM one GROUP BY item_id HAVING count(*) = 1)
     UPDATE perfume.items i SET internal_code = one.code, updated_at = now() FROM one JOIN per_item USING (item_id)
      WHERE i.id = one.item_id AND i.internal_code IS NULL AND i.merged_into_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM perfume.items x WHERE x.internal_code = one.code AND x.merged_into_id IS NULL)
     RETURNING i.id, i.internal_code`);
  if (r.rowCount) {
    await c.query(
      `INSERT INTO perfume.item_events (item_id, kind, detail, created_by)
       SELECT x.id, 'codes_filled', jsonb_build_object('tio_code', x.code, 'from', 'my offer list'), $2 FROM unnest($1::uuid[], $3::text[]) AS x(id, code)`,
      [r.rows.map((x) => x.id), uid, r.rows.map((x) => x.internal_code)]);
  }
  return { filled: r.rowCount ?? 0, previewed: p.will_fill };
}

/* ------------------------------------------------------------------ the linkage screen */

export const linkageQuery = z.object({
  q: z.string().trim().min(1).max(200),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});
/** Every line on a current list that carries this UPC / code / words, and every line linked to the item(s) they point to: the
 *  vendor, their code, their UPC, their description, their price, what it is linked to and how. */
export async function linkage(c: pg.PoolClient, f: z.infer<typeof linkageQuery>) {
  const q = f.q.trim();
  const upc = normalizeUpc(q) || null;
  const items = (await c.query<{ id: string }>(
    `SELECT DISTINCT i.id FROM perfume.items i WHERE i.merged_into_id IS NULL AND (
        i.internal_code = $1
        OR ($2::text IS NOT NULL AND EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = i.id AND u.upc = $2))
        OR EXISTS (SELECT 1 FROM perfume.item_aliases a WHERE a.item_id = i.id AND a.sku = $1)) LIMIT 50`, [q, upc])).rows.map((r) => r.id);
  const rows = (await c.query(
    `SELECT r.id AS line_id, v.id AS vendor_id, v.name AS vendor, v.kind, r.sku, r.upc, r.brand, r.description, r.size_text, r.price_cents::int AS price_cents,
            r.match_status, r.match_method, l.list_date::text, r.item_id, i.display_name AS item, i.internal_code AS tio_code,
            CASE WHEN ltrim(r.upc, '0') = $2 THEN 'upc' WHEN r.sku = $1 THEN 'code' WHEN r.item_id = ANY($3::uuid[]) THEN 'item' ELSE 'words' END AS found_by
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
       LEFT JOIN perfume.items i ON i.id = r.item_id
      WHERE l.is_current AND l.voided_at IS NULL
        AND (r.item_id = ANY($3::uuid[]) OR ($2::text IS NOT NULL AND ltrim(r.upc, '0') = $2) OR r.sku = $1
             OR (length($1) >= 4 AND $2::text IS NULL AND lower(concat_ws(' ', r.brand, r.description, r.size_text)) LIKE $4))
      ORDER BY i.display_name NULLS LAST, (v.kind = 'sell'), r.price_cents NULLS LAST, v.name LIMIT $5`,
    [q, upc, items, `%${q.toLowerCase()}%`, f.limit])).rows;
  const itemRows = items.length ? (await c.query(
    `SELECT i.id, i.display_name, i.internal_code AS tio_code, coalesce((SELECT array_agg(u.upc ORDER BY u.upc) FROM perfume.item_upcs u WHERE u.item_id = i.id), '{}') AS upcs
       FROM perfume.items i WHERE i.id = ANY($1::uuid[]) ORDER BY i.display_name`, [items])).rows : [];
  return { q, upc, items: itemRows, lines: rows };
}


/* ------------------------------------------------------------------ stock linkage (owner 2026-11-27 06:19 CT) */
/*
 * "I THINK YOU NEED TO CONFIRM ALL THOSE PERFUMES CORRECTLY TO UPCS AND VENDORS". Measured on prod 2026-11-27: of 3,877 items on his
 * own lists only 989 are linked to any vendor line — his HK inventory names ("JPG LE MALE EDT 200ML (M)", "TF NOIR EXTREME") were
 * read as items of their own. Linking one of OUR items to the vendors' item moves every line of his lists (and their remembered HK
 * codes / words, so the next import links by itself), its UPCs, TIO code and my avg cost onto that item, and retires ours as merged.
 * A candidate must be the same bottle: same size, same kind (tester / set / mini / body / refill …), gender and concentration not
 * contradicting, brand the same or unread. Nothing links unless he (or the strict rule below, which he sees first) says so.
 */
const KIND_SQL = (a: string) => `ARRAY(SELECT f FROM unnest(coalesce(${a}.flags, '{}')) f WHERE f IN ('SET','TESTER','MINI','BODY','OIL','VARIOUS','REFILL') ORDER BY f)`;
const STOP = `('EDP','EDT','EDC','PARFUM','EXTRAIT','SPRAY','SP','SPR','FOR','POUR','HOMME','FEMME','MEN','WOMEN','MAN','WOMAN','HER','HIM','THE','DE','DI','LE','LA','L','W','M','U','OZ','ML','EAU','TESTER','NEW')`;
const TOKENS = (a: string) => `(SELECT string_agg(t, ' ' ORDER BY t) FROM (SELECT DISTINCT t FROM regexp_split_to_table(regexp_replace(upper(${a}.name), '[^A-Z0-9]+', ' ', 'g'), ' ') t
    WHERE t <> '' AND t NOT IN ${STOP}) x)`;
/** Our items (on my current inventory / offer list) that no supplier or competitor line is linked to. */
const UNLINKED_MINE = `
  WITH cur AS (SELECT r.item_id, v.kind FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
                 JOIN perfume.vendors v ON v.id = l.vendor_id WHERE r.item_id IS NOT NULL),
       mine AS (SELECT DISTINCT item_id FROM cur WHERE kind IN ${MINE_KINDS}),
       vend AS (SELECT DISTINCT item_id FROM cur WHERE kind NOT IN ${MINE_KINDS})`;
/** The same-bottle rule between our item m and a vendors' item v. */
const SAME_BOTTLE = `v.size_ml IS NOT DISTINCT FROM m.size_ml AND ${KIND_SQL("m")} = ${KIND_SQL("v")}
    AND (coalesce(m.gender, '') = coalesce(v.gender, '') OR coalesce(m.gender, '') = '' OR coalesce(v.gender, '') = '')
    AND (coalesce(m.conc, '') = coalesce(v.conc, '') OR coalesce(m.conc, '') = '' OR coalesce(v.conc, '') = '')
    AND (m.brand = v.brand OR coalesce(m.brand, '') = '' OR coalesce(v.brand, '') = '')`;

/** Item categories that are their own line of goods, not perfume (owner 2026-11-27 07:50 CT). */
export const NOT_PERFUME_CATEGORIES = ["Skincare", "Cosmetics", "Hair care"] as const;
const NOT_PERFUME = `(${NOT_PERFUME_CATEGORIES.map((x) => `'${x}'`).join(", ")})`;
export const stockQueueQuery = z.object({
  q: z.string().trim().max(200).optional(),
  perfumes_only: z.preprocess((v) => (v === "false" || v === false ? false : v === undefined ? undefined : true), z.boolean().default(true)),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export async function stockLinkQueue(c: pg.PoolClient, f: z.infer<typeof stockQueueQuery>) {
  const args: unknown[] = [];
  const where = ["i.id IN (SELECT item_id FROM mine)", "i.id NOT IN (SELECT item_id FROM vend)", "i.merged_into_id IS NULL"];
  // Owner 2026-11-27 07:50 CT: "Skincare and cosmetics are their own category" — they are not perfumes waiting for a vendor match.
  if (f.perfumes_only) where.push(`i.size_ml IS NOT NULL AND NOT ('VARIOUS' = ANY(coalesce(i.flags, '{}'))) AND coalesce(i.category, '') NOT IN ${NOT_PERFUME}`);
  if (f.q) { args.push(`%${f.q.toLowerCase()}%`); where.push(`lower(i.display_name) LIKE $${args.length}`); }
  args.push(f.limit, f.offset);
  // One query for the counts AND the page (2026-12-01 01:15 UTC, prod): the counts and the page each ran UNLINKED_MINE on their own,
  // so the 52,340 current price-list lines were read twice per request. Here they are read once; the counts row is LEFT JOINed to
  // the page so an empty page still returns the counts.
  // Page first, then decorate (2026-11-30 19:00 CT, prod 1,952 unlinked items): the page's ids are picked and sorted over items
  // alone, and the UPC list + our own SKU / description are read for those rows only. Same columns, same order (display_name, id).
  const res = (await c.query<{ total: number; mine: number; linked: number; id: string | null; display_name: string | null; upcs: string[] | null;
    hk: string | null; my_desc: string | null }>(`${UNLINKED_MINE},
    un AS MATERIALIZED (SELECT i.id, i.display_name FROM perfume.items i WHERE ${where.join(" AND ")}),
    k AS (SELECT (SELECT count(*)::int FROM un) AS total,
                 (SELECT count(*)::int FROM mine) AS mine,
                 (SELECT count(*)::int FROM mine WHERE item_id IN (SELECT item_id FROM vend)) AS linked),
    pg AS MATERIALIZED (SELECT id, display_name FROM un ORDER BY display_name, id LIMIT $${args.length - 1} OFFSET $${args.length}),
    d AS (SELECT i.id, i.display_name, (SELECT array_agg(u.upc) FROM perfume.item_upcs u WHERE u.item_id = i.id) AS upcs,
                 md.hk, md.my_desc
            FROM pg i
            LEFT JOIN LATERAL (
              SELECT min(r.sku) AS hk, min(r.description) AS my_desc
                FROM perfume.price_list_rows r
                JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
                JOIN perfume.vendors v ON v.id = l.vendor_id
               WHERE r.item_id = i.id AND v.kind IN ${MINE_KINDS}
            ) md ON true)
    SELECT k.total, k.mine, k.linked, d.id, d.display_name, d.upcs, d.hk, d.my_desc
      FROM k LEFT JOIN d ON true
     ORDER BY d.display_name, d.id`, args)).rows;
  const { total, mine: mineCount, linked: linkedCount } = res[0]!;
  const page = res.filter((r) => r.id != null).map((r) => ({ id: r.id!, display_name: r.display_name!, upcs: r.upcs, hk: r.hk, my_desc: r.my_desc }));
  const ids = page.map((p) => p.id);
  // Candidates: replace 4 per-row correlated subqueries (lists, best_cents, upcs, sample) with 2 aggregate CTEs.
  const cands = ids.length ? (await c.query<{ mine_id: string; id: string; display_name: string; score: number; same_brand: boolean; lists: number; best_cents: number | null;
    upcs: string[] | null; sample: string | null; exact: boolean }>(`${UNLINKED_MINE},
      -- Only vendors' items of a size on this page can pass the same-bottle rule (size must match, NULL with NULL): reading just those
      -- skips ~25,000 items the join would throw away (prod copy: 1,017 → 442 ms). v.id breaks exact ties so a page never reshuffles.
      -- sz / kind: the same-bottle rule's size + product-kind tests as plain columns, worked out once per item, so the join below
      -- HASHES on them. Keyed on the kind array alone (most items have none) prod probed 186,625 pairs and threw 171,016 away.
      v AS MATERIALIZED (SELECT i.*, coalesce(i.size_ml::text, '') AS sz, ${KIND_SQL("i")} AS kind
              FROM perfume.items i WHERE i.id IN (SELECT item_id FROM vend) AND i.merged_into_id IS NULL
              AND (i.size_ml IN (SELECT pm.size_ml FROM perfume.items pm WHERE pm.id = ANY($1::uuid[]))
                   OR (i.size_ml IS NULL AND EXISTS (SELECT 1 FROM perfume.items pm WHERE pm.id = ANY($1::uuid[]) AND pm.size_ml IS NULL)))),
      m AS MATERIALIZED (SELECT i.*, coalesce(i.size_ml::text, '') AS sz, ${KIND_SQL("i")} AS kind, ${TOKENS("i")} AS tk FROM perfume.items i WHERE i.id = ANY($1::uuid[])),
      -- The same-bottle rule's brand test (same brand, or either side has none) split into its three disjoint cases so each is a hash
      -- join on (size, kind, brand) instead of comparing every same-size item (prod: 186,625 pairs probed, 171,016 thrown away).
      p AS (SELECT m.id AS mid, v.id AS vid FROM m JOIN v ON v.sz = m.sz AND v.kind = m.kind AND coalesce(v.brand, '') = coalesce(m.brand, '')
            UNION ALL
            SELECT m.id, v.id FROM m JOIN v ON v.sz = m.sz AND v.kind = m.kind AND coalesce(m.brand, '') <> '' AND coalesce(v.brand, '') = ''
            UNION ALL
            SELECT m.id, v.id FROM m JOIN v ON v.sz = m.sz AND v.kind = m.kind AND coalesce(m.brand, '') = '' AND coalesce(v.brand, '') <> ''),
      -- p already holds the same-bottle rule's size (sz: numeric(7,2) prints one way per value), kind and brand tests; only gender and
      -- concentration are left to test here. Our item's words (m.tk) are worked out once per item and the vendor item's once per pair
      -- (OFFSET 0 keeps the planner from copying the expression back into each use). Prod 2026-12-01: the old form rebuilt the kind
      -- array 42,915 times and the words up to 4 times per pair — 387 ms for the page's 50 items.
      c AS (SELECT m.id AS mine_id, v.id, v.display_name, similarity(m.name, v.name)::float8 AS score, (m.brand = v.brand AND m.brand <> '') AS same_brand,
                   e.ex AS exact,
                   row_number() OVER (PARTITION BY m.id ORDER BY e.ex DESC, (m.brand = v.brand AND m.brand <> '') DESC, similarity(m.name, v.name) DESC, v.id) AS rk
              FROM p JOIN m ON m.id = p.mid JOIN v ON v.id = p.vid
              CROSS JOIN LATERAL (SELECT m.tk = ${TOKENS("v")} AS ex OFFSET 0) e
             WHERE (coalesce(m.gender, '') = coalesce(v.gender, '') OR coalesce(m.gender, '') = '' OR coalesce(v.gender, '') = '')
               AND (coalesce(m.conc, '') = coalesce(v.conc, '') OR coalesce(m.conc, '') = '' OR coalesce(v.conc, '') = '')
               AND (similarity(m.name, v.name) >= 0.25 OR e.ex)),
      cand_agg AS (
        SELECT r.item_id,
               count(DISTINCT l.vendor_id)::int AS lists,
               min(r.price_cents) FILTER (WHERE vv.kind = 'buy' AND r.price_cents > 0)::int AS best_cents,
               min(r.description) AS sample
          FROM perfume.price_list_rows r
          JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
          LEFT JOIN perfume.vendors vv ON vv.id = l.vendor_id
         WHERE r.item_id IN (SELECT id FROM c)
         GROUP BY r.item_id
      ),
      upcs_agg AS (
        SELECT u.item_id, array_agg(u.upc) AS upcs
          FROM perfume.item_upcs u
         WHERE u.item_id IN (SELECT id FROM c)
         GROUP BY u.item_id
      )
    SELECT c.mine_id, c.id, c.display_name, round(c.score::numeric, 2)::float8 AS score, c.same_brand, c.exact,
           coalesce(ca.lists, 0) AS lists, ca.best_cents, ua.upcs, ca.sample
      FROM c
      LEFT JOIN cand_agg ca ON ca.item_id = c.id
      LEFT JOIN upcs_agg ua ON ua.item_id = c.id
     WHERE c.rk <= 5 ORDER BY c.mine_id, c.rk`, [ids])).rows : [];
  const by = new Map<string, typeof cands>();
  for (const x of cands) { const a = by.get(x.mine_id) ?? []; a.push(x); by.set(x.mine_id, a); }
  return { total, mine: mineCount, linked: linkedCount, rows: page.map((p) => ({ ...p, candidates: by.get(p.id) ?? [] })) };
}

/** Link OUR item to the vendors' item: every line of it moves (remembered by HK code and words for the next import), its UPCs,
 *  TIO code, my avg cost and HK codes follow, and ours is retired as merged into it. Both items' files record it. */
/** Two sizes that can be one bottle written two ways. Owner 2026-11-27 13:09 CT: "IF THE SIZES ARE SIMILIAR, 90ML INSTEAD OF
 *  100 OR 105 OR 120, IT IS USUALLY THE SAME, THERE IS ISSUES WHEN IT SAYS 90ML AND ITS 30ML" — so the larger may be up to
 *  1.35 × the smaller (90 → 120). Only used when the link says same_bottle_sizes; nothing links on size alone. */
export const SAME_BOTTLE_SIZE_RATIO = 1.35;
export function sizesAreSameBottle(a: number, b: number) {
  return a > 0 && b > 0 && Math.max(a, b) / Math.min(a, b) <= SAME_BOTTLE_SIZE_RATIO;
}

/** The ONE function that writes perfume.items.merged_into_id (and its companion tables). Every merge path
 *  calls this — linkItemTo, brand_cleanup, rekey, rematch_heal, rematch_split. Nothing else may UPDATE
 *  perfume.items SET merged_into_id. Guard: scripts/verify-steps/20341-verify-one-item-merge-writer.mjs */
export async function mergeItemInto(c: pg.PoolClient, fromId: string, toId: string): Promise<void> {
  await c.query(
    `UPDATE perfume.item_upcs SET item_id = $2 WHERE item_id = $1
     AND NOT EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = $2 AND u.upc = perfume.item_upcs.upc)`,
    [fromId, toId]);
  await c.query(`UPDATE perfume.item_aliases SET item_id = $2 WHERE item_id = $1`, [fromId, toId]);
  await c.query(`UPDATE perfume.price_list_rows SET item_id = $2 WHERE item_id = $1`, [fromId, toId]);
  // L.158: remember which HK numbers' stock and sales move with the merge, so Unmerge can give them back (measured 12-14:
  // 10 items split after a bad heal left 192 HK stock lines on the item they had been merged into — T2 = 10).
  const hk = (await c.query<{ n: string }>(
    `SELECT item_number AS n FROM perfume.inventory_snapshot_lines WHERE item_id = $1 AND item_number IS NOT NULL
     UNION SELECT item_number FROM perfume.item_sales_periods WHERE item_id = $1 AND item_number IS NOT NULL
     UNION SELECT item_number FROM perfume.hk_sales_lines WHERE item_id = $1 AND item_number IS NOT NULL`, [fromId])).rows.map((r) => r.n);
  if (hk.length) await c.query(`INSERT INTO perfume.item_events (item_id, kind, detail, created_by) VALUES ($1, 'line_linked', $2::jsonb, NULL)`,
    [fromId, JSON.stringify({ merged_into_item_id: toId, hk_item_numbers: hk })]);
  // L.128: HK stock, sales periods and invoiced sales follow the item too — otherwise a merged item's on-hand, cost and
  // sold-at vanish from the exports and suggested pricing (they read live items only).
  await c.query(`UPDATE perfume.inventory_snapshot_lines SET item_id = $2 WHERE item_id = $1`, [fromId, toId]);
  await c.query(`UPDATE perfume.item_sales_periods SET item_id = $2 WHERE item_id = $1`, [fromId, toId]);
  await c.query(`UPDATE perfume.hk_sales_lines SET item_id = $2 WHERE item_id = $1`, [fromId, toId]);
  await c.query(
    `INSERT INTO perfume.item_costs (item_id, avg_cost_cents, updated_at)
     SELECT $2, avg_cost_cents, now() FROM perfume.item_costs
     WHERE item_id = $1 AND avg_cost_cents IS NOT NULL ON CONFLICT (item_id) DO NOTHING`,
    [fromId, toId]);
  await c.query(`UPDATE perfume.items SET merged_into_id = $2, updated_at = now() WHERE id = $1 AND merged_into_id IS NULL`, [fromId, toId]);
}

export async function linkItemTo(c: pg.PoolClient, uid: string, fromId: string, toId: string, opts: { sameBottleSizes?: boolean } = {}) {
  if (fromId === toId) throw new ItemInvalid("That is the same item.");
  const from = await liveItem(c, fromId);
  const to = await liveItem(c, toId);
  const kind = (f: string[] | null) => (f ?? []).filter((x) => ["SET", "TESTER", "MINI", "BODY", "OIL", "VARIOUS", "REFILL"].includes(x)).sort().join("+");
  const fromSize = from.size_ml == null ? null : Number(from.size_ml);
  const toSize = to.size_ml == null ? null : Number(to.size_ml);
  // L.122 (owner 12-11 20:37 CT "items should not exist twice"; 11-28 "UPC is the item"): one barcode is one product. When the
  // item being merged carries, in a UPC row or printed in its own name, a barcode that belongs to the item it merges into, the
  // two are the same bottle — the size / kind written on the duplicate (110 vs 105 ml, a BODY flag one vendor left off) does not
  // block it. Measured: 11 of the first 85 live duplicate merges were refused only by that.
  const fromUpcs = new Set([
    ...(await c.query<{ upc: string }>(`SELECT upc FROM perfume.item_upcs WHERE item_id = $1`, [fromId])).rows.map((r) => r.upc),
    ...embeddedUpcsOf(`${from.name ?? ""} ${from.display_name ?? ""}`),
  ]);
  const sameUpc = fromUpcs.size > 0 && (await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM perfume.item_upcs WHERE item_id = $1 AND upc = ANY($2::text[])`, [toId, [...fromUpcs]])).rows[0]!.n > 0;
  // A size written two ways (118 vs 120 ml, 4.5 vs 5 ml) is one bottle only when this link says so (same_bottle_sizes) and the
  // two are within the owner's 13:09 CT rule (SAME_BOTTLE_SIZE_RATIO); 90 vs 30 stays refused.
  const roundedSize = fromSize != null && toSize != null && fromSize !== toSize;
  if (roundedSize && !sameUpc && !(opts.sameBottleSizes && sizesAreSameBottle(fromSize, toSize))) {
    throw new ItemInvalid(sizesAreSameBottle(fromSize, toSize)
      ? `Different sizes: ${fromSize} ml vs ${toSize} ml. If this is the same bottle written two ways, link it with "same bottle sizes".`
      : `Different sizes: ${fromSize} ml vs ${toSize} ml.`);
  }
  // Between two gift sets BODY / MINI / VARIOUS only say what is inside the box, and each vendor's wording raises them differently
  // ("SG" vs "shower gel"): the contents are what the owner checks when he links a set, so sets compare on SET / TESTER / REFILL.
  const bothSets = kind(from.flags).split("+").includes("SET") && kind(to.flags).split("+").includes("SET");
  const boxKind = (f: string[] | null) => (f ?? []).filter((x) => ["SET", "TESTER", "REFILL"].includes(x)).sort().join("+");
  if (!sameUpc && (bothSets ? boxKind(from.flags) !== boxKind(to.flags) : kind(from.flags) !== kind(to.flags))) {
    throw new ItemInvalid(`Different kind of product: ${kind(from.flags) || "regular"} vs ${kind(to.flags) || "regular"}.`);
  }
  const rows = (await c.query<{ id: string }>(`SELECT id FROM perfume.price_list_rows WHERE item_id = $1`, [fromId])).rows;
  for (const r of rows) await confirmRow(c as never, uid, r.id, { item_id: toId });
  if (from.internal_code && !to.internal_code) {
    await c.query(`UPDATE perfume.items SET internal_code = NULL WHERE id = $1`, [fromId]);
    await c.query(`UPDATE perfume.items SET internal_code = $2, updated_at = now() WHERE id = $1`, [toId, from.internal_code]);
  }
  await mergeItemInto(c, fromId, toId);
  // The merged-away item's ScentsX product moves to the survivor, or is made inactive when the survivor already has one.
  const scentsx = await carryItemLinkOnMerge(c, uid, fromId, toId, to.display_name);
  const sizes = { ...(roundedSize ? { same_bottle_sizes: { from_ml: fromSize, to_ml: toSize } } : {}), ...(sameUpc ? { same_upc: true } : {}) };
  await event(c, fromId, uid, "line_linked", { merged_into_item_id: toId, into: to.display_name, lines: rows.length, ...sizes });
  await event(c, toId, uid, "line_linked", { merged_from_item_id: fromId, from: from.display_name, lines: rows.length, tio_code: from.internal_code, ...sizes });
  invalidateGridCache();
  return { lines: rows.length, into: to.display_name, scentsx };
}

/** Owner 2026-11-28 22:53 CT "Yes split": undo a merge of two DIFFERENT products (refill vs regular, Her vs plain ...). The merged item
 *  comes back as its own item and takes back, from the item it was merged into, only what is provably its own:
 *   - price-list lines whose stored identity_key is the split item's identity_key (the key the matcher gave the line), with the
 *     confirmations (item_aliases) for those lines' vendor + text and the UPCs printed on those lines;
 *   - its TIO code when the merge moved it (the merge event recorded it) and the survivor still carries exactly that code;
 *   - its ScentsX product (returnItemLinkOnSplit).
 *  Its own cost row was never deleted by the merge, so it is its cost again. One 'split' history row on each item. Never deletes. */
export async function splitMergedItem(c: pg.PoolClient, uid: string, splitId: string, opts: { rowIds?: string[] } = {}) {
  const it = (await c.query<{ id: string; display_name: string; merged_into_id: string | null; identity_key: string }>(
    `SELECT id::text, display_name, merged_into_id::text, identity_key FROM perfume.items WHERE id = $1::uuid FOR UPDATE`, [splitId])).rows[0];
  if (!it) throw new ItemNotFound();
  if (!it.merged_into_id) throw new ItemInvalid("That item is not merged into another item.");
  const to = await liveItem(c, it.merged_into_id);
  // L.167 (owner 12-13: item master must be right; measured live: HK 109659 Halloween My Wish was merged into Hugo Boss Ma Vie
  // L'Eau, and Unmerge failed with items_identity_key_uq because the same product already lives as its own item). When a live
  // item already carries the split item's identity, the split item goes to THAT item — it is the same product — and the lines
  // it takes back go there too. Never two live items with one identity.
  const twin = (await c.query<{ id: string }>(
    `SELECT id::text FROM perfume.items WHERE identity_key = $1 AND merged_into_id IS NULL AND id <> $2::uuid AND id <> $3::uuid LIMIT 1`,
    [it.identity_key, splitId, to.id])).rows[0];
  const dest = twin?.id ?? splitId;
  await c.query(`UPDATE perfume.items SET merged_into_id = $2::uuid, updated_at = now() WHERE id = $1::uuid`, [splitId, twin?.id ?? null]);
  // L.158: the HK numbers the merge carried over (stock, sales periods, invoiced sales) come back to the split item.
  const hkBack = (await c.query<{ n: string[] | null }>(
    `SELECT (SELECT array_agg(x) FROM jsonb_array_elements_text(detail->'hk_item_numbers') x) AS n FROM perfume.item_events
      WHERE item_id = $1::uuid AND kind = 'line_linked' AND detail ? 'hk_item_numbers' AND detail->>'merged_into_item_id' = $2 ORDER BY created_at DESC LIMIT 1`, [splitId, to.id])).rows[0]?.n ?? [];
  if (hkBack.length) {
    for (const t of ["inventory_snapshot_lines", "item_sales_periods", "hk_sales_lines"])
      await c.query(`UPDATE perfume.${t} SET item_id = $3::uuid WHERE item_id = $1::uuid AND item_number = ANY($2::text[])`, [to.id, hkBack, twin?.id ?? splitId]);
  }
  if (twin) {
    // Stock, sales and invoiced sales the merge carried onto the wrong item, recorded under the split item, follow to the twin.
    await c.query(`UPDATE perfume.inventory_snapshot_lines SET item_id = $2::uuid WHERE item_id = $1::uuid`, [splitId, twin.id]);
    await c.query(`UPDATE perfume.item_sales_periods SET item_id = $2::uuid WHERE item_id = $1::uuid`, [splitId, twin.id]);
    await c.query(`UPDATE perfume.hk_sales_lines SET item_id = $2::uuid WHERE item_id = $1::uuid`, [splitId, twin.id]);
  }
  // L.89 (owner 12-10 06:55 CT "Yes unmerge button"): which lines go back, in this order —
  //  1. the lines the owner picked (row_ids), when they still sit on the item it was merged into;
  //  2. the exact lines the merge recorded (Rematch merges record row_ids / upcs since L.89);
  //  3. otherwise the lines whose stored identity_key is the split item's own (the 11-28 rule).
  const recorded = (await c.query<{ row_ids: string[] | null; upcs: string[] | null }>(
    `SELECT (SELECT array_agg(x) FROM jsonb_array_elements_text(detail->'row_ids') x) AS row_ids,
            (SELECT array_agg(x) FROM jsonb_array_elements_text(detail->'upcs') x) AS upcs
       FROM perfume.item_events WHERE item_id = $1::uuid AND kind = 'line_linked' AND NOT detail ? 'hk_item_numbers' AND detail->>'merged_into_item_id' = $2
      ORDER BY created_at DESC LIMIT 1`, [splitId, to.id])).rows[0];
  const pick = opts.rowIds?.length ? opts.rowIds : recorded?.row_ids?.length ? recorded.row_ids : null;
  const lines = (await c.query<{ id: string; vendor_id: string; brand: string | null; description: string; size_text: string | null; upc: string | null }>(
    pick
      ? `SELECT r.id::text, l.vendor_id::text, r.brand, r.description, r.size_text, r.upc FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
          WHERE r.item_id = $1::uuid AND r.id = ANY($2::uuid[])`
      : `SELECT r.id::text, l.vendor_id::text, r.brand, r.description, r.size_text, r.upc FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
          WHERE r.item_id = $1::uuid AND r.identity_key = $2`, [to.id, pick ?? it.identity_key])).rows;
  if (opts.rowIds?.length && lines.length !== new Set(opts.rowIds).size) {
    throw new ItemInvalid(`${new Set(opts.rowIds).size - lines.length} of the picked lines are not on ${to.display_name}.`);
  }
  let upcs = 0, aliases = 0;
  for (const u of recorded?.upcs ?? []) {
    upcs += (await c.query(`UPDATE perfume.item_upcs SET item_id = $3::uuid WHERE item_id = $1::uuid AND upc = $2`, [to.id, u, dest])).rowCount ?? 0;
  }
  for (const r of lines) {
    await c.query(`UPDATE perfume.price_list_rows SET item_id = $2::uuid WHERE id = $1::uuid`, [r.id, dest]);
    const tk = textKeyOf({ brand: r.brand ?? undefined, description: r.description, size_text: r.size_text ?? undefined } as Parameters<typeof textKeyOf>[0]);
    aliases += (await c.query(`UPDATE perfume.item_aliases SET item_id = $3::uuid WHERE item_id = $1::uuid AND vendor_id = $2::uuid AND text_key = $4`,
      [to.id, r.vendor_id, dest, tk])).rowCount ?? 0;
    const u = normalizeUpc(r.upc);
    if (u) upcs += (await c.query(`UPDATE perfume.item_upcs SET item_id = $3::uuid WHERE item_id = $1::uuid AND upc = $2`, [to.id, u, dest])).rowCount ?? 0;
  }
  const merged = (await c.query<{ code: string | null }>(
    `SELECT detail->>'tio_code' AS code FROM perfume.item_events WHERE item_id = $1::uuid AND kind = 'line_linked' AND detail->>'merged_from_item_id' = $2
      ORDER BY created_at DESC LIMIT 1`, [to.id, splitId])).rows[0];
  let code: string | null = null;
  if (merged?.code && to.internal_code === merged.code && !twin) {
    await c.query(`UPDATE perfume.items SET internal_code = NULL, updated_at = now() WHERE id = $1::uuid`, [to.id]);
    await c.query(`UPDATE perfume.items SET internal_code = $2, updated_at = now() WHERE id = $1::uuid`, [dest, merged.code]);
    code = merged.code;
  }
  const scentsx = twin ? null : await returnItemLinkOnSplit(c, uid, splitId, to.id, it.display_name);
  const detail = { lines: lines.length, upcs, aliases, tio_code: code, scentsx, ...(twin ? { into_twin_item_id: twin.id } : {}) };
  await event(c, splitId, uid, "split", { split_from_item_id: to.id, from: to.display_name, ...detail });
  await event(c, to.id, uid, "split", { split_off_item_id: splitId, item: it.display_name, ...detail });
  invalidateGridCache();
  return { item: it.display_name, from: to.display_name, ...detail };
}

/** L.89: what Unmerge would give back — every current-list line now on the item it was merged into, marked "suggested" when
 *  the merge recorded it (row_ids) or its stored identity_key is the merged item's own. The owner ticks the lines that are its. */
export async function unmergeCandidates(c: pg.PoolClient, splitId: string) {
  const it = (await c.query<{ id: string; display_name: string; merged_into_id: string | null; identity_key: string }>(
    `SELECT id::text, display_name, merged_into_id::text, identity_key FROM perfume.items WHERE id = $1::uuid`, [splitId])).rows[0];
  if (!it) throw new ItemNotFound();
  if (!it.merged_into_id) throw new ItemInvalid("That item is not merged into another item.");
  const to = await liveItem(c, it.merged_into_id);
  const rec = (await c.query<{ row_ids: string[] | null }>(
    `SELECT (SELECT array_agg(x) FROM jsonb_array_elements_text(detail->'row_ids') x) AS row_ids FROM perfume.item_events
      WHERE item_id = $1::uuid AND kind = 'line_linked' AND NOT detail ? 'hk_item_numbers' AND detail->>'merged_into_item_id' = $2 ORDER BY created_at DESC LIMIT 1`, [splitId, to.id])).rows[0];
  const lines = (await c.query<{ id: string; vendor: string; description: string; upc: string | null; price_cents: number | null; match_method: string | null; suggested: boolean }>(
    `SELECT r.id::text, v.name AS vendor, r.description, r.upc, r.price_cents::int AS price_cents, r.match_method,
            (r.id = ANY($3::uuid[]) OR (cardinality($3::uuid[]) = 0 AND r.identity_key = $2)) AS suggested
       FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
      WHERE r.item_id = $1::uuid AND l.is_current AND l.voided_at IS NULL
      ORDER BY 7 DESC, v.name, r.description LIMIT 500`, [to.id, it.identity_key, rec?.row_ids ?? []])).rows;
  return { item: it.display_name, into_item_id: to.id, into: to.display_name, lines };
}

/** The strict rule, shown before anything links: same words (ignoring EDP / EDT / for him / pour homme …), same brand, same size,
 *  same kind, gender and concentration not contradicting — exactly one vendors' item fits, and no other of our items fits it
 *  (Armani Code Men and Code Women must not both land on one unsexed tester). */
export async function strictLinkPreview(c: pg.PoolClient) {
  return (await c.query<{ mine_id: string; mine: string; vend_id: string; vend: string }>(`${UNLINKED_MINE},
      -- Each item's words are worked out once, then items meet only on equal words + brand (measured 11-27: computing the words
      -- per candidate pair ran past a minute on prod; this form 658 ms).
      v AS MATERIALIZED (SELECT i.*, ${TOKENS("i")} AS k FROM perfume.items i WHERE i.id IN (SELECT item_id FROM vend) AND i.merged_into_id IS NULL AND i.brand <> ''),
      m AS MATERIALIZED (SELECT i.*, ${TOKENS("i")} AS k FROM perfume.items i WHERE i.id IN (SELECT item_id FROM mine) AND i.id NOT IN (SELECT item_id FROM vend)
                           AND i.merged_into_id IS NULL AND i.brand <> '' AND i.size_ml IS NOT NULL),
      p AS MATERIALIZED (SELECT m.id AS mine_id, m.display_name AS mine, v.id AS vend_id, v.display_name AS vend
              FROM m JOIN v ON v.k = m.k AND v.brand = m.brand AND m.k IS NOT NULL AND ${SAME_BOTTLE})
    SELECT * FROM p WHERE mine_id IN (SELECT mine_id FROM p GROUP BY mine_id HAVING count(*) = 1)
                      AND vend_id IN (SELECT vend_id FROM p GROUP BY vend_id HAVING count(*) = 1) ORDER BY mine`)).rows;
}
export async function strictLinkApply(c: pg.PoolClient, uid: string) {
  const pairs = await strictLinkPreview(c);
  let linked = 0;
  for (const p of pairs) { await linkItemTo(c, uid, p.mine_id, p.vend_id); linked++; }
  return { linked };
}

export type ItemMergeHistoryRow = {
  id: string;
  event_type: "merged" | "split";
  from_item_id: string;
  from_item_name: string;
  into_item_id: string;
  into_item_name: string;
  lines_moved: number;
  cost_carried: boolean;
  created_at: string;
  by_name: string | null;
  /** L.89: the "from" item is still merged into the "into" item — Unmerge is offered. */
  still_merged: boolean;
};

/** All merge/split events: one canonical row per operation (the item that was retired for merges, the item that was revived for splits). */
export async function listItemMergeHistory(c: Pick<pg.PoolClient, "query">): Promise<{ rows: ItemMergeHistoryRow[] }> {
  const r = await c.query<ItemMergeHistoryRow>(`
    SELECT
      e.id::text,
      CASE WHEN e.kind = 'line_linked' THEN 'merged' ELSE 'split' END AS event_type,
      e.item_id::text AS from_item_id,
      COALESCE(fi.display_name, e.detail->>'into') AS from_item_name,
      CASE WHEN e.kind = 'line_linked' THEN e.detail->>'merged_into_item_id'
           ELSE e.detail->>'split_from_item_id' END AS into_item_id,
      CASE WHEN e.kind = 'line_linked' THEN COALESCE(ii.display_name, e.detail->>'into')
           ELSE COALESCE(ii.display_name, e.detail->>'from') END AS into_item_name,
      COALESCE((e.detail->>'lines')::int, 0) AS lines_moved,
      EXISTS (SELECT 1 FROM perfume.item_costs ic WHERE ic.item_id = e.item_id AND ic.avg_cost_cents IS NOT NULL) AS cost_carried,
      e.created_at,
      COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), u.email,
               CASE WHEN e.detail ? 'source' THEN 'Engine (Rematch)' END) AS by_name,
      (e.kind = 'line_linked' AND fi.merged_into_id::text = e.detail->>'merged_into_item_id') AS still_merged
    FROM perfume.item_events e
    LEFT JOIN perfume.items fi ON fi.id = e.item_id
    LEFT JOIN perfume.items ii ON ii.id =
      (CASE WHEN e.kind = 'line_linked' THEN e.detail->>'merged_into_item_id'
            ELSE e.detail->>'split_from_item_id' END)::uuid
    LEFT JOIN identity.users u ON u.id = e.created_by
    WHERE (e.kind = 'line_linked' AND e.detail ? 'merged_into_item_id' AND NOT e.detail ? 'hk_item_numbers')
       OR (e.kind = 'split' AND e.detail ? 'split_from_item_id')
    UNION ALL
    -- L.89: items the engine merged before merges were written to history (Rematch heal / split, brand clean-up).
    SELECT m.id::text, 'merged', m.id::text, m.display_name, m.merged_into_id::text, t.display_name,
           (SELECT count(*)::int FROM perfume.price_list_rows r WHERE r.item_id = m.merged_into_id AND r.identity_key = m.identity_key),
           EXISTS (SELECT 1 FROM perfume.item_costs ic WHERE ic.item_id = m.id AND ic.avg_cost_cents IS NOT NULL),
           m.updated_at, 'Engine (no history row)', true
      FROM perfume.items m JOIN perfume.items t ON t.id = m.merged_into_id
     WHERE m.merged_into_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM perfume.item_events x WHERE x.item_id = m.id AND x.kind = 'line_linked' AND x.detail ? 'merged_into_item_id')
    ORDER BY created_at DESC
    LIMIT 2000
  `);
  return { rows: r.rows };
}

/* --------------- L.104.2 item duplicates --------------- */

export type ItemDupMember = {
  id: string;
  display_name: string;
  identity_key: string;
  upcs: string[];
  majority_key: string | null;
  majority_desc: string | null;
  majority_vendor_count: number;
};
export type ItemDupGroup = {
  kind: "same_key_no_upc_conflict" | "same_key_different_upcs";
  identity_key: string;
  members: ItemDupMember[];
};

/** L.104.2: groups of live items sharing the same identity_key; each UPC's majority description included. */
export async function listItemDuplicates(c: pg.PoolClient): Promise<ItemDupGroup[]> {
  // L.153 (owner 12-12 14:04 CT "nothing should be listed twice … check and fix the engines never duplicates"): the finder grouped
  // only identical identity_keys — which items_identity_key_uq forbids on live items, so it always returned 0 groups (measured
  // 12-12: 0) while 258 groups / 520 items were the same product written two ways ("9 AM" / "9AM", "L IMPERATRICE" / "LIMPERATRICE",
  // a tester with and without a gender). Now: same brand, same name ignoring spaces and punctuation, same size, type, kind flags and
  // set contents; genders compatible (an item with no gender or Unisex joins a group only when the group has one of Men / Women).
  const all = (await c.query<{ id: string; display_name: string; identity_key: string; brand: string | null; name: string | null;
      size_ml: string | null; conc: string | null; gender: string | null; flags: string[] | null }>(
    `SELECT i.id::text, i.display_name, i.identity_key, i.brand, i.name, i.size_ml::text, i.conc, i.gender, i.flags
       FROM perfume.items i WHERE i.merged_into_id IS NULL ORDER BY i.created_at`)).rows;
  const contentsOf = (k: string) => k.split("|").slice(6).join("|");
  const looseKey = (r: (typeof all)[number]) => [
    (r.brand ?? "").toUpperCase().trim(), (r.name ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""), r.size_ml == null ? "" : String(Number(r.size_ml)),
    (r.conc ?? "").toUpperCase(), [...(r.flags ?? [])].sort().join("+"), contentsOf(r.identity_key ?? ""),
  ].join("|");
  const loose = new Map<string, typeof all>();
  for (const r of all) { const k = looseKey(r); const a = loose.get(k) ?? []; a.push(r); loose.set(k, a); }
  const items: Array<{ id: string; display_name: string; identity_key: string }> = [];
  for (const [k, members] of loose) {
    if (members.length < 2) continue;
    const named = new Set(members.map((m) => m.gender).filter((g): g is string => g === "M" || g === "W"));
    const clusters = named.size <= 1 ? [members] : [members.filter((m) => m.gender === "M"), members.filter((m) => m.gender === "W")];
    clusters.forEach((cl, ix) => { if (cl.length > 1) for (const m of cl) items.push({ id: m.id, display_name: m.display_name, identity_key: `${k}#${ix}` }); });
  }
  if (items.length === 0) return [];

  // Load UPCs for all candidate items.
  const ids = items.map((i) => i.id);
  const upcRows = (await c.query<{ item_id: string; upc: string }>(
    `SELECT item_id::text, upc FROM perfume.item_upcs WHERE item_id = ANY($1::uuid[])`, [ids],
  )).rows;
  const upcsByItem = new Map<string, string[]>();
  for (const r of upcRows) {
    const list = upcsByItem.get(r.item_id) ?? [];
    list.push(r.upc);
    upcsByItem.set(r.item_id, list);
  }

  // Load price-list lines for each UPC to compute UPC majorities.
  const allUpcs = [...new Set(upcRows.map((r) => r.upc))];
  const lineRows = (await c.query<{ upc: string; description: string; vendor_id: string }>(
    `SELECT r.upc, r.description, l.vendor_id::text
       FROM perfume.price_list_rows r
       JOIN perfume.price_lists l ON l.id = r.list_id AND l.voided_at IS NULL AND l.is_current
      WHERE r.upc = ANY($1::text[]) AND r.description IS NOT NULL AND r.description <> ''`,
    [allUpcs],
  )).rows;
  const linesByUpc = new Map<string, typeof lineRows>();
  for (const r of lineRows) {
    const list = linesByUpc.get(r.upc) ?? [];
    list.push(r);
    linesByUpc.set(r.upc, list);
  }

  // Group items by identity_key and classify.
  const byKey = new Map<string, typeof items>();
  for (const item of items) {
    const list = byKey.get(item.identity_key) ?? [];
    list.push(item);
    byKey.set(item.identity_key, list);
  }

  const groups: ItemDupGroup[] = [];
  for (const [key, members] of byKey) {
    if (members.length < 2) continue;
    const enriched: ItemDupMember[] = members.map((item) => {
      const upcs = upcsByItem.get(item.id) ?? [];
      // Majority = most common identity across all lines for all this item's UPCs.
      const rawLines = upcs.flatMap((upc) => linesByUpc.get(upc) ?? []);
      const lines = rawLines.map((r) => ({ description: r.description, vendorId: r.vendor_id }));
      const maj = upcMajority(lines);
      return {
        id: item.id,
        display_name: item.display_name,
        identity_key: item.identity_key,
        upcs,
        majority_key: maj?.key ?? null,
        majority_desc: maj ? [maj.identity.brand, maj.identity.nameWords.join(" "), maj.identity.sizeMl, maj.identity.conc, maj.identity.gender].filter(Boolean).join(" ") : null,
        majority_vendor_count: maj?.vendorCount ?? 0,
      };
    });
    // Classify: conflict = at least two members have different UPCs (not empty).
    const memberUpcs = enriched.flatMap((m) => m.upcs);
    const uniqueUpcs = new Set(memberUpcs);
    // No conflict when all UPCs belong to the same set across items (or no UPCs at all).
    const hasConflict = uniqueUpcs.size > 0 && enriched.some((a) =>
      enriched.some((b) => a.id !== b.id && a.upcs.length > 0 && b.upcs.length > 0 && !a.upcs.some((u) => b.upcs.includes(u)))
    );
    groups.push({ kind: hasConflict ? "same_key_different_upcs" : "same_key_no_upc_conflict", identity_key: key, members: enriched });
  }
  return groups;
}

/* ---------------- L.129 — every item named by its barcode's most common description ---------------- */

export const upcMajorityApplySchema = z.object({ dry_run: z.boolean().default(true), limit: z.number().int().min(1).max(2000).default(400) });

/**
 * Owner 2026-12-11 20:37 CT: "If they have the most common description in upc there should be no errors." For every live
 * item that carries a barcode, the vote is every price line (any non-voided list) printing one of its barcodes, each line
 * counted by the identity key the list reader gave it. The clear majority (majorityDecision) renames the item; when a live
 * item already holds that reading, the item merges into it through the ONE merge engine (linkItemTo). One savepoint per
 * item: a refused merge is reported and the run goes on. dry_run (default) writes nothing.
 */
export async function applyUpcMajority(c: pg.PoolClient, uid: string, opts: { dry_run: boolean; limit: number }) {
  const items = (await c.query<{ id: string; identity_key: string; display_name: string }>(
    `SELECT i.id::text, i.identity_key, i.display_name FROM perfume.items i
      WHERE i.merged_into_id IS NULL AND EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = i.id)`)).rows;
  const votesRows = (await c.query<{ item_id: string; key: string; lines: number; vendors: number; top_rank: number }>(
    `SELECT u.item_id::text, r.identity_key AS key, count(*)::int AS lines, count(DISTINCT l.vendor_id)::int AS vendors,
            -- B6 trust order: PCA=4 MTZ=3 own-inventory-Dec=2 own-inventory-Nov=1 others=0
            MAX(CASE
              WHEN v.short_name = 'PCA' THEN 4
              WHEN v.short_name = 'MTZ' THEN 3
              WHEN v.kind = 'inventory' AND l.list_date >= '2026-12-01' THEN 2
              WHEN v.kind = 'inventory' THEN 1
              ELSE 0
            END)::int AS top_rank
       FROM perfume.item_upcs u
       JOIN perfume.price_list_rows r ON r.upc = u.upc
       JOIN perfume.price_lists l ON l.id = r.list_id AND l.voided_at IS NULL
       JOIN perfume.vendors v ON v.id = l.vendor_id
      GROUP BY 1, 2`)).rows;
  const votes = new Map<string, KeyVote[]>();
  for (const v of votesRows) { const l = votes.get(v.item_id) ?? []; l.push({ key: v.key, lines: v.lines, vendors: v.vendors, topRank: v.top_rank }); votes.set(v.item_id, l); }
  const holder = new Map<string, string>();
  for (const r of (await c.query<{ id: string; identity_key: string }>(`SELECT id::text, identity_key FROM perfume.items WHERE merged_into_id IS NULL`)).rows) holder.set(r.identity_key, r.id);

  let renamed = 0, merged = 0, refused = 0, planned = 0;
  const samples: Array<{ id: string; from: string; to: string; action: "rename" | "merge"; into?: string; lines: number; vendors: number; error?: string }> = [];
  for (const it of items) {
    const d = majorityDecision(it.identity_key, votes.get(it.id) ?? []);
    if (!d) continue;
    const into = holder.get(d.key);
    const action = into && into !== it.id ? "merge" : "rename";
    planned++;
    const sample: (typeof samples)[number] = { id: it.id, from: it.display_name, to: d.key, action, ...(action === "merge" ? { into } : {}), lines: d.lines, vendors: d.vendors };
    if (opts.dry_run) { if (samples.length < 3000) samples.push(sample); continue; }
    if (renamed + merged >= opts.limit) break;
    await c.query("SAVEPOINT upc_majority");
    try {
      if (action === "merge") {
        await linkItemTo(c, uid, it.id, into!);
        merged++;
      } else {
        const id = identityFromKey(d.key);
        await c.query(
          `UPDATE perfume.items SET brand = $2, name = $3, size_ml = $4, conc = $5, gender = $6, flags = $7, identity_key = $8, loose_key = $9, display_name = $10, updated_at = now() WHERE id = $1`,
          [it.id, id.brand, id.nameText, id.sizeMl, id.conc, id.gender, id.flags, id.key, looseKey(id), displayNameOf(id)]);
        await event(c, it.id, uid, "edited", { by: "upc_majority", from_key: it.identity_key, to_key: d.key, lines: d.lines, vendors: d.vendors });
        holder.delete(it.identity_key); holder.set(d.key, it.id);
        renamed++;
      }
      await c.query("RELEASE SAVEPOINT upc_majority");
    } catch (e) {
      await c.query("ROLLBACK TO SAVEPOINT upc_majority");
      refused++; sample.error = e instanceof Error ? e.message : String(e);
    }
    if (samples.length < 400) samples.push(sample);
  }
  if (!opts.dry_run && (renamed || merged)) invalidateGridCache();
  return { dry_run: opts.dry_run, checked: items.length, planned, renamed, merged, refused, samples };
}
