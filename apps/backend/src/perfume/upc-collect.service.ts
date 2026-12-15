/**
 * UPC collection engine (L.73.3 2026-12-09).
 * For every item on My offer list and every HK 008 beauty item: collect every UPC any vendor list
 * prints for that same item (via match_status='matched' on current lists).
 *
 * Tester rule: a tester item (product_type contains 'Tester' OR flags includes TESTER) only receives
 * UPCs from lines whose description contains TESTER/TST/UNBOXED markers — never the regular bottle UPC.
 *
 * Assignment:
 *   - Exactly one new UPC found after dedup → INSERT into item_upcs + event 'upc_added'
 *   - Multiple new UPCs → INSERT all as alternates
 *   - UPC already on ANOTHER item → conflict (never auto-move; added to conflicts list only)
 *   - UPC already on THIS item → no-op (already_set)
 */
import type pg from "pg";
import { normalizeUpc, upcCheckDigitOk, SQL_UPC_NOT_REMOVED } from "./normalize.js";

export const TESTER_RE = /\b(?:TESTER|TST|UNBOXED|TESTERS|UNBOX)\b/i;
// M7: UPCs and aliases are only learned from these match methods (never from name/alias/loose_key).
export const LEARN_METHODS = ["upc", "confirmed", "key"] as const;

export function isTesterItem(productType: string | null, flags: string[] | null): boolean {
  if (productType && /tester/i.test(productType)) return true;
  return !!(flags && flags.some((f) => /^TESTER$/i.test(f)));
}

export type UpcCollectRow = {
  item_id: string;
  display_name: string;
  upc: string;
  vendor_id: string;
  vendor: string;
  conflict_item_id: string | null;
  conflict_name: string | null;
};

export type UpcCollectResult = {
  added: number;
  conflicts: number;
  already_set: number;
  by_vendor: Array<{ vendor: string; added: number; conflicts: number }>;
  conflict_rows: Array<{ upc: string; item: string; conflict_item: string; vendor: string }>;
};

/** Preview: returns what would be added / conflicted / skipped — no writes. */
export async function upcCollectPreview(c: pg.PoolClient): Promise<{
  to_add: number;
  conflicts: number;
  already_set: number;
  sample_conflicts: Array<{ upc: string; item: string; conflict_item: string; vendor: string }>;
}> {
  const rows = await gatherCandidates(c);
  const existing = await loadExistingUpcs(c);

  let to_add = 0, conflicts = 0, already_set = 0;
  const sample_conflicts: Array<{ upc: string; item: string; conflict_item: string; vendor: string }> = [];

  for (const r of rows) {
    const holder = existing.get(r.upc);
    if (holder === r.item_id) { already_set++; continue; }
    if (holder) {
      conflicts++;
      if (sample_conflicts.length < 50) sample_conflicts.push({ upc: r.upc, item: r.display_name, conflict_item: r.conflict_name ?? holder, vendor: r.vendor });
      continue;
    }
    to_add++;
  }
  return { to_add, conflicts, already_set, sample_conflicts };
}

/** Apply: inserts new UPCs, skips conflicts, returns final counts. */
export async function upcCollectApply(c: pg.PoolClient, uid: string): Promise<UpcCollectResult> {
  const rows = await gatherCandidates(c);
  const existing = await loadExistingUpcs(c);

  // Collect per-item candidates: map item_id → Set<upc> (new only, no conflicts)
  const itemCandidates = new Map<string, { upcs: Set<string>; vendors: Set<string>; name: string }>();
  const conflictRows: Array<{ upc: string; item: string; conflict_item: string; vendor: string }> = [];
  let already_set = 0;

  // Track UPCs we're about to assign in this batch (prevents double-assign in this run)
  const claiming = new Map<string, string>(); // upc → item_id

  for (const r of rows) {
    const holder = existing.get(r.upc);
    if (holder === r.item_id) { already_set++; continue; }
    if (holder) {
      conflictRows.push({ upc: r.upc, item: r.display_name, conflict_item: r.conflict_name ?? holder, vendor: r.vendor });
      continue;
    }
    // Not yet in existing; check if another candidate in this batch claims it
    const batchHolder = claiming.get(r.upc);
    if (batchHolder && batchHolder !== r.item_id) {
      conflictRows.push({ upc: r.upc, item: r.display_name, conflict_item: "another item in this run", vendor: r.vendor });
      continue;
    }
    claiming.set(r.upc, r.item_id);
    const entry = itemCandidates.get(r.item_id) ?? { upcs: new Set(), vendors: new Set(), name: r.display_name };
    entry.upcs.add(r.upc);
    entry.vendors.add(r.vendor);
    itemCandidates.set(r.item_id, entry);
  }

  let added = 0;
  const byVendorMap = new Map<string, { added: number; conflicts: number }>();

  for (const [item_id, { upcs, vendors }] of itemCandidates) {
    for (const upc of upcs) {
      if (!upcCheckDigitOk(upc)) continue;
      const ins = await c.query(`INSERT INTO perfume.item_upcs (upc, item_id) SELECT $1, $2 WHERE ${SQL_UPC_NOT_REMOVED("$1::text")} ON CONFLICT (upc) DO NOTHING`, [upc, item_id]);
      if (!ins.rowCount) continue;
      await c.query(
        `INSERT INTO perfume.item_events (item_id, kind, detail, created_by) VALUES ($1, 'upc_added', $2::jsonb, $3)`,
        [item_id, JSON.stringify({ upc, source: "upc_collect_engine", vendors: [...vendors] }), uid],
      );
      added++;
      for (const v of vendors) {
        const e = byVendorMap.get(v) ?? { added: 0, conflicts: 0 };
        e.added++;
        byVendorMap.set(v, e);
      }
    }
  }
  for (const r of conflictRows) {
    const e = byVendorMap.get(r.vendor) ?? { added: 0, conflicts: 0 };
    e.conflicts++;
    byVendorMap.set(r.vendor, e);
  }

  return {
    added,
    conflicts: conflictRows.length,
    already_set,
    by_vendor: [...byVendorMap.entries()].map(([vendor, v]) => ({ vendor, ...v })).sort((a, b) => b.added - a.added),
    conflict_rows: conflictRows.slice(0, 200),
  };
}

/** Barcode view: every UPC with item details + all item columns. */
export type BarcodeRow = {
  upc: string;
  item_id: string;
  tio_code: string | null;
  display_name: string;
  brand: string;
  size_ml: number | null;
  conc: string | null;
  gender: string | null;
  product_type: string | null;
  section: string;
  hk_code: string | null;
};

export async function barcodeView(c: pg.PoolClient, q: { q?: string; limit?: number; offset?: number }): Promise<{ total: number; rows: BarcodeRow[] }> {
  const args: unknown[] = [];
  const where: string[] = [];
  const lim = Math.min(q.limit ?? 500, 500);
  const off = q.offset ?? 0;

  if (q.q) {
    args.push(`%${q.q.toLowerCase()}%`); const p = `$${args.length}`;
    where.push(`(lower(u.upc) LIKE ${p} OR lower(i.display_name) LIKE ${p} OR lower(i.brand) LIKE ${p} OR lower(coalesce(i.internal_code,'')) LIKE ${p})`);
  }
  const wSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalRes = await c.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM perfume.item_upcs u JOIN perfume.items i ON i.id = u.item_id AND i.merged_into_id IS NULL ${wSql}`,
    args,
  );
  const total = Number(totalRes.rows[0]?.n ?? 0);

  args.push(lim, off);
  const rows = (await c.query<BarcodeRow & { size_ml: string | null; hk_codes: string[] }>(
    `SELECT u.upc,
            i.id AS item_id,
            i.internal_code AS tio_code,
            i.display_name,
            i.brand,
            i.size_ml::float8 AS size_ml,
            i.conc,
            i.gender,
            i.product_type,
            ${itemSectionSql("i.product_type", "i.gender")} AS section,
            (SELECT a.sku FROM perfume.item_aliases a
               JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind IN ('inventory','offer')
              WHERE a.item_id = i.id ORDER BY a.id LIMIT 1) AS hk_code
       FROM perfume.item_upcs u
       JOIN perfume.items i ON i.id = u.item_id AND i.merged_into_id IS NULL
       ${wSql}
       ORDER BY i.brand, i.display_name, u.upc
       LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  )).rows;

  return { total, rows };
}

/** Report: items without UPC and conflict counts. */
export type UpcReportRow = { item_id: string; display_name: string; brand: string; product_type: string | null; section: string };

export async function upcReport(c: pg.PoolClient): Promise<{
  no_upc_offer: UpcReportRow[];
  no_upc_hk008: UpcReportRow[];
  total_no_upc: number;
  conflicts: Array<{ upc: string; items: string[] }>;
}> {
  // Items on offer list with no UPC
  const noUpcOffer = (await c.query<UpcReportRow>(
    `SELECT i.id AS item_id, i.display_name, i.brand, i.product_type,
            ${itemSectionSql("i.product_type", "i.gender")} AS section
       FROM perfume.items i
       JOIN perfume.item_aliases a ON a.item_id = i.id
       JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'offer'
      WHERE i.merged_into_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = i.id)
      GROUP BY i.id, i.display_name, i.brand, i.product_type, i.gender
      ORDER BY i.brand, i.display_name
      LIMIT 500`,
  )).rows;

  // Items with HK alias (kind=inventory) with no UPC — the 008 items
  const noUpcHk = (await c.query<UpcReportRow>(
    `SELECT i.id AS item_id, i.display_name, i.brand, i.product_type,
            ${itemSectionSql("i.product_type", "i.gender")} AS section
       FROM perfume.items i
       JOIN perfume.item_aliases a ON a.item_id = i.id
       JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
      WHERE i.merged_into_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = i.id)
      GROUP BY i.id, i.display_name, i.brand, i.product_type, i.gender
      ORDER BY i.brand, i.display_name
      LIMIT 500`,
  )).rows;

  // UPCs that appear on two or more items (should not happen but guard)
  const dups = (await c.query<{ upc: string; items: string[] }>(
    `SELECT u.upc, array_agg(DISTINCT i.display_name ORDER BY i.display_name) AS items
       FROM perfume.item_upcs u
       JOIN perfume.items i ON i.id = u.item_id
      GROUP BY u.upc
     HAVING count(*) > 1`,
  )).rows;

  const totalNoUpc = (await c.query<{ n: string }>(
    `SELECT count(DISTINCT i.id)::text AS n
       FROM perfume.items i
      WHERE i.merged_into_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = i.id)`,
  )).rows[0]?.n ?? "0";

  return { no_upc_offer: noUpcOffer, no_upc_hk008: noUpcHk, total_no_upc: Number(totalNoUpc), conflicts: dups };
}

// ---- helpers ----------------------------------------------------------------

function itemSectionSql(ptCol: string, genderCol: string): string {
  return `CASE
    WHEN ${ptCol} ILIKE '%tester man%'   OR ${ptCol} ILIKE '%tester men%'   THEN 'Tester Men'
    WHEN ${ptCol} ILIKE '%tester woman%' OR ${ptCol} ILIKE '%tester women%' THEN 'Tester Women'
    WHEN ${ptCol} ILIKE '%tester%'       THEN 'Testers'
    WHEN ${ptCol} ILIKE '%man set%'      OR ${ptCol} ILIKE '%men set%'      THEN 'Set Men'
    WHEN ${ptCol} ILIKE '%woman set%'    OR ${ptCol} ILIKE '%women set%'    THEN 'Set Women'
    WHEN ${ptCol} ILIKE '%set%'          THEN 'Sets'
    WHEN ${ptCol} ILIKE '%mini%'         OR ${ptCol} ILIKE '%sample%'       THEN 'Minis & Samples'
    WHEN ${ptCol} ILIKE '%gwp%'          OR ${ptCol} ILIKE '%gift%'         THEN 'Gift with Purchase'
    WHEN ${ptCol} ILIKE '%body%'         THEN 'Body'
    WHEN ${ptCol} ILIKE '%cosmetic%'     THEN 'Cosmetics'
    WHEN ${ptCol} ILIKE '%blotter%'      THEN 'Blotters & Other'
    WHEN ${genderCol} = 'M'             THEN 'Men'
    WHEN ${genderCol} = 'W'             THEN 'Women'
    WHEN ${genderCol} = 'U'             THEN 'Unisex'
    ELSE 'Other'
  END`;
}

async function loadExistingUpcs(c: pg.PoolClient): Promise<Map<string, string>> {
  const rows = (await c.query<{ upc: string; item_id: string }>(`SELECT upc, item_id::text FROM perfume.item_upcs`)).rows;
  return new Map(rows.map((r) => [r.upc, r.item_id]));
}

async function gatherCandidates(c: pg.PoolClient): Promise<UpcCollectRow[]> {
  // Find all matched lines (current, non-voided lists) that carry a UPC, for items on the offer or inventory list.
  // Tester filter is applied per-item: a tester item only gets UPCs from lines flagged as testers.
  const raw = (await c.query<{
    item_id: string; display_name: string; upc: string; vendor_id: string; vendor: string;
    product_type: string | null; flags: string[] | null; line_description: string | null;
  }>(
    `SELECT r.item_id::text,
            i.display_name,
            r.upc,
            v.id::text AS vendor_id,
            v.name AS vendor,
            i.product_type,
            i.flags,
            r.description AS line_description
       FROM perfume.price_list_rows r
       JOIN perfume.price_lists l ON l.id = r.list_id AND l.is_current AND l.voided_at IS NULL
       JOIN perfume.vendors v ON v.id = l.vendor_id
       JOIN perfume.items i ON i.id = r.item_id AND i.merged_into_id IS NULL
      WHERE r.match_status = 'matched'
        AND r.match_method IN ('upc', 'confirmed', 'key')
        AND r.upc IS NOT NULL AND r.upc <> ''
        AND COALESCE(v.short_name, '') <> 'HAZ'
        AND EXISTS (
          SELECT 1 FROM perfume.item_aliases a2
            JOIN perfume.vendors v2 ON v2.id = a2.vendor_id AND v2.kind IN ('offer','inventory')
           WHERE a2.item_id = r.item_id
        )`,
  )).rows;

  const result: UpcCollectRow[] = [];
  for (const r of raw) {
    const upc = normalizeUpc(r.upc);
    if (!upc) continue;
    // Tester rule: tester items only accept UPCs from tester-flagged lines
    if (isTesterItem(r.product_type, r.flags) && r.line_description && !TESTER_RE.test(r.line_description)) continue;
    result.push({ item_id: r.item_id, display_name: r.display_name, upc, vendor_id: r.vendor_id, vendor: r.vendor, conflict_item_id: null, conflict_name: null });
  }
  return result;
}
