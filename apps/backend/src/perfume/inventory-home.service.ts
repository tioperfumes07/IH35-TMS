/**
 * PERFUME inventory home — owner 2026-11-28 20:53 CT: "in inventory, i gave you the inv file for hk, that is the items and inventory that
 * should be in the app, with all the relevant data, and sales of items for the past months, aging inventory, etc. so create a better
 * inventory home page with kpis, and aging inventory and correct filters, searchboxes, etc."
 *
 * Source = the HK system's Inventory aging report (as of a date: per item number and site, on-hand qty / value / average unit cost and the
 * five aging buckets) + the HK invoiced sales lines for a period (per item number and site). Loaded as a snapshot (migration 202617390100);
 * a newer report becomes current, the older one is kept. The app's own stock ledger (item_stock / stock_moves) is not touched.
 *
 * KPIs are computed from the current snapshot only, with the same filters as the item list, so every number on the page re-adds from the
 * rows below it: value = Σ on-hand value; aged 120+ % = Σ 120+ $ / Σ value; days of supply = units ÷ (units sold ÷ days in the period).
 */
import type pg from "pg";
import { z } from "zod";

type Q = Pick<pg.PoolClient, "query">;
const cents = z.number().int();
const qty = z.number();

export const snapshotCreateSchema = z.object({
  as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), label: z.string().trim().min(1).max(200), source_file: z.string().trim().max(300).nullable().optional(),
  sales_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), sales_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});
export const snapshotLinesSchema = z.object({ lines: z.array(z.object({
  item_number: z.string().trim().min(1).max(60), item_group: z.string().trim().max(20).nullable().optional(), product_name: z.string().trim().min(1).max(300),
  site: z.string().trim().min(1).max(20), qty, value_cents: cents, avg_cost_cents: cents.nullable().optional(),
  aged: z.tuple([z.tuple([qty, cents]), z.tuple([qty, cents]), z.tuple([qty, cents]), z.tuple([qty, cents]), z.tuple([qty, cents])]),
})).min(1).max(5000) });
export const snapshotSalesSchema = z.object({ rows: z.array(z.object({
  item_number: z.string().trim().min(1).max(60), site: z.string().trim().min(1).max(20), qty_sold: qty, sales_cents: cents,
})).min(1).max(5000) });

export class InventoryHomeError extends Error {
  constructor(public readonly code: string, message: string) { super(message); }
}

export async function createSnapshot(c: Q, uid: string, b: z.infer<typeof snapshotCreateSchema>) {
  const r = await c.query<{ id: string }>(
    `INSERT INTO perfume.inventory_snapshots (as_of, label, source_file, sales_from, sales_to, imported_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id::text`,
    [b.as_of, b.label, b.source_file ?? null, b.sales_from ?? null, b.sales_to ?? null, uid]);
  return { id: r.rows[0]!.id };
}

async function openSnapshot(c: Q, id: string) {
  const s = (await c.query<{ id: string; is_current: boolean; sales_from: string | null; sales_to: string | null }>(
    `SELECT id::text, is_current, sales_from::text, sales_to::text FROM perfume.inventory_snapshots WHERE id = $1::uuid AND voided_at IS NULL`, [id])).rows[0];
  if (!s) throw new InventoryHomeError("not_found", "Snapshot not found");
  if (s.is_current) throw new InventoryHomeError("closed", "This snapshot is already current — load a new report as a new snapshot.");
  return s;
}

export async function appendSnapshotLines(c: Q, id: string, lines: z.infer<typeof snapshotLinesSchema>["lines"]) {
  await openSnapshot(c, id);
  const r = await c.query(
    `INSERT INTO perfume.inventory_snapshot_lines (snapshot_id, item_number, item_group, product_name, site, qty, value_cents, avg_cost_cents,
        aged_0_30_qty, aged_0_30_cents, aged_31_60_qty, aged_31_60_cents, aged_61_90_qty, aged_61_90_cents, aged_91_120_qty, aged_91_120_cents, aged_120_qty, aged_120_cents)
     SELECT $1::uuid, x->>'item_number', x->>'item_group', x->>'product_name', x->>'site', (x->>'qty')::numeric, (x->>'value_cents')::bigint, (x->>'avg_cost_cents')::bigint,
            (x->'aged'->0->>0)::numeric, (x->'aged'->0->>1)::bigint, (x->'aged'->1->>0)::numeric, (x->'aged'->1->>1)::bigint,
            (x->'aged'->2->>0)::numeric, (x->'aged'->2->>1)::bigint, (x->'aged'->3->>0)::numeric, (x->'aged'->3->>1)::bigint,
            (x->'aged'->4->>0)::numeric, (x->'aged'->4->>1)::bigint
       FROM jsonb_array_elements($2::jsonb) x
     ON CONFLICT (snapshot_id, item_number, site) DO NOTHING`, [id, JSON.stringify(lines)]);
  return { inserted: r.rowCount ?? 0 };
}

export async function appendSnapshotSales(c: Q, id: string, rows: z.infer<typeof snapshotSalesSchema>["rows"]) {
  const s = await openSnapshot(c, id);
  if (!s.sales_from || !s.sales_to) throw new InventoryHomeError("no_period", "Give the snapshot its sales period (from / to) first.");
  const r = await c.query(
    `INSERT INTO perfume.item_sales_periods (snapshot_id, item_number, site, period_from, period_to, qty_sold, sales_cents)
     SELECT $1::uuid, x->>'item_number', x->>'site', $3::date, $4::date, (x->>'qty_sold')::numeric, (x->>'sales_cents')::bigint
       FROM jsonb_array_elements($2::jsonb) x
     ON CONFLICT (snapshot_id, item_number, site, period_from, period_to) DO NOTHING`, [id, JSON.stringify(rows), s.sales_from, s.sales_to]);
  return { inserted: r.rowCount ?? 0 };
}

/** Links every line to the desk's item (the same HK item number the desk already matched), then makes this snapshot the current one. */
export async function finishSnapshot(c: Q, id: string) {
  await openSnapshot(c, id);
  const link = `WITH m AS (
       SELECT DISTINCT ON (r.sku) r.sku, r.item_id FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
        WHERE l.voided_at IS NULL AND l.label ILIKE 'HK inventory%' AND r.sku IS NOT NULL AND r.item_id IS NOT NULL
        ORDER BY r.sku, l.is_current DESC, l.imported_at DESC)`;
  const a = await c.query(`${link} UPDATE perfume.inventory_snapshot_lines x SET item_id = coalesce(m.item_id,
       (SELECT i.id FROM perfume.items i WHERE i.internal_code = x.item_number AND i.merged_into_id IS NULL LIMIT 1))
     FROM (SELECT x2.id, m.item_id FROM perfume.inventory_snapshot_lines x2 LEFT JOIN m ON m.sku = x2.item_number WHERE x2.snapshot_id = $1::uuid) m
    WHERE x.id = m.id`, [id]);
  await c.query(`${link} UPDATE perfume.item_sales_periods s SET item_id = l.item_id
     FROM (SELECT DISTINCT ON (item_number) item_number, item_id FROM perfume.inventory_snapshot_lines WHERE snapshot_id = $1::uuid AND item_id IS NOT NULL) l
    WHERE s.snapshot_id = $1::uuid AND s.item_number = l.item_number`, [id]);
  await c.query(`UPDATE perfume.inventory_snapshots SET is_current = false WHERE is_current AND id <> $1::uuid`, [id]);
  await c.query(`UPDATE perfume.inventory_snapshots SET is_current = true WHERE id = $1::uuid`, [id]);
  const n = (await c.query<{ lines: number; linked: number; sales: number }>(
    `SELECT (SELECT count(*)::int FROM perfume.inventory_snapshot_lines WHERE snapshot_id = $1::uuid) AS lines,
            (SELECT count(*)::int FROM perfume.inventory_snapshot_lines WHERE snapshot_id = $1::uuid AND item_id IS NOT NULL) AS linked,
            (SELECT count(*)::int FROM perfume.item_sales_periods WHERE snapshot_id = $1::uuid) AS sales`, [id])).rows[0]!;
  return { ...n, relinked: a.rowCount ?? 0 };
}

export const inventoryHomeQuery = z.object({
  q: z.string().trim().max(200).optional(),
  sites: z.string().trim().max(400).optional(), // comma list
  bucket: z.enum(["0_30", "31_60", "61_90", "91_120", "120"]).optional(),
  brand: z.string().trim().max(120).optional(),
  gender: z.enum(["M", "W", "U"]).optional(),
  product_type: z.string().trim().max(60).optional(),
  movement: z.enum(["selling", "no_sales", "aged_no_sales"]).optional(),
  sort: z.enum(["value", "aged_120", "sold", "sales", "days_supply", "name", "qty"]).default("value"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  limit: z.coerce.number().int().min(1).max(5000).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});
export type InventoryHomeFilters = z.infer<typeof inventoryHomeQuery>;

const BUCKETS = ["0_30", "31_60", "61_90", "91_120", "120"] as const;

export async function inventoryHome(c: Q, f: InventoryHomeFilters) {
  const snap = (await c.query<{ id: string; as_of: string; label: string; source_file: string | null; sales_from: string | null; sales_to: string | null; imported_at: string }>(
    `SELECT id::text, as_of::text, label, source_file, sales_from::text, sales_to::text, imported_at FROM perfume.inventory_snapshots
      WHERE is_current AND voided_at IS NULL LIMIT 1`)).rows[0];
  if (!snap) return { snapshot: null, kpis: null, aging: [], sites: [], rows: [], total: 0, top: { aged: [], sellers: [], dead: [] }, filters: { brands: [], product_types: [] } };
  const days = snap.sales_from && snap.sales_to ? Math.max(1, Math.round((Date.parse(snap.sales_to) - Date.parse(snap.sales_from)) / 86400000) + 1) : null;
  const sites = (f.sites ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const args: unknown[] = [snap.id, sites.length ? sites : null];
  const where: string[] = [];
  const add = (v: unknown) => { args.push(v); return `$${args.length}`; };
  if (f.q) { const p = add(`%${f.q}%`); where.push(`(it.product_name ILIKE ${p} OR it.item_number ILIKE ${p} OR i.brand ILIKE ${p} OR EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = i.id AND u.upc LIKE ${p}))`); }
  if (f.brand) where.push(`i.brand ILIKE ${add(f.brand)}`);
  if (f.gender) where.push(`i.gender = ${add(f.gender)}`);
  if (f.product_type) where.push(`i.product_type = ${add(f.product_type)}`);
  if (f.bucket) where.push(`it.aged_${f.bucket}_cents > 0`);
  if (f.movement === "selling") where.push(`it.sold_qty > 0`);
  if (f.movement === "no_sales") where.push(`coalesce(it.sold_qty, 0) = 0 AND it.qty > 0`);
  if (f.movement === "aged_no_sales") where.push(`coalesce(it.sold_qty, 0) = 0 AND it.aged_120_cents > 0`);
  // One row per item over the sites picked (all sites when none): sums of the report lines + the period's sales.
  const base = `
    WITH lines AS (
      SELECT * FROM perfume.inventory_snapshot_lines WHERE snapshot_id = $1::uuid AND ($2::text[] IS NULL OR site = ANY($2::text[]))),
    sales AS (
      SELECT item_number, sum(qty_sold)::float8 AS sold_qty, sum(sales_cents)::float8 AS sales_cents FROM perfume.item_sales_periods
       WHERE snapshot_id = $1::uuid AND ($2::text[] IS NULL OR site = ANY($2::text[])) GROUP BY item_number),
    it AS (
      SELECT l.item_number, max(l.product_name) AS product_name, (array_agg(l.item_id) FILTER (WHERE l.item_id IS NOT NULL))[1] AS item_id,
             sum(l.qty)::float8 AS qty, sum(l.value_cents)::float8 AS value_cents,
             ${BUCKETS.map((b) => `sum(l.aged_${b}_qty)::float8 AS aged_${b}_qty, sum(l.aged_${b}_cents)::float8 AS aged_${b}_cents`).join(", ")},
             count(DISTINCT l.site) FILTER (WHERE l.qty <> 0)::int AS sites, s.sold_qty, s.sales_cents
        FROM lines l LEFT JOIN sales s ON s.item_number = l.item_number
       GROUP BY l.item_number, s.sold_qty, s.sales_cents
      UNION ALL
      -- Sold in the period but no stock left on the report (still a row: it sold out).
      SELECT s.item_number, NULL, NULL, 0, 0, ${BUCKETS.map(() => "0, 0").join(", ")}, 0, s.sold_qty, s.sales_cents
        FROM sales s WHERE NOT EXISTS (SELECT 1 FROM lines l WHERE l.item_number = s.item_number))
    SELECT it.*, coalesce(it.product_name, (SELECT x.product_name FROM perfume.inventory_snapshot_lines x WHERE x.item_number = it.item_number LIMIT 1), it.item_number) AS name,
           nullif(i.brand, '') AS brand, nullif(i.gender, '') AS gender, i.product_type, i.size_ml, nullif(i.conc, '') AS conc,
           (SELECT min(u.upc) FROM perfume.item_upcs u WHERE u.item_id = i.id) AS upc
      FROM it LEFT JOIN perfume.items i ON i.id = it.item_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`;
  const kp = (await c.query(
    `SELECT count(*) FILTER (WHERE qty > 0)::int AS skus, coalesce(sum(qty), 0)::float AS units, coalesce(sum(value_cents), 0)::float8 AS value_cents,
            ${BUCKETS.map((b) => `coalesce(sum(aged_${b}_cents), 0)::float8 AS aged_${b}_cents, coalesce(sum(aged_${b}_qty), 0)::float AS aged_${b}_qty`).join(", ")},
            coalesce(sum(sold_qty), 0)::float AS sold_qty, coalesce(sum(sales_cents), 0)::float8 AS sales_cents,
            count(*) FILTER (WHERE coalesce(sold_qty, 0) = 0 AND qty > 0)::int AS no_sale_skus,
            coalesce(sum(value_cents) FILTER (WHERE coalesce(sold_qty, 0) = 0 AND qty > 0), 0)::float8 AS no_sale_value_cents,
            count(*) FILTER (WHERE qty <= 0 AND coalesce(sold_qty, 0) > 0)::int AS sold_out_skus,
            count(*) FILTER (WHERE item_id IS NULL AND qty > 0)::int AS unlinked_skus
       FROM (${base}) t`, args)).rows[0] as Record<string, number>;
  const units = Number(kp.units); const sold = Number(kp.sold_qty); const value = Number(kp.value_cents);
  const kpis = {
    skus: kp.skus, units, value_cents: value, avg_cost_cents: units ? Math.round(value / units) : null,
    aged_120_cents: Number(kp.aged_120_cents), aged_120_pct: value ? Number(kp.aged_120_cents) / value : null,
    aged_over_90_cents: Number(kp.aged_91_120_cents) + Number(kp.aged_120_cents),
    sold_qty: sold, sales_cents: Number(kp.sales_cents), period_days: days,
    days_of_supply: days && sold > 0 ? Math.round(units / (sold / days)) : null,
    sell_through_pct: units + sold > 0 ? sold / (units + sold) : null,
    no_sale_skus: kp.no_sale_skus, no_sale_value_cents: Number(kp.no_sale_value_cents), sold_out_skus: kp.sold_out_skus, unlinked_skus: kp.unlinked_skus,
  };
  const aging = BUCKETS.map((b) => ({ bucket: b, qty: Number(kp[`aged_${b}_qty`]), value_cents: Number(kp[`aged_${b}_cents`]) }));
  const order = { value: "value_cents", aged_120: "aged_120_cents", sold: "coalesce(sold_qty, 0)", sales: "coalesce(sales_cents, 0)", qty: "qty", name: "name",
    days_supply: `CASE WHEN coalesce(sold_qty, 0) > 0 THEN qty / sold_qty ELSE 1e9 END` }[f.sort];
  const total = (await c.query<{ n: number }>(`SELECT count(*)::int n FROM (${base}) t`, args)).rows[0]!.n;
  const rows = (await c.query(`SELECT * FROM (${base}) t ORDER BY ${order} ${f.dir === "asc" ? "ASC" : "DESC"} NULLS LAST, name LIMIT ${f.limit} OFFSET ${f.offset}`, args)).rows
    .map((r) => ({ ...r, days_of_supply: days && Number(r.sold_qty) > 0 ? Math.round(Number(r.qty) / (Number(r.sold_qty) / days)) : null }));
  const top = (o: string, w: string) => c.query(`SELECT item_number, name, brand, qty, value_cents, aged_120_cents, sold_qty, sales_cents FROM (${base}) t ${w} ORDER BY ${o} DESC NULLS LAST LIMIT 10`, args).then((r) => r.rows);
  const siteRows = (await c.query(
    `WITH l AS (SELECT site, count(*) FILTER (WHERE qty > 0)::int AS skus, sum(qty)::float8 AS units, sum(value_cents)::float8 AS value_cents,
                       sum(aged_120_cents)::float8 AS aged_120_cents, sum(aged_0_30_cents)::float8 AS aged_0_30_cents
                  FROM perfume.inventory_snapshot_lines WHERE snapshot_id = $1::uuid GROUP BY site),
          s AS (SELECT site, sum(qty_sold)::float AS sold_qty, sum(sales_cents)::float8 AS sales_cents FROM perfume.item_sales_periods WHERE snapshot_id = $1::uuid GROUP BY site)
     SELECT coalesce(l.site, s.site) AS site, loc.name, loc.kind, coalesce(l.skus, 0) AS skus, coalesce(l.units, 0) AS units, coalesce(l.value_cents, 0) AS value_cents,
            coalesce(l.aged_120_cents, 0) AS aged_120_cents, coalesce(l.aged_0_30_cents, 0) AS aged_0_30_cents, coalesce(s.sold_qty, 0) AS sold_qty, coalesce(s.sales_cents, 0) AS sales_cents
       FROM l FULL JOIN s ON s.site = l.site LEFT JOIN perfume.locations loc ON loc.code = coalesce(l.site, s.site)
      ORDER BY coalesce(l.value_cents, 0) DESC`, [snap.id])).rows;
  const brands = (await c.query<{ brand: string; n: number }>(
    `SELECT i.brand, count(DISTINCT l.item_number)::int n FROM perfume.inventory_snapshot_lines l JOIN perfume.items i ON i.id = l.item_id
      WHERE l.snapshot_id = $1::uuid AND coalesce(i.brand, '') <> '' AND l.qty > 0 GROUP BY i.brand ORDER BY n DESC, i.brand LIMIT 300`, [snap.id])).rows;
  const types = (await c.query<{ product_type: string; n: number }>(
    `SELECT i.product_type, count(DISTINCT l.item_number)::int n FROM perfume.inventory_snapshot_lines l JOIN perfume.items i ON i.id = l.item_id
      WHERE l.snapshot_id = $1::uuid AND i.product_type IS NOT NULL GROUP BY i.product_type ORDER BY n DESC`, [snap.id])).rows;
  return {
    snapshot: snap, kpis, aging, sites: siteRows, rows, total,
    top: {
      aged: await top("aged_120_cents", "WHERE aged_120_cents > 0"),
      sellers: await top("coalesce(sales_cents, 0)", "WHERE coalesce(sold_qty, 0) > 0"),
      dead: await top("value_cents", "WHERE coalesce(sold_qty, 0) = 0 AND qty > 0"),
    },
    filters: { brands, product_types: types },
  };
}
