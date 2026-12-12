/**
 * PERFUME — HK sales lines import (L.101.1, CC-2 2026-12-10).
 * Owner rule: a new upload REPLACES the previous import of the same date range.
 * Source: Invoiced_Sales_Order_Lines.xlsx, sheet "Invoiced Lines".
 * Columns (1-based): Sales order, Ship date, Site, Warehouse, Item number, Item description,
 *   Category, Main category, Sales price, Invoiced qty, Invoiced net, Invoiced cost.
 * Dollar amounts → cents (multiply × 100, round to int).
 */
import type { PoolClient } from "pg";
import ExcelJS from "exceljs";
import { validateSpreadsheetUploadBytes } from "../lib/spreadsheet-upload-bytes.js";

export class HkSalesImportError extends Error {
  constructor(message: string) { super(message); this.name = "HkSalesImportError"; }
}

type ParsedLine = {
  // L.109.2: 1-based row ordinal from the source file (excludes header); part of the new unique key (import_id, source_row_ordinal)
  source_row_ordinal: number;
  sales_order: string;
  ship_date: string; // ISO date string YYYY-MM-DD
  site: string;
  warehouse: string;
  item_number: string;
  description: string | null;
  category: string | null;
  unit_price_cents: number;
  qty: number;
  net_cents: number;
  cost_cents: number | null;
};

function toCents(v: unknown): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, ""));
  return isNaN(n) ? 0 : Math.round(n * 100);
}

function toQty(v: unknown): number {
  if (v == null || v === "") return 0;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, ""));
  return isNaN(n) ? 0 : Math.round(n * 10000) / 10000;
}

function cellToIsoDate(v: ExcelJS.CellValue, date1904: boolean): string | null {
  if (v instanceof Date) {
    return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, "0")}-${String(v.getUTCDate()).padStart(2, "0")}`;
  }
  if (typeof v === "number") {
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const d = new Date(epoch + v * 86_400_000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  }
  if (typeof v === "string" && v.trim()) {
    const d = new Date(v.trim());
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  return null;
}

function cellEffective(v: ExcelJS.CellValue): ExcelJS.CellValue {
  if (v != null && typeof v === "object" && "result" in v) {
    return (v as { result?: ExcelJS.CellValue }).result ?? null;
  }
  return v;
}

function cellToString(v: ExcelJS.CellValue): string | null {
  const eff = cellEffective(v);
  if (eff == null) return null;
  if (typeof eff === "string") return eff.trim() || null;
  if (typeof eff === "number" || typeof eff === "boolean") return String(eff);
  if (eff instanceof Date) return eff.toISOString().slice(0, 10);
  if (typeof eff === "object" && "richText" in eff) {
    return (eff as ExcelJS.CellRichTextValue).richText.map((p) => p.text).join("").trim() || null;
  }
  if (typeof eff === "object" && "text" in eff) {
    return ((eff as ExcelJS.CellHyperlinkValue).text ?? "").trim() || null;
  }
  return null;
}

export async function parseHkSalesXlsx(buf: Buffer, filename = "upload.xlsx"): Promise<ParsedLine[]> {
  validateSpreadsheetUploadBytes(buf, filename);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = workbook.getWorksheet("Invoiced Lines") ?? workbook.worksheets[0];
  if (!ws) throw new HkSalesImportError('Sheet "Invoiced Lines" not found in workbook');
  const date1904 = workbook.properties.date1904 === true;

  const lines: ParsedLine[] = [];
  let dataRowOrdinal = 0;
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    dataRowOrdinal++;
    // 1-based: [1]=Sales order [2]=Ship date [3]=Site [4]=Warehouse [5]=Item number
    // [6]=Item description [7]=Category [8]=Main category [9]=Sales price [10]=Invoiced qty
    // [11]=Invoiced net [12]=Invoiced cost
    const salesOrder = cellToString(row.getCell(1).value);
    if (!salesOrder) return;
    const shipDate = cellToIsoDate(cellEffective(row.getCell(2).value), date1904);
    if (!shipDate) return;
    const site = cellToString(row.getCell(3).value) ?? "";
    const warehouse = cellToString(row.getCell(4).value) ?? "";
    const itemNumber = cellToString(row.getCell(5).value);
    if (!itemNumber) return;
    const description = cellToString(row.getCell(6).value);
    const category = cellToString(row.getCell(7).value);
    const unitPriceCents = toCents(cellEffective(row.getCell(9).value));
    const qty = toQty(cellEffective(row.getCell(10).value));
    const netCents = toCents(cellEffective(row.getCell(11).value));
    const costRaw = cellEffective(row.getCell(12).value);
    const costCents = costRaw == null ? null : toCents(costRaw);
    lines.push({ source_row_ordinal: dataRowOrdinal, sales_order: salesOrder, ship_date: shipDate, site, warehouse, item_number: itemNumber, description, category, unit_price_cents: unitPriceCents, qty, net_cents: netCents, cost_cents: costCents });
  });
  if (!lines.length) throw new HkSalesImportError("No data rows found in sheet");
  return lines;
}

export type HkSalesImportResult = {
  import_id: string;
  inserted: number;
  skipped_duplicate: number;
  linked: number;
  date_min: string;
  date_max: string;
};

export async function importHkSalesLines(c: PoolClient, uid: string, buf: Buffer, filename: string | null): Promise<HkSalesImportResult> {
  const lines = await parseHkSalesXlsx(buf, filename ?? "upload.xlsx");

  const datestrs = lines.map((l) => l.ship_date).sort();
  const dateMinStr = datestrs[0]!;
  const dateMaxStr = datestrs[datestrs.length - 1]!;

  // Owner rule: replace the previous import for the same date range
  // L.123: only a re-upload over existing lines needs the replace; the first load deletes nothing and
  // must not require a DELETE grant (none is given — deleting owner data needs the owner's approval).
  const existing = (await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM perfume.hk_sales_lines WHERE ship_date >= $1 AND ship_date <= $2`, [dateMinStr, dateMaxStr])).rows[0]!.n;
  if (existing > 0) {
    await c.query(`DELETE FROM perfume.hk_sales_lines WHERE ship_date >= $1 AND ship_date <= $2`, [dateMinStr, dateMaxStr]);
  }

  // Create import record
  const importRow = (await c.query<{ id: string }>(
    `INSERT INTO perfume.hk_sales_line_imports (imported_by, ship_date_min, ship_date_max, row_count, source_filename)
     VALUES ($1, $2, $3, $4, $5) RETURNING id::text`,
    [uid, dateMinStr, dateMaxStr, lines.length, filename]
  )).rows[0]!;
  const importId = importRow.id;

  // Build item_id lookup from item_aliases (vendor kind='inventory', sku = item_number)
  const itemNumbers = [...new Set(lines.map((l) => l.item_number))];
  const aliasRows = (await c.query<{ sku: string; item_id: string }>(
    `SELECT a.sku, a.item_id::text FROM perfume.item_aliases a
       JOIN perfume.vendors v ON v.id = a.vendor_id AND v.kind = 'inventory'
      WHERE a.sku = ANY($1::text[]) AND a.item_id IS NOT NULL`,
    [itemNumbers]
  )).rows;
  // keep first match per sku
  const skuToItemId = new Map<string, string>();
  for (const r of aliasRows) if (!skuToItemId.has(r.sku)) skuToItemId.set(r.sku, r.item_id);

  let inserted = 0;
  let skipped = 0;
  let linked = 0;

  // Insert in batches of 500
  const BATCH = 500;
  for (let i = 0; i < lines.length; i += BATCH) {
    const batch = lines.slice(i, i + BATCH);
    for (const l of batch) {
      const itemId = skuToItemId.get(l.item_number) ?? null;
      // L.109.2: source_row_ordinal is the row's 1-based position in the source file (the new unique key column);
      // the migration 202617760100 drops the old (sales_order, item_number, ship_date, unit_price_cents, qty)
      // constraint and adds UNIQUE (import_id, source_row_ordinal) so every row in the same file is unique.
      const r = await c.query(
        `INSERT INTO perfume.hk_sales_lines
           (import_id, source_row_ordinal, sales_order, ship_date, site, warehouse, item_number, description, category,
            unit_price_cents, qty, net_cents, cost_cents, item_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [importId, l.source_row_ordinal, l.sales_order, l.ship_date, l.site, l.warehouse,
         l.item_number, l.description, l.category, l.unit_price_cents, l.qty, l.net_cents,
         l.cost_cents, itemId]
      );
      if (r.rowCount === 0) skipped++;
      else { inserted++; if (itemId) linked++; }
    }
  }

  return { import_id: importId, inserted, skipped_duplicate: skipped, linked, date_min: dateMinStr, date_max: dateMaxStr };
}
