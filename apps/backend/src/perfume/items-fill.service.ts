/**
 * Items missing data: propose size/conc/gender/UPC from matched vendor lines (owner 2026-11-28 18:12 CT
 * "items fill missing"), apply with SAVEPOINT per item.
 *
 * A field is proposed only when EVERY matched line that has a value for it agrees on the same value —
 * one distinct value. Two lines naming different sizes → conflict (read-only, link to item profile).
 * UPC comes from r.upc on the matched line, not from identify(). Size/conc/gender are extracted via
 * identify() on r.description.
 */
import type pg from "pg";
import { z } from "zod";
import { identify, identifyGeneration, normalizeUpc } from "./normalize.js";
import { ItemInvalid, addUpc, updateItemFile } from "./items.service.js";

export type FieldId = "size_ml" | "conc" | "gender" | "upc";

export type FillProposedRow = { item_id: string; display_name: string; proposed: string | number; from_lines: number };
export type FillConflictRow = { item_id: string; display_name: string; possible: Array<string | number>; from_lines: number };
export type FillFieldPreview = { field: FieldId; missing: number; proposed: FillProposedRow[]; conflicts: FillConflictRow[] };

export const applyFillMissingSchema = z.object({
  field: z.enum(["size_ml", "conc", "gender", "upc"]),
  item_ids: z.array(z.string().uuid()).min(1).max(2000),
});

type LineRow = { item_id: string; display_name: string; item_brand: string | null; description: string | null; line_brand: string | null; upc: string | null };

const MISSING_COND: Record<FieldId, string> = {
  size_ml: "i.size_ml IS NULL",
  conc: "btrim(coalesce(i.conc, '')) = ''",
  gender: "btrim(coalesce(i.gender, '')) = ''",
  upc: "NOT EXISTS (SELECT 1 FROM perfume.item_upcs u WHERE u.item_id = i.id)",
};

async function queryLines(c: pg.PoolClient, field: FieldId, item_ids?: string[]): Promise<LineRow[]> {
  const iidFilter = item_ids?.length ? ` AND i.id = ANY($1::uuid[])` : "";
  const args: unknown[] = item_ids?.length ? [item_ids] : [];
  return (await c.query<LineRow>(
    `SELECT i.id::text AS item_id, i.display_name, i.brand AS item_brand, r.description, r.brand AS line_brand, r.upc
       FROM perfume.items i
       LEFT JOIN perfume.price_list_rows r
         ON r.item_id = i.id AND r.match_status = 'matched'
         AND r.list_id IN (SELECT l.id FROM perfume.price_lists l WHERE l.is_current AND l.voided_at IS NULL)
      WHERE i.merged_into_id IS NULL AND ${MISSING_COND[field]}${iidFilter}
      ORDER BY i.display_name, r.id`,
    args)).rows;
}

/** identify() is the costly part of the preview (regex parsing — 46,185 calls measured 842 ms): one line feeds size, conc and gender,
 *  so each line is parsed once and the answer reused for the other two fields. The answers are also kept between loads (keyed by the
 *  exact description + brand it was given): identify reads only its input and the desk's brand tables, and the cache starts over the
 *  moment those tables change (identifyGeneration). Capped so it can never grow without limit. */
const identified = new WeakMap<LineRow, ReturnType<typeof identify>>();
const IDENTIFY_CACHE_MAX = 60_000;
const byText = new Map<string, ReturnType<typeof identify>>();
let byTextGeneration = -1;
function identifyLine(row: LineRow & { description: string }) {
  let id = identified.get(row);
  if (id) return id;
  if (byTextGeneration !== identifyGeneration() || byText.size >= IDENTIFY_CACHE_MAX) { byText.clear(); byTextGeneration = identifyGeneration(); }
  const brand = row.line_brand ?? row.item_brand ?? undefined;
  const key = `${brand ?? "\u0001"}\u0000${row.description}`;
  id = byText.get(key);
  if (!id) { id = identify({ description: row.description, brand }); byText.set(key, id); }
  identified.set(row, id);
  return id;
}

function extractValue(field: FieldId, row: LineRow): string | number | null {
  if (field === "upc") {
    if (!row.upc) return null;
    const n = normalizeUpc(row.upc);
    return n || null;
  }
  if (!row.description) return null;
  const id = identifyLine(row as LineRow & { description: string });
  if (field === "size_ml") return id.sizeMl;
  if (field === "conc") return id.conc || null;
  if (field === "gender") return id.gender || null;
  return null;
}

function aggregateByItem(field: FieldId, rows: LineRow[]): Map<string, { display_name: string; values: Array<string | number>; from_lines: number }> {
  const map = new Map<string, { display_name: string; values: Array<string | number>; from_lines: number }>();
  for (const row of rows) {
    if (!map.has(row.item_id)) map.set(row.item_id, { display_name: row.display_name, values: [], from_lines: 0 });
    const entry = map.get(row.item_id)!;
    if (row.description !== null || row.upc !== null) entry.from_lines++;
    const v = extractValue(field, row);
    if (v !== null && !entry.values.includes(v)) entry.values.push(v);
  }
  return map;
}

export async function preview(c: pg.PoolClient): Promise<{ fields: FillFieldPreview[] }> {
  // One combined query instead of 4 sequential ones — covers all 4 missing-field checks in a single
  // scan of items × matched price_list_rows; UPC existence uses a pre-aggregated join (not NOT EXISTS).
  type CombinedRow = LineRow & { needs_size: boolean; needs_conc: boolean; needs_gender: boolean; needs_upc: boolean };
  const allRows = (await c.query<CombinedRow>(
    `SELECT i.id::text AS item_id, i.display_name, i.brand AS item_brand, r.description, r.brand AS line_brand, r.upc,
            (i.size_ml IS NULL)                              AS needs_size,
            (btrim(coalesce(i.conc, '')) = '')               AS needs_conc,
            (btrim(coalesce(i.gender, '')) = '')             AS needs_gender,
            (upc_e.item_id IS NULL)                          AS needs_upc
       FROM perfume.items i
       LEFT JOIN perfume.price_list_rows r
         ON r.item_id = i.id AND r.match_status = 'matched'
         AND r.list_id IN (SELECT l.id FROM perfume.price_lists l WHERE l.is_current AND l.voided_at IS NULL)
       LEFT JOIN (SELECT DISTINCT item_id FROM perfume.item_upcs) upc_e ON upc_e.item_id = i.id
      WHERE i.merged_into_id IS NULL
        AND (i.size_ml IS NULL OR btrim(coalesce(i.conc, '')) = '' OR btrim(coalesce(i.gender, '')) = '' OR upc_e.item_id IS NULL)
      ORDER BY i.display_name, r.id`
  )).rows;

  const fields: FieldId[] = ["size_ml", "conc", "gender", "upc"];
  const needsKey: Record<FieldId, keyof CombinedRow> = {
    size_ml: "needs_size", conc: "needs_conc", gender: "needs_gender", upc: "needs_upc",
  };
  const result: FillFieldPreview[] = [];
  for (const field of fields) {
    const fieldRows = allRows.filter((r) => r[needsKey[field]]) as unknown as LineRow[];
    const byItem = aggregateByItem(field, fieldRows);
    const proposed: FillProposedRow[] = [];
    const conflicts: FillConflictRow[] = [];
    for (const [item_id, { display_name, values, from_lines }] of byItem) {
      if (values.length === 0) continue;
      if (values.length === 1) {
        proposed.push({ item_id, display_name, proposed: values[0]!, from_lines });
      } else {
        conflicts.push({ item_id, display_name, possible: values, from_lines });
      }
    }
    proposed.sort((a, b) => a.display_name.localeCompare(b.display_name));
    conflicts.sort((a, b) => a.display_name.localeCompare(b.display_name));
    result.push({ field, missing: byItem.size, proposed, conflicts });
  }
  return { fields: result };
}

export async function applyFillMissing(c: pg.PoolClient, uid: string, x: z.infer<typeof applyFillMissingSchema>) {
  const { field } = x;
  const rows = await queryLines(c, field, x.item_ids);
  const byItem = aggregateByItem(field, rows);
  let updated = 0;
  const already_an_item: Array<{ id: string; display_name: string; reason: string }> = [];
  let no_proposal = 0;
  for (const item_id of x.item_ids) {
    const entry = byItem.get(item_id);
    if (!entry || entry.values.length !== 1) { no_proposal++; continue; }
    const value = entry.values[0]!;
    await c.query("SAVEPOINT fill_one");
    try {
      if (field === "upc") {
        await addUpc(c, uid, item_id, String(value));
      } else if (field === "size_ml") {
        await updateItemFile(c, uid, item_id, { size_ml: Number(value) });
      } else if (field === "conc") {
        await updateItemFile(c, uid, item_id, { conc: String(value) as "EDT" | "EDP" | "PARFUM" | "EXTRAIT" | "EDC" | "MIST" | "" });
      } else {
        await updateItemFile(c, uid, item_id, { gender: String(value) as "M" | "W" | "U" | "" });
      }
      await c.query("RELEASE SAVEPOINT fill_one");
      updated++;
    } catch (e) {
      await c.query("ROLLBACK TO SAVEPOINT fill_one");
      if (!(e instanceof ItemInvalid)) throw e;
      already_an_item.push({ id: item_id, display_name: entry.display_name, reason: (e as Error).message });
    }
  }
  return { updated, already_an_item, no_proposal };
}
