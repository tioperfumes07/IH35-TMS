/**
 * B19 / 108.3 — Old-vs-new UPC groups.
 *
 * When the same item carries two or more UPCs and the newest was first seen on a later
 * price-list date than the oldest, the product has been re-barcoded (new packaging).
 * GET  /perfume/items/old-new-upc         — dry-run list (no writes)
 * POST /perfume/items/old-new-upc/apply   — appends (NEW) to the given item IDs
 *
 * Never merges, never deletes. Apply only where date is proven (oldest_date < newest_date).
 */
import type pg from "pg";
import { z } from "zod";
import { updateItemFile } from "./items.service.js";

export type OldNewUpcEntry = {
  upc: string;
  list_date: string | null;
  vendor: string | null;
};

export type OldNewUpcGroup = {
  item_id: string;
  name: string;
  brand: string | null;
  identity_key: string | null;
  already_new: boolean;
  date_proven: boolean;
  oldest_date: string | null;
  newest_date: string | null;
  upcs: OldNewUpcEntry[];
};

export const applyOldNewUpcSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  dry_run: z.boolean().default(true),
});

/** Lists every item with ≥2 UPCs, sorted by newest_date DESC. */
export async function listOldNewUpcGroups(c: pg.PoolClient): Promise<{ groups: OldNewUpcGroup[]; total: number }> {
  const rows = (await c.query<{
    item_id: string;
    name: string;
    brand: string | null;
    identity_key: string | null;
    upc_count: number;
    oldest_date: string | null;
    newest_date: string | null;
    upcs_json: string;
  }>(`
    WITH upc_dates AS (
      SELECT
        u.item_id,
        u.upc,
        pl.list_date,
        v.short_name AS vendor
      FROM perfume.item_upcs u
      LEFT JOIN perfume.price_lists pl ON pl.id = u.first_seen_list_id
      LEFT JOIN perfume.vendors v ON v.id = pl.vendor_id
    ),
    grouped AS (
      SELECT
        item_id,
        COUNT(*)::int                               AS upc_count,
        MIN(list_date)                              AS oldest_date,
        MAX(list_date)                              AS newest_date,
        json_agg(
          json_build_object('upc', upc, 'list_date', list_date::text, 'vendor', vendor)
          ORDER BY list_date, upc
        )                                           AS upcs_json
      FROM upc_dates
      GROUP BY item_id
      HAVING COUNT(*) > 1
    )
    SELECT
      g.item_id,
      i.name,
      i.brand,
      i.identity_key,
      g.upc_count,
      g.oldest_date::text   AS oldest_date,
      g.newest_date::text   AS newest_date,
      g.upcs_json::text     AS upcs_json
    FROM grouped g
    JOIN perfume.items i ON i.id = g.item_id
    WHERE i.merged_into_id IS NULL
    ORDER BY g.newest_date DESC NULLS LAST, i.name
  `)).rows;

  const groups: OldNewUpcGroup[] = rows.map((r) => ({
    item_id: r.item_id,
    name: r.name,
    brand: r.brand,
    identity_key: r.identity_key,
    already_new: /\bNEW\b/i.test(r.name),
    date_proven: !!(r.oldest_date && r.newest_date && r.oldest_date < r.newest_date),
    oldest_date: r.oldest_date,
    newest_date: r.newest_date,
    upcs: (JSON.parse(r.upcs_json) as OldNewUpcEntry[]),
  }));

  return { groups, total: groups.length };
}

/** Appends " (NEW)" to each item's name (skips items that already contain NEW). Event-logged. */
export async function applyOldNewUpcNew(
  c: pg.PoolClient,
  uid: string,
  opts: z.infer<typeof applyOldNewUpcSchema>,
): Promise<{ dry_run: boolean; applied: number; skipped: number; samples: Array<{ id: string; from: string; to: string; reason: string }> }> {
  // Fetch only items in the given ids that exist and have multiple UPCs
  const { groups } = await listOldNewUpcGroups(c);
  const byId = new Map(groups.map((g) => [g.item_id, g]));
  let applied = 0, skipped = 0;
  const samples: Array<{ id: string; from: string; to: string; reason: string }> = [];

  for (const id of opts.ids) {
    const g = byId.get(id);
    if (!g) { skipped++; samples.push({ id, from: "?", to: "?", reason: "not in old-new groups" }); continue; }
    if (g.already_new) { skipped++; samples.push({ id, from: g.name, to: g.name, reason: "already has NEW" }); continue; }
    if (!g.date_proven) { skipped++; samples.push({ id, from: g.name, to: g.name, reason: "date not proven" }); continue; }
    const newName = `${g.name} (NEW)`;
    if (!opts.dry_run) {
      await updateItemFile(c, uid, id, { name: newName });
    }
    applied++;
    samples.push({ id, from: g.name, to: newName, reason: "date proven" });
  }

  return { dry_run: opts.dry_run, applied, skipped, samples };
}
