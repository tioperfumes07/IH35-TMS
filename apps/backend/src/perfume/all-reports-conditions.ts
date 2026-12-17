/**
 * L.159 (owner 12-12 14:35 CT): "the app is supposed to be able to produce these reports on excel … all these reports in one excel
 * tab by tab etc with all the conditions selected". One query schema for the all-reports workbook: which tabs, and the SAME
 * conditions as the price desk (Kind / Gender / Brand / Size / search / My list / competitors / margin %), evaluated with the desk's
 * own filterFacets + searchRows so a pick means the same thing on screen and in the file.
 */
import ExcelJS from "exceljs";
import type pg from "pg";
import { z } from "zod";
import { filterFacets, searchRows, splitPicks, type FacetPicks, type GridRow } from "./desk.service.js";
import { categoryOf } from "./normalize.js";

export const ALL_REPORT_TABS = [
  ["laredo", "Laredo 008 stock"], ["house", "By house and brand"], ["buy", "Purchase · compare vendors"], ["trade", "Trading · sell to my vendors"],
  ["wholesale", "Wholesale · vs competition"], ["analysis", "List analysis"], ["summary", "Summary"], ["perfumes", "Perfumes & body"],
  ["accessories", "Accessories & other"], ["novdec", "Nov vs Dec 008 Laredo"], ["novdecsum", "Nov vs Dec summary"],
  ["invstatus", "Inventory status"], ["pricebook", "Price book"], ["tiers", "Vendor tiers"], ["families", "Families"],
  ["salesitem", "Sales by item"], ["salesmonth", "Sales by month"], ["saleswarehouse", "Sales by warehouse"],
  ["mylist", "My list"], ["onhandchange", "On hand change"], ["aging90", "Aging over 90 Nov vs now"],
] as const;
export type AllReportTab = (typeof ALL_REPORT_TABS)[number][0];
const TAB_KEYS = ALL_REPORT_TABS.map(([k]) => k) as [AllReportTab, ...AllReportTab[]];

const csv = z.string().max(8000).optional().transform((v) => (v ? splitPicks(v) : []));
export const allReportsQuery = z.object({
  tabs: z.string().max(400).optional().transform((v) => (v ? splitPicks(v) : [])).pipe(z.array(z.enum(TAB_KEYS))),
  category: csv, gender: csv, brand: csv, size: csv,
  q: z.string().max(200).default(""),
  mine: z.enum(["offer", "inventory", "need"]).optional(),
  comps: z.string().max(2000).optional().transform((v) => (v ? splitPicks(v) : [])).pipe(z.array(z.string().uuid())),
  target_pct: z.coerce.number().min(0).max(90).optional(),
});
export type AllReportsOptions = z.infer<typeof allReportsQuery>;
export const NO_CONDITIONS: AllReportsOptions = { tabs: [], category: [], gender: [], brand: [], size: [], q: "", comps: [] };

export const wantTab = (o: AllReportsOptions, k: AllReportTab) => o.tabs.length === 0 || o.tabs.includes(k);
export const picksOf = (o: AllReportsOptions): FacetPicks => ({ category: o.category, gender: o.gender, brand: o.brand, size: o.size });
export const hasItemConditions = (o: AllReportsOptions) =>
  o.category.length + o.gender.length + o.brand.length + o.size.length > 0 || o.q.trim() !== "";

/** An item as the desk's filters see it (category = categoryOf(gender, flags), the same words as the desk's Kind filter). */
export type ItemFacts = { brand: string | null; gender: string | null; flags: string[] | null; size_ml: number | null; display_name: string; item_number: string; upc?: string | null };
export function asGridRow(f: ItemFacts): GridRow {
  return { brand: f.brand ?? "", gender: f.gender || "—", category: categoryOf(f.gender, f.flags), size_ml: f.size_ml == null ? null : Number(f.size_ml),
    name: f.display_name, display_name: f.display_name, code: f.item_number, sku: f.item_number, upcs: f.upc ?? "" } as unknown as GridRow;
}
/** True when the item passes the owner's item conditions (no conditions = everything passes). */
export function keepItem(o: AllReportsOptions, f: ItemFacts): boolean {
  if (!hasItemConditions(o)) return true;
  let rows = filterFacets([asGridRow(f)], picksOf(o));
  if (o.q.trim()) rows = searchRows(rows, o.q);
  return rows.length > 0;
}

/** HK item number → its app item (any non-voided report), so the HK-history tabs (Nov vs Dec, Sales) honour the same conditions. */
export async function hkNumberFacts(c: pg.PoolClient): Promise<Map<string, ItemFacts>> {
  const r = (await c.query<{ item_number: string; brand: string | null; gender: string | null; flags: string[] | null; size_ml: number | null; display_name: string }>(
    `SELECT DISTINCT ON (l.item_number) l.item_number, i.brand, i.gender, i.flags, i.size_ml::float8 AS size_ml, i.display_name
       FROM perfume.inventory_snapshot_lines l JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.voided_at IS NULL
       JOIN perfume.items i ON i.id = l.item_id
      ORDER BY l.item_number, s.as_of DESC`)).rows;
  return new Map(r.map((x) => [x.item_number, { ...x, item_number: x.item_number }]));
}

/** First tab: what was selected, so the file always says how it was filtered. */
export function addConditionsSheet(wb: ExcelJS.Workbook, o: AllReportsOptions, notes: string[]) {
  const ws = wb.addWorksheet("Conditions");
  ws.addRow(["TIO Perfumes — all reports"]).font = { bold: true, size: 13 };
  ws.addRow(["Built", new Date().toLocaleString("en-US", { timeZone: "America/Chicago" }) + " CT"]);
  ws.addRow([]);
  const line = (k: string, v: string[] | string | undefined) => ws.addRow([k, Array.isArray(v) ? (v.length ? v.join(", ") : "All") : (v || "All")]);
  line("Tabs", o.tabs.length ? ALL_REPORT_TABS.filter(([k]) => o.tabs.includes(k)).map(([, n]) => n) : "All");
  line("Kind", o.category); line("Gender", o.gender.map((g) => ({ M: "Men", W: "Women", U: "Unisex" } as Record<string, string>)[g] ?? g));
  line("Brand", o.brand); line("Size ml", o.size); line("Search", o.q.trim() || undefined);
  line("My list", o.mine === "offer" ? "My offer list" : o.mine === "inventory" ? "My inventory" : o.mine === "need" ? "Need to buy" : undefined);
  line("Competitors (Wholesale)", o.comps.length ? `${o.comps.length} picked` : undefined);
  line("Margin % (desk tabs)", o.target_pct != null ? `${o.target_pct}%` : "Saved rules");
  ws.addRow([]);
  for (const n of notes) ws.addRow([n]);
  ws.getColumn(1).width = 26; ws.getColumn(2).width = 80;
  for (let r = 4; r <= 12; r++) ws.getRow(r).getCell(1).font = { bold: true };
}
