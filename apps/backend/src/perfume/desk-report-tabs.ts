/**
 * L.155 (owner 12-12 14:04 CT): "on another tab i wanted the other reports with all the relevant data, the purchase compare
 * vendors, trading sell to my vendors, wholesale vs competition, list analysis. etc."
 *
 * Each desk report goes into the on-hand workbook built by the SAME code that the desk's own Excel export uses
 * (buildGrid → getOrBuildView → exportColumnsWithInputs → exportWorkbook), so the tab shows exactly what the app computes.
 * Columns: the desk's full default set for that tab (the screen opens trimmed to fit 1440 px — the file is not limited by
 * width). Rows: the items on my offer list or in stock (all sites) — not the ~34,000-item catalogue. List analysis = my lines.
 */
import ExcelJS from "exceljs";
import type pg from "pg";
import { buildGrid, deskListRows, exportColumnsWithInputs, exportWorkbook, filterFacets, getOrBuildView, withUpcColumns, type GridView } from "./desk.service.js";
import { picksOf, wantTab, type AllReportsOptions, NO_CONDITIONS } from "./all-reports-conditions.js";

export const DESK_REPORT_TABS: ReadonlyArray<readonly [GridView, string]> = [
  ["buy", "Purchase · compare vendors"],
  ["trade", "Trading · sell to my vendors"],
  ["wholesale", "Wholesale · vs competition"],
  ["analysis", "List analysis"],
];

const ITEM = ["brand", "name", "size_ml", "conc", "category", "upc"];
const MY_PRICE_SET = ["my_offer_price", "my_last_cost", "my_avg_cost", "offer_margin_pct", "offer_markup_pct", "offer_margin_avg_pct", "offer_markup_avg_pct"];
const SUG = ["sug_cash", "sug_credit", "sug_rule", "sug_reason"];
const ANALYSIS_MATCH_EXTRAS = new Set(["a:c_brand", "a:c_vendor", "a:match"]);

/** The desk's full default columns per tab (PerfumeDeskPage defaultVisible, before the 1440-px fit), for the workbook. */
export function workbookColumn(view: GridView, key: string): boolean {
  if (view === "analysis") return key.startsWith("a:") && !ANALYSIS_MATCH_EXTRAS.has(key);
  const base = ITEM.includes(key) || SUG.includes(key) || key === "margin_group" || key === "margin_pct";
  if (view === "buy") return base || MY_PRICE_SET.includes(key) || ["low_buy_price", "buy_margin_pct", "buy_markup_pct", "target_price_margin", "best_vendor",
    "my_purchase_date", "my_qty_purchased", "my_qty_sold", "my_qty", "loc:008"].includes(key) || /^v:.*:(price|net)$/.test(key);
  if (view === "trade") return base || MY_PRICE_SET.includes(key) || ["target_price_margin", "landed_likely", "my_qty", "loc:008"].includes(key)
    || /^t:.*:(list|earn|cost)$/.test(key) || /^trade_(low|high|profit)/.test(key);
  if (view === "wholesale") return base || ["my_offer_desc", "my_offer_price", "offer_margin_pct", "my_last_cost", "my_avg_cost", "loc:008"].includes(key)
    || /^s:.*:(price|real|diff|pct|action)$/.test(key);
  return base;
}

/** Copies the export's data sheet (values, formulas, styles, merges, widths, frozen panes, filter) into `wb` as `name`. */
/** L.160 (owner 12-17 13:44 ET "if someone is cheaper than my cost i need that in yellow"): on the Purchase tab, a vendor's
 *  List price + Cushion cells turn yellow where its selling price (list − cushion) is below My avg cost. Returns the cells marked. */
export function markBelowMyCost(ws: ExcelJS.Worksheet, headerRow = 2): number {
  const heads: string[] = [];
  ws.getRow(headerRow).eachCell({ includeEmpty: true }, (cell, cn) => { heads[cn] = String(cell.value ?? ""); });
  const avgCol = heads.indexOf("My avg cost");
  if (avgCol < 1) return 0;
  const pairs = heads.map((h, cn) => (h === "List price" && heads[cn + 1] === "Cushion" ? cn : -1)).filter((cn) => cn > 0);
  const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  let marked = 0;
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const avg = num(row.getCell(avgCol).value);
    if (avg == null || avg <= 0) continue;
    for (const cn of pairs) {
      const p = num(row.getCell(cn).value); if (p == null) continue;
      if (p - (num(row.getCell(cn + 1).value) ?? 0) < avg) {
        for (const k of [cn, cn + 1]) row.getCell(k).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
        marked++;
      }
    }
  }
  return marked;
}

async function copyFirstSheet(wb: ExcelJS.Workbook, buf: Buffer, name: string): Promise<{ rows: number }> {
  const src = new ExcelJS.Workbook();
  await src.xlsx.load(buf as never);
  const s = src.worksheets[0]!;
  const d = wb.addWorksheet(name.slice(0, 31));
  s.columns?.forEach((col, i) => { if (col.width) d.getColumn(i + 1).width = col.width; });
  s.eachRow({ includeEmpty: true }, (row, rn) => {
    const out = d.getRow(rn);
    if (row.height) out.height = row.height;
    row.eachCell({ includeEmpty: true }, (cell, cn) => {
      const o = out.getCell(cn);
      const cv = cell.value;
      // ExcelJS drops result:0 from cell.value on round-trip read; read cell.result directly so
      // zero-result formula cells (a:margin/a:markup with no last cost) keep their cached value.
      if (cv !== null && typeof cv === "object" && "formula" in (cv as object)) {
        o.value = { formula: (cv as ExcelJS.CellFormulaValue).formula, result: cell.result };
      } else {
        o.value = cv;
      }
      o.style = JSON.parse(JSON.stringify(cell.style ?? {}));
    });
  });
  for (const m of (s.model as { merges?: string[] }).merges ?? []) d.mergeCells(m);
  d.views = s.views;
  if (s.autoFilter) d.autoFilter = s.autoFilter;
  return { rows: s.rowCount };
}

export async function addDeskReportTabs(wb: ExcelJS.Workbook, c: pg.PoolClient, o: AllReportsOptions = NO_CONDITIONS): Promise<Array<{ tab: string; rows: number }>> {
  const views = DESK_REPORT_TABS.filter(([view]) => wantTab(o, view as "buy" | "trade" | "wholesale" | "analysis"));
  if (!views.length) return [];
  // L.159: the desk's own conditions — margin %, My list, competitors, Kind / Gender / Brand / Size, search.
  const g = await buildGrid(c, { targetPct: o.target_pct ?? null });
  const out: Array<{ tab: string; rows: number }> = [];
  for (const [view, name] of views) {
    const vp = getOrBuildView(g, view, o.mine, undefined, "asc", "mine", "all", o.comps.length ? o.comps : null);
    const base = view === "analysis" || o.mine ? vp.sorted
      : vp.sorted.filter((r) => r.my_offer_price != null || Number(r.my_qty ?? 0) > 0 || Number(r["loc:008"] ?? 0) > 0);
    const rows = filterFacets(o.q.trim() ? deskListRows(base, o.q) : base, picksOf(o));
    const shown = g.cols.filter((col) => workbookColumn(view, col.key));
    const { cols, added } = exportColumnsWithInputs(view === "analysis" ? shown : withUpcColumns(shown), g.cols);
    const buf = await exportWorkbook(cols, rows, g.rules, name, added);
    await copyFirstSheet(wb, buf, name);
    if (view === "buy") markBelowMyCost(wb.getWorksheet(name.slice(0, 31))!);
    out.push({ tab: name, rows: rows.length });
  }
  return out;
}
