/**
 * L.158 (owner 2026-12-14 16:42 CT): "the app should export all reports with the appropriate data … in exports have selector so
 * that it can automatically create the reports i requested in excel include each one in each tab". Three tabs of the
 * all-reports workbook, each read live from the app (no file on a desktop):
 *  - My list: the ONE list of mine in use — cost side (avg cost, stock) and price side (cash, credit) per item, margin and
 *    markup as live formulas on the cost, Price 10, last received and aging from the HK report in use, flags.
 *  - On hand change: the HK report in use against the one before it, per HK item number (pieces all / 008, cost, Price 10).
 *  - Aging >90 Nov vs now: HK's November aging report (pieces over 90 days) against the report in use, warehouses 008 + 011,
 *    fragrance (group 03), with the reason each item moved (sold out, received again, no received date).
 */
import type ExcelJS from "exceljs";
import type pg from "pg";
import { wantTab, type AllReportsOptions } from "./all-reports-conditions.js";

const MONEY = '"$"#,##0.00';
const PCT = "0.0%";
const HEAD = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF1F2A44" } };
const RED = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFC7CE" } };
const YEL = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FFFFF2CC" } };
const d = (c: unknown) => (c == null || c === "" ? null : Number(c) / 100);
const n = (v: unknown) => (v == null || v === "" ? null : Number(v));

function sheet(wb: ExcelJS.Workbook, name: string, title: string, cols: Array<[string, number, string?]>): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name);
  ws.getRow(1).values = [title];
  ws.getRow(1).font = { bold: true, size: 12 };
  const h = ws.getRow(3);
  h.values = cols.map(([t]) => t);
  h.font = { bold: true, color: { argb: "FFFFFFFF" } };
  h.eachCell((c) => { c.fill = HEAD; });
  cols.forEach(([, w, fmt], i) => { const col = ws.getColumn(i + 1); col.width = w; if (fmt) col.numFmt = fmt; });
  ws.views = [{ state: "frozen", ySplit: 3, xSplit: 0 }];
  return ws;
}

export async function addMyListTabs(wb: ExcelJS.Workbook, c: pg.PoolClient, o: AllReportsOptions): Promise<void> {
  if (wantTab(o, "mylist")) await addMyList(wb, c);
  if (wantTab(o, "onhandchange")) await addOnHandChange(wb, c);
  if (wantTab(o, "aging90")) await addAging90(wb, c);
}

async function addMyList(wb: ExcelJS.Workbook, c: pg.PoolClient) {
  const r = await c.query(
    `WITH cur AS (SELECT id FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1),
     inv AS (SELECT DISTINCT ON (r.item_id) r.item_id, r.sku, r.upc, r.brand, r.description, r.price_cents AS cost, r.qty, r.qty_by_location
               FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
              WHERE v.kind = 'inventory' AND v.archived_at IS NULL AND l.is_current AND l.voided_at IS NULL AND r.item_id IS NOT NULL
              ORDER BY r.item_id, r.row_no),
     off AS (SELECT DISTINCT ON (r.item_id) r.item_id, r.sku, r.upc, r.brand, r.description, r.price_cents AS cash, r.qty,
                    COALESCE(r.raw->>'Credit price', r.raw->>'10') AS credit
               FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id
              WHERE v.kind = 'offer' AND v.archived_at IS NULL AND l.is_current AND l.voided_at IS NULL AND r.item_id IS NOT NULL
              ORDER BY r.item_id, r.row_no),
     hk AS (SELECT x.item_id, max(x.price_10_cents) AS p10, max(x.last_received_date) AS lr, max(x.aging_days) AS aging
              FROM perfume.inventory_snapshot_lines x WHERE x.snapshot_id = (SELECT id FROM cur) AND x.item_id IS NOT NULL GROUP BY 1)
     SELECT COALESCE(off.brand, inv.brand) AS brand, COALESCE(off.upc, inv.upc) AS upc, COALESCE(off.sku, inv.sku) AS sku,
            COALESCE(off.description, inv.description) AS description, i.display_name,
            COALESCE(inv.qty, off.qty) AS qty008, inv.qty_by_location, inv.cost, off.cash, off.credit, hk.p10, hk.lr, hk.aging
       FROM inv FULL JOIN off USING (item_id) JOIN perfume.items i ON i.id = COALESCE(inv.item_id, off.item_id)
       LEFT JOIN hk ON hk.item_id = COALESCE(inv.item_id, off.item_id)
      ORDER BY (off.cash IS NULL), COALESCE(off.brand, inv.brand), COALESCE(off.description, inv.description)`);
  const ws = sheet(wb, "My list", "MY LIST in use — prices and costs together (margin / markup are live formulas on the avg cost)", [
    ["Brand", 16], ["UPC", 15], ["HK item", 9], ["Description", 48], ["Item in app", 44], ["Qty 008", 9], ["Qty all", 9],
    ["Avg cost", 11, MONEY], ["Cash price", 11, MONEY], ["Credit price", 11, MONEY], ["Margin %", 9, PCT], ["Markup %", 9, PCT],
    ["Price 10", 10, MONEY], ["Last received", 12], ["Aging days", 9], ["Flag", 22]]);
  for (const x of r.rows) {
    const row = ws.rowCount + 1;
    const loc = (x.qty_by_location ?? {}) as Record<string, number>;
    const all = Object.values(loc).reduce((s, v) => s + Number(v || 0), 0);
    const cost = d(x.cost), cash = d(x.cash);
    const flag = [cash != null && cost && cash < cost ? "BELOW COST" : "", cash == null && Number(x.qty008) > 0 ? "NO PRICE" : ""].filter(Boolean).join(", ");
    const added = ws.addRow([x.brand, x.upc, x.sku, x.description, x.display_name, n(x.qty008), all || null, cost, cash, n(x.credit),
      { formula: `IF(AND(ISNUMBER(I${row}),I${row}>0,ISNUMBER(H${row}),H${row}>0),(I${row}-H${row})/I${row},"")` },
      { formula: `IF(AND(ISNUMBER(I${row}),ISNUMBER(H${row}),H${row}>0),(I${row}-H${row})/H${row},"")` },
      d(x.p10), x.lr ? String(x.lr).slice(0, 10) : null, n(x.aging), flag]);
    if (flag.includes("BELOW COST")) added.getCell(11).fill = RED;
  }
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: Math.max(3, ws.rowCount), column: 16 } };
}

async function addOnHandChange(wb: ExcelJS.Workbook, c: pg.PoolClient) {
  const snaps = (await c.query<{ id: string; as_of: string; label: string }>(
    `SELECT id::text, as_of::text, label FROM perfume.inventory_snapshots WHERE voided_at IS NULL
      ORDER BY is_current DESC, as_of DESC LIMIT 2`)).rows;
  const ws = sheet(wb, "On hand change", snaps.length < 2 ? "Only one HK report — nothing to compare"
    : `HK on hand ${snaps[1]!.as_of} → ${snaps[0]!.as_of} (report in use: ${snaps[0]!.label})`, [
    ["HK item", 9], ["Product", 48], ["Status", 10], ["Pieces all before", 11], ["Pieces all now", 11], ["Change all", 10],
    ["Pieces 008 before", 11], ["Pieces 008 now", 11], ["Change 008", 10], ["Avg cost before", 11, MONEY], ["Avg cost now", 11, MONEY],
    ["Price 10 before", 11, MONEY], ["Price 10 now", 11, MONEY]]);
  if (snaps.length < 2) return;
  const r = await c.query(
    `WITH a AS (SELECT item_number, max(product_name) pn, sum(qty) q, sum(qty) FILTER (WHERE site = '008') q8, max(avg_cost_cents) c, max(price_10_cents) p
                  FROM perfume.inventory_snapshot_lines WHERE snapshot_id = $1 AND coalesce(item_group, '03') = '03' GROUP BY 1),
          b AS (SELECT item_number, max(product_name) pn, sum(qty) q, sum(qty) FILTER (WHERE site = '008') q8, max(avg_cost_cents) c, max(price_10_cents) p
                  FROM perfume.inventory_snapshot_lines WHERE snapshot_id = $2 AND coalesce(item_group, '03') = '03' GROUP BY 1)
     SELECT item_number, COALESCE(b.pn, a.pn) pn, a.q aq, b.q bq, a.q8 aq8, b.q8 bq8, a.c ac, b.c bc, a.p ap, b.p bp
       FROM a FULL JOIN b USING (item_number)
      WHERE a.q IS DISTINCT FROM b.q OR a.q8 IS DISTINCT FROM b.q8 OR NULLIF(a.c, 0) IS DISTINCT FROM NULLIF(b.c, 0) OR a.p IS DISTINCT FROM b.p
      ORDER BY abs(COALESCE(b.q8, 0) - COALESCE(a.q8, 0)) DESC, 1`, [snaps[1]!.id, snaps[0]!.id]);
  for (const x of r.rows) {
    const status = x.aq == null ? "NEW" : x.bq == null ? "GONE" : "CHANGED";
    const row = ws.rowCount + 1;
    const added = ws.addRow([x.item_number, x.pn, status, n(x.aq), n(x.bq), { formula: `IF(OR(ISNUMBER(D${row}),ISNUMBER(E${row})),N(E${row})-N(D${row}),"")` },
      n(x.aq8), n(x.bq8), { formula: `IF(OR(ISNUMBER(G${row}),ISNUMBER(H${row})),N(H${row})-N(G${row}),"")` }, d(x.ac), d(x.bc), d(x.ap), d(x.bp)]);
    if (x.ap != null && x.bp != null && x.ap !== x.bp) { added.getCell(12).fill = YEL; added.getCell(13).fill = YEL; }
  }
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: Math.max(3, ws.rowCount), column: 13 } };
}

async function addAging90(wb: ExcelJS.Workbook, c: pg.PoolClient) {
  const nov = (await c.query<{ id: string; as_of: string }>(
    `SELECT s.id::text, s.as_of::text FROM perfume.inventory_snapshots s WHERE s.voided_at IS NULL AND s.as_of < date_trunc('month', current_date)
        AND EXISTS (SELECT 1 FROM perfume.inventory_snapshot_lines x WHERE x.snapshot_id = s.id AND (x.aged_91_120_qty > 0 OR x.aged_120_qty > 0))
      ORDER BY s.as_of DESC, (SELECT count(*) FROM perfume.inventory_snapshot_lines x WHERE x.snapshot_id = s.id) ASC LIMIT 1`)).rows[0];
  const cur = (await c.query<{ id: string; as_of: string }>(
    `SELECT id::text, as_of::text FROM perfume.inventory_snapshots WHERE is_current AND voided_at IS NULL LIMIT 1`)).rows[0];
  const ws = sheet(wb, "Aging over 90 Nov vs now", !nov || !cur ? "No aging report to compare"
    : `HK aging ${nov.as_of} (pieces over 90 days) vs HK report ${cur.as_of} — warehouses 008 + 011, fragrance`, [
    ["HK item", 9], ["Product", 48], ["Difference", 56], ["Pieces Nov", 10], ["Pieces >90 Nov", 11], ["Pieces now", 10],
    ["Pieces >90 now", 11], ["Max aging days now", 11], ["Price 10 now", 11, MONEY], ["Avg cost now", 11, MONEY]]);
  if (!nov || !cur) return;
  const r = await c.query(
    `WITH n AS (SELECT item_number, max(product_name) pn, sum(qty) q, sum(aged_91_120_qty + aged_120_qty) q90 FROM perfume.inventory_snapshot_lines
                 WHERE snapshot_id = $1 AND coalesce(item_group, '03') = '03' AND site IN ('008', '011') GROUP BY 1),
          d AS (SELECT item_number, max(product_name) pn, sum(qty) q, sum(qty) FILTER (WHERE aging_days > 90) q90, max(aging_days) ag,
                       bool_or(last_received_date IS NULL) nodate, max(price_10_cents) p, max(avg_cost_cents) cst FROM perfume.inventory_snapshot_lines
                 WHERE snapshot_id = $2 AND coalesce(item_group, '03') = '03' AND site IN ('008', '011') GROUP BY 1)
     SELECT item_number, COALESCE(d.pn, n.pn) pn, n.q nq, n.q90 nq90, d.q dq, d.q90 dq90, d.ag, d.nodate, d.p, d.cst
       FROM n FULL JOIN d USING (item_number)
      WHERE COALESCE(n.q90, 0) > 0 OR COALESCE(d.q90, 0) > 0
      ORDER BY 1`, [nov.id, cur.id]);
  const why = (x: Record<string, unknown>) => {
    const was = Number(x.nq90 ?? 0) > 0, is = Number(x.dq90 ?? 0) > 0;
    if (was && is) return "Same: over 90 days in both";
    if (was) return Number(x.dq ?? 0) <= 0 ? "On Nov over-90 list · sold out / not on the report now"
      : x.nodate ? "On Nov over-90 list · still in stock · report now has no received date" : "On Nov over-90 list · still in stock · received again (aging 90 or less)";
    return x.nq == null ? "Over 90 days now · not on the Nov list" : "Over 90 days now · on the Nov list with no pieces over 90";
  };
  const rows = r.rows.map((x) => ({ x, w: why(x) })).sort((a, b) => (a.w.startsWith("Same") ? 1 : 0) - (b.w.startsWith("Same") ? 1 : 0) || a.w.localeCompare(b.w));
  for (const { x, w } of rows) ws.addRow([x.item_number, x.pn, w, n(x.nq), n(x.nq90), n(x.dq), n(x.dq90), n(x.ag), d(x.p), d(x.cst)]);
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: Math.max(3, ws.rowCount), column: 10 } };
}
