/**
 * HK D365 on-hand import engine — L.73.1 (CC-1 2026-12-09).
 *
 * Reads the D365 "On hand Report*.xlsb" (7 tabs) and loads it into the existing
 * perfume.inventory_snapshot_lines schema (extended by migration 202617690100).
 * Owner constraint: FRAGRANCE & BEAUTY only; warehouse 008 must read 1,607 items /
 * 210,859 pieces on the Dec-07 file.
 *
 * Parse: SheetJS xlsx (xlsb-capable). Consolidate per item_number + site (SUM qty,
 * SUM on_order, MAX last_received, aggregate barcodes). Cross-reference Purch Rec Log
 * for a potentially newer last_received_date.
 */
import * as XLSX from "xlsx";
import type pg from "pg";
import { z } from "zod";
import { createSnapshot, linkSnapshotItems } from "./inventory-home.service.js";

type Q = Pick<pg.PoolClient, "query">;

export class D365ImportError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface D365ImportResult {
  snapshot_id: string;
  items_total: number;
  items_008: number;
  qty_008: number;
  sites: string[];
  nov_comparison: { new_items: number; gone_items: number; changed_qty: number } | null;
}

const BEAUTY_CATEGORY = "FRAGRANCE & BEAUTY";
const SITE_008 = "008";

/** Convert Excel serial date number → ISO date string "YYYY-MM-DD". */
function serialToISO(serial: number | undefined | null): string | null {
  if (serial == null || typeof serial !== "number") return null;
  // SheetJS typically returns Date objects when cellDates:true, but falls back to serials.
  const d = XLSX.SSF.parse_date_code(serial);
  if (!d) return null;
  const y = d.y;
  const m = String(d.m).padStart(2, "0");
  const day = String(d.d).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function cellDate(v: unknown): string | null {
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    return v.toISOString().slice(0, 10);
  }
  if (typeof v === "number" && v > 0) return serialToISO(v);
  return null;
}

/** D365 cells read with raw:false arrive formatted: " $31.48 ", "1,200", "($5.00)", "" or "-". */
export function d365Number(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  let t = String(v).trim();
  if (t === "" || t === "-") return null;
  const neg = /^\(.*\)$/.test(t) || t.startsWith("-");
  t = t.replace(/[()$,\s-]/g, "");
  if (t === "") return null;
  const n = Number(t);
  if (!isFinite(n)) return null;
  return neg ? -n : n;
}

/** Snapshot location key: the D365 Warehouse; the Site column only when Warehouse is blank. */
export function d365SiteKey(warehouse: unknown, site: unknown): string | null {
  const w = warehouse == null ? "" : String(warehouse).trim();
  if (w) return w;
  const s = site == null ? "" : String(site).trim();
  return s || null;
}

export function toCents(v: unknown): number | null {
  const n = d365Number(v);
  return n == null ? null : Math.round(n * 100);
}

export function toQty(v: unknown): number {
  return d365Number(v) ?? 0;
}

function str(v: unknown): string {
  if (v == null) return "";
  return String(v).trim();
}

interface OnHandRow {
  item_number: string;
  site: string;
  physical_inventory: number;
  on_order: number;
  vendor_account: string;
  last_received_date: string | null;
  item_group: string;
  category: string;
  barcode: string;
  price_10_cents: number | null;
  price_20_cents: number | null;
  price_30_cents: number | null;
  price_40_cents: number | null;
  purchase_price_cents: number | null;
  avg_cost_cents: number | null;
  sales_price_cents: number | null;
  brand: string;
  product_name: string;
}

export function parseD365Buffer(buf: Buffer): {
  onhand: OnHandRow[];
  barcodes: Map<string, Set<string>>;
  purchRecMaxDate: Map<string, string>;
} {
  const wb = XLSX.read(buf, { type: "buffer", cellDates: true, dense: true });

  // ── On hand list ────────────────────────────────────────────────────────────────
  const ohSheet = wb.Sheets["On hand list"];
  if (!ohSheet) throw new D365ImportError("missing_sheet", "On hand list sheet not found");

  const ohRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ohSheet, {
    defval: null,
    raw: false,
  }) as Array<Record<string, unknown>>;

  const onhand: OnHandRow[] = [];
  for (const r of ohRows) {
    if (str(r["Main category"]) !== BEAUTY_CATEGORY) continue;
    // L.164: HK tags some liquor (BuzzBalls, item group 01) FRAGRANCE & BEAUTY — the item group decides.
    if (str(r["Item group"]) && str(r["Item group"]) !== "03") continue;
    const item_number = str(r["Item number"]);
    if (!item_number) continue;
    // L.122: the snapshot's "site" is the D365 WAREHOUSE (008, 503, 011, 502, T1 …), as in the Nov
    // snapshot. Keying by the Site column folded warehouses 503/011/502/T1 into 008: testers 1,641 rows
    // instead of the owner's 643 (warehouse 008 alone = 641, all in the owner's list).
    const site = d365SiteKey(r["Warehouse"], r["Site"]);
    if (!site) continue;

    // Dates: when raw:false SheetJS returns formatted date strings or Date objects.
    // We read with cellDates:true and raw:false to get ISO-ish strings.
    // Fallback: also try numeric serial via the raw column.
    let lrd = cellDate(r["Last received date"]);
    if (!lrd && typeof r["Last received date"] === "string") {
      // Parse "M/D/YY" or "YYYY-MM-DD" formats SheetJS may produce
      const p = new Date(r["Last received date"] as string);
      if (!isNaN(p.getTime())) lrd = p.toISOString().slice(0, 10);
    }

    onhand.push({
      item_number,
      site,
      // L.158 (12-14): HK's shorter "On Hand MMDDYYYY" export has no "Physical inventory" column, only
      // "Available physical". Without this fallback every line of that file loaded as 0 pieces.
      physical_inventory: toQty(r["Physical inventory"] ?? r["Available physical"]),
      on_order: toQty(r["On order"]),
      vendor_account: str(r["Vendor Account"]),
      last_received_date: lrd,
      item_group: str(r["Item group"]),
      category: str(r["Category"]),
      barcode: str(r["Barcode"]),
      price_10_cents: toCents(r["Price 10"]),
      price_20_cents: toCents(r["Price 20"]),
      price_30_cents: toCents(r["Price 30"]),
      price_40_cents: toCents(r["Price 40"]),
      purchase_price_cents: toCents(r["Purchase Price"]),
      avg_cost_cents: toCents(r["Cost"]),
      sales_price_cents: toCents(r["Sales Price"]),
      brand: str(r["Brand"]),
      product_name: str(r["Product name"]),
    });
  }

  // ── Items by barcode ──────────────────────────────────────────────────────────
  const bcSheet = wb.Sheets["Items by barcode"];
  const barcodes = new Map<string, Set<string>>();
  if (bcSheet) {
    const bcRows = XLSX.utils.sheet_to_json<{ ITEMNUMBER: string; BARCODE: string }>(bcSheet, {
      defval: null,
    });
    for (const r of bcRows) {
      const item = str(r.ITEMNUMBER);
      const bc = str(r.BARCODE);
      if (!item || !bc) continue;
      if (!barcodes.has(item)) barcodes.set(item, new Set());
      barcodes.get(item)!.add(bc);
    }
  }

  // ── Purch Rec Log — max(Date Physical) per item ───────────────────────────────
  const prSheet = wb.Sheets["Purch Rec Log"];
  const purchRecMaxDate = new Map<string, string>();
  if (prSheet) {
    const prRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(prSheet, {
      defval: null,
      raw: false,
    });
    for (const r of prRows) {
      const item = str(r["Item number"]);
      if (!item) continue;
      let dp = cellDate(r["Date Physical"]);
      if (!dp && typeof r["Date Physical"] === "string" && (r["Date Physical"] as string).trim()) {
        const p = new Date(r["Date Physical"] as string);
        if (!isNaN(p.getTime())) dp = p.toISOString().slice(0, 10);
      }
      if (!dp) continue;
      const existing = purchRecMaxDate.get(item);
      if (!existing || dp > existing) purchRecMaxDate.set(item, dp);
    }
  }

  return { onhand, barcodes, purchRecMaxDate };
}

/** Consolidate parsed on-hand rows into per-item/site summaries. */
export function consolidate(
  onhand: OnHandRow[],
  barcodes: Map<string, Set<string>>,
  purchRecMaxDate: Map<string, string>,
  asOf: string,
): ConsolidatedLine[] {
  type Key = string; // `${item_number}:${site}`
  const map = new Map<
    Key,
    {
      item_number: string;
      site: string;
      qty: number;
      on_order: number;
      last_received_date: string | null;
      vendor_account: string;
      item_group: string;
      category: string;
      brand: string;
      product_name: string;
      barcodes_set: Set<string>;
      purchase_price_cents: number | null;
      avg_cost_cents: number | null;
      sales_price_cents: number | null;
      price_10_cents: number | null;
      price_20_cents: number | null;
      price_30_cents: number | null;
      price_40_cents: number | null;
    }
  >();

  for (const r of onhand) {
    const key: Key = `${r.item_number}:${r.site}`;
    if (!map.has(key)) {
      map.set(key, {
        item_number: r.item_number,
        site: r.site,
        qty: 0,
        on_order: 0,
        last_received_date: null,
        vendor_account: r.vendor_account,
        item_group: r.item_group,
        category: r.category,
        brand: r.brand,
        product_name: r.product_name,
        barcodes_set: new Set(),
        purchase_price_cents: r.purchase_price_cents,
        avg_cost_cents: r.avg_cost_cents,
        sales_price_cents: r.sales_price_cents,
        price_10_cents: r.price_10_cents,
        price_20_cents: r.price_20_cents,
        price_30_cents: r.price_30_cents,
        price_40_cents: r.price_40_cents,
      });
    }
    const acc = map.get(key)!;
    acc.qty += r.physical_inventory;
    acc.on_order += r.on_order;
    // MAX last received date
    if (r.last_received_date) {
      if (!acc.last_received_date || r.last_received_date > acc.last_received_date)
        acc.last_received_date = r.last_received_date;
    }
    if (r.barcode) acc.barcodes_set.add(r.barcode);
    // Keep first non-zero vendor account / prices
    if (!acc.vendor_account && r.vendor_account) acc.vendor_account = r.vendor_account;
    if (acc.purchase_price_cents == null && r.purchase_price_cents != null)
      acc.purchase_price_cents = r.purchase_price_cents;
    if (acc.avg_cost_cents == null && r.avg_cost_cents != null)
      acc.avg_cost_cents = r.avg_cost_cents;
    if (acc.sales_price_cents == null && r.sales_price_cents != null)
      acc.sales_price_cents = r.sales_price_cents;
  }

  const result: ConsolidatedLine[] = [];
  for (const [, acc] of map) {
    // Merge in Items by barcode
    const extraBarcodes = barcodes.get(acc.item_number);
    if (extraBarcodes) for (const b of extraBarcodes) acc.barcodes_set.add(b);

    // Last received = MAX(on-hand, purch rec log)
    const prDate = purchRecMaxDate.get(acc.item_number);
    let lastRcv = acc.last_received_date;
    if (prDate && (!lastRcv || prDate > lastRcv)) lastRcv = prDate;

    // Aging days = asOf - lastRcv
    let agingDays: number | null = null;
    if (lastRcv) {
      const diff = new Date(asOf).getTime() - new Date(lastRcv).getTime();
      agingDays = Math.max(0, Math.round(diff / 86400000));
    }

    result.push({
      item_number: acc.item_number,
      site: acc.site,
      qty: acc.qty,
      on_order: acc.on_order,
      last_received_date: lastRcv,
      aging_days: agingDays,
      vendor_account: acc.vendor_account || null,
      item_group: acc.item_group || null,
      category: acc.category || null,
      brand: acc.brand || null,
      product_name: acc.product_name,
      barcodes: acc.barcodes_set.size > 0 ? [...acc.barcodes_set] : null,
      purchase_price_cents: acc.purchase_price_cents,
      avg_cost_cents: acc.avg_cost_cents,
      sales_price_cents: acc.sales_price_cents,
      price_10_cents: acc.price_10_cents,
      price_20_cents: acc.price_20_cents,
      price_30_cents: acc.price_30_cents,
      price_40_cents: acc.price_40_cents,
    });
  }

  return result;
}

export interface ConsolidatedLine {
  item_number: string;
  site: string;
  qty: number;
  on_order: number;
  last_received_date: string | null;
  aging_days: number | null;
  vendor_account: string | null;
  item_group: string | null;
  category: string | null;
  brand: string | null;
  product_name: string;
  barcodes: string[] | null;
  purchase_price_cents: number | null;
  avg_cost_cents: number | null;
  sales_price_cents: number | null;
  price_10_cents: number | null;
  price_20_cents: number | null;
  price_30_cents: number | null;
  price_40_cents: number | null;
}

export const importD365Schema = z.object({
  as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  label: z.string().trim().min(1).max(200),
  source_file: z.string().trim().max(300).nullable().optional(),
});

/** L.158 (12-14-2026): HK's short "On Hand MMDDYYYY" export has no "Last received date" column, so every line would show no
 *  aging (owner 12-09: every report carries the last received date and the aging). A line the file gives no date takes the
 *  date the item last had in the newest earlier HK report — same warehouse first, else the item's latest anywhere — and its
 *  aging is counted to this report's date. A date the file does give always wins. */
export async function carryLastReceived(c: Q, lines: ConsolidatedLine[], asOf: string): Promise<number> {
  const need = lines.filter((l) => !l.last_received_date);
  if (!need.length) return 0;
  const prev = await c.query<{ item_number: string; site: string; d: string }>(
    `WITH s AS (SELECT id FROM perfume.inventory_snapshots WHERE voided_at IS NULL AND as_of < $1::date ORDER BY as_of DESC, id LIMIT 3)
     SELECT x.item_number, x.site, max(x.last_received_date)::text AS d FROM perfume.inventory_snapshot_lines x
      WHERE x.snapshot_id IN (SELECT id FROM s) AND x.last_received_date IS NOT NULL AND x.item_number = ANY($2::text[])
      GROUP BY 1, 2`, [asOf, [...new Set(need.map((l) => l.item_number))]]);
  const bySite = new Map(prev.rows.map((r) => [`${r.item_number}:${r.site}`, r.d]));
  const byItem = new Map<string, string>();
  for (const r of prev.rows) if (!byItem.has(r.item_number) || r.d > byItem.get(r.item_number)!) byItem.set(r.item_number, r.d);
  let n = 0;
  for (const l of need) {
    const d = bySite.get(`${l.item_number}:${l.site}`) ?? byItem.get(l.item_number);
    if (!d) continue;
    l.last_received_date = d.slice(0, 10);
    l.aging_days = Math.max(0, Math.round((new Date(asOf).getTime() - new Date(l.last_received_date).getTime()) / 86400000));
    n++;
  }
  return n;
}

export async function importD365Onhand(
  c: Q,
  uid: string,
  buf: Buffer,
  meta: z.infer<typeof importD365Schema>,
): Promise<D365ImportResult> {
  const { onhand, barcodes, purchRecMaxDate } = parseD365Buffer(buf);
  const lines = consolidate(onhand, barcodes, purchRecMaxDate, meta.as_of);
  await carryLastReceived(c, lines, meta.as_of);

  // Count 008 items + qty for verification
  const lines008 = lines.filter((l) => l.site === SITE_008);
  const items008 = new Set(lines008.map((l) => l.item_number)).size;
  const qty008 = lines008.reduce((s, l) => s + l.qty, 0);
  const sites = [...new Set(lines.map((l) => l.site))].sort();

  // Create snapshot
  const { id: snapshot_id } = await createSnapshot(c, uid, {
    as_of: meta.as_of,
    label: meta.label,
    source_file: meta.source_file ?? null,
  });

  // Insert lines in batches of 2000
  const BATCH = 2000;
  for (let i = 0; i < lines.length; i += BATCH) {
    const batch = lines.slice(i, i + BATCH);
    await c.query(
      `INSERT INTO perfume.inventory_snapshot_lines
        (snapshot_id, item_number, item_group, product_name, site, qty,
         on_order_qty, vendor_account, last_received_date, aging_days, barcodes, brand, category,
         purchase_price_cents, avg_cost_cents, sales_price_cents,
         price_10_cents, price_20_cents, price_30_cents, price_40_cents,
         value_cents,
         aged_0_30_qty, aged_0_30_cents, aged_31_60_qty, aged_31_60_cents,
         aged_61_90_qty, aged_61_90_cents, aged_91_120_qty, aged_91_120_cents,
         aged_120_qty, aged_120_cents)
       SELECT
         $1::uuid,
         x->>'item_number', x->>'item_group', x->>'product_name', x->>'site',
         (x->>'qty')::numeric,
         NULLIF(x->>'on_order_qty','null')::numeric,
         NULLIF(x->>'vendor_account','null'),
         NULLIF(x->>'last_received_date','null')::date,
         NULLIF(x->>'aging_days','null')::int,
         CASE WHEN x->'barcodes' = 'null' THEN NULL ELSE ARRAY(SELECT jsonb_array_elements_text(x->'barcodes')) END,
         NULLIF(x->>'brand','null'),
         NULLIF(x->>'category','null'),
         NULLIF(x->>'purchase_price_cents','null')::bigint,
         NULLIF(x->>'avg_cost_cents','null')::bigint,
         NULLIF(x->>'sales_price_cents','null')::bigint,
         NULLIF(x->>'price_10_cents','null')::bigint,
         NULLIF(x->>'price_20_cents','null')::bigint,
         NULLIF(x->>'price_30_cents','null')::bigint,
         NULLIF(x->>'price_40_cents','null')::bigint,
         COALESCE(NULLIF(x->>'avg_cost_cents','null')::bigint, 0) * (x->>'qty')::numeric,
         0, 0, 0, 0, 0, 0, 0, 0, 0, 0
       FROM jsonb_array_elements($2::jsonb) x
       ON CONFLICT (snapshot_id, item_number, site) DO NOTHING`,
      [snapshot_id, JSON.stringify(batch)],
    );
  }

  // Link every line to the desk item (same rule as finishSnapshot) — L.121: the import never linked,
  // so the Dec-07 snapshot read 0 of 16,797 lines linked and every export row fell to NEEDS PRICE.
  await linkSnapshotItems(c, snapshot_id);

  // Update snapshot summary
  await c.query(
    `UPDATE perfume.inventory_snapshots
        SET source_kind = 'hk_d365', item_count_008 = $2, total_qty_008 = $3
      WHERE id = $1::uuid`,
    [snapshot_id, items008, qty008],
  );

  // Nov comparison (compare with previous current snapshot)
  let novComparison: D365ImportResult["nov_comparison"] = null;
  const prevSnap = await c.query<{ id: string }>(
    `SELECT id::text FROM perfume.inventory_snapshots
      WHERE is_current AND voided_at IS NULL AND id <> $1::uuid
      ORDER BY as_of DESC LIMIT 1`,
    [snapshot_id],
  );
  if (prevSnap.rows[0]) {
    const prevId = prevSnap.rows[0].id;
    const newItems = new Set(lines.map((l) => l.item_number));
    const prevItemsRes = await c.query<{ item_number: string }>(
      `SELECT DISTINCT item_number FROM perfume.inventory_snapshot_lines WHERE snapshot_id = $1::uuid`,
      [prevId],
    );
    const prevItems = new Set(prevItemsRes.rows.map((r) => r.item_number));
    const newInDec = [...newItems].filter((i) => !prevItems.has(i)).length;
    const goneInDec = [...prevItems].filter((i) => !newItems.has(i)).length;
    novComparison = { new_items: newInDec, gone_items: goneInDec, changed_qty: 0 };
  }

  // Mark as current (un-mark old current)
  await c.query(
    `UPDATE perfume.inventory_snapshots SET is_current = false
      WHERE is_current AND voided_at IS NULL AND id <> $1::uuid`,
    [snapshot_id],
  );
  await c.query(
    `UPDATE perfume.inventory_snapshots SET is_current = true WHERE id = $1::uuid`,
    [snapshot_id],
  );

  return {
    snapshot_id,
    items_total: new Set(lines.map((l) => l.item_number)).size,
    items_008: items008,
    qty_008: qty008,
    sites,
    nov_comparison: novComparison,
  };
}
