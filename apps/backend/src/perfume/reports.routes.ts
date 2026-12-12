/**
 * PERFUME inquiry + report routes (LEAD ROUND L.20 items 2, 4, 5, 6). Owner-only, read only, each list with its Excel (the price book
 * also as a PDF). See reports.service.ts for what each one reads.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import ExcelJS from "exceljs";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "./desk.routes.js";
import { familyReport, inventoryStatus, itemInquiry, priceBook, priceBookQuery, reportFilter, ReportInvalid, ReportNotFound, tierQuery, vendorPriceTiers } from "./reports.service.js";
import { testersPricingExport, GROUP_COLORS } from "./testers-pricing.service.js";
import { buildAllReportsWorkbook } from "./all-reports.service.js";
import { allReportsQuery } from "./all-reports-conditions.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}
const RL_READ = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_FILE = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } } as const;
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MONEY = '"$"#,##0.00';
const dollars = (c: number | null | undefined) => (c == null ? "" : Number(c) / 100);
function fail(reply: FastifyReply, e: unknown) {
  if (e instanceof ReportNotFound) return reply.code(404).send({ error: "not_found" });
  if (e instanceof ReportInvalid) return reply.code(400).send({ error: "invalid", message: e.message });
  throw e;
}
/** One sheet: Arial, bold header, money columns formatted, a bold totals row at the bottom (CONTROL lists end with totals). */
async function workbook(title: string, cols: Array<{ header: string; width: number; money?: boolean }>, rows: unknown[][], totals: unknown[]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.slice(0, 31));
  ws.columns = cols.map((c) => ({ header: c.header, width: c.width }));
  for (const r of rows) ws.addRow(r);
  const t = ws.addRow(totals);
  t.font = { bold: true, name: "Arial" };
  cols.forEach((c, i) => { if (c.money) ws.getColumn(i + 1).numFmt = MONEY; });
  ws.getRow(1).font = { bold: true, name: "Arial" };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const send = (reply: FastifyReply, buf: Buffer, name: string, type = XLSX) =>
  reply.header("Content-Type", type).header("Content-Disposition", `attachment; filename="${name.replace(/[^\w .-]+/g, "")}"`).send(buf);
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
const usd = (c: number | null | undefined) => (c == null ? "—" : `$${(Number(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

export async function registerPerfumeReportRoutes(app: FastifyInstance) {
  // 2. Items inquiry — one read-only item card.
  app.get("/api/v1/perfume/reports/item-inquiry/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => itemInquiry(c, id.data)); } catch (e) { return fail(reply, e); }
  });

  // 5. Inventory status.
  app.get("/api/v1/perfume/reports/inventory-status", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = reportFilter.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query", details: q.error.flatten() });
    return withCurrentUser(uid, (c) => inventoryStatus(c, q.data));
  });
  app.get("/api/v1/perfume/reports/inventory-status/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = reportFilter.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    const r = await withCurrentUser(uid, (c) => inventoryStatus(c, q.data));
    const buf = await workbook("Inventory status",
      [{ header: "TIO code", width: 14 }, { header: "POS code", width: 12 }, { header: "Item", width: 56 }, { header: "Family", width: 24 }, { header: "On hand", width: 10 },
        { header: "Avg cost", width: 12, money: true }, { header: "Value", width: 14, money: true }],
      r.rows.map((x) => [x.tio_code ?? "", x.pos_code ?? "", x.display_name, x.family ?? "", x.on_hand, dollars(x.avg_cost_cents), dollars(x.value_cents)]),
      ["", "", `Total — ${r.total.items.toLocaleString("en-US")} items${r.truncated ? ` (first ${r.rows.length.toLocaleString("en-US")} listed)` : ""}`, "", r.total.on_hand, "", dollars(r.total.value_cents)]);
    return send(reply, buf, "TIO inventory status.xlsx");
  });

  // 4. Price book — screen, Excel and PDF.
  app.get("/api/v1/perfume/reports/price-book", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = priceBookQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query", details: q.error.flatten() });
    try { return await withCurrentUser(uid, (c) => priceBook(c, q.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/reports/price-book/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = priceBookQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    let r; try { r = await withCurrentUser(uid, (c) => priceBook(c, q.data)); } catch (e) { return fail(reply, e); }
    const buf = await workbook(`Price book ${r.level.name}`,
      [{ header: "TIO code", width: 14 }, { header: "POS code", width: 12 }, { header: "UPC", width: 16 }, { header: "Item", width: 56 }, { header: "Family", width: 24 },
        { header: "On hand", width: 10 }, { header: `${r.level.name} price`, width: 14, money: true }, { header: "Special price", width: 13, money: true }, { header: "Minimum price", width: 13, money: true }],
      r.rows.map((x) => [x.tio_code ?? "", x.pos_code ?? "", x.upc ?? "", x.display_name, x.family ?? "", x.on_hand, dollars(x.price_cents), dollars(x.special_price_cents), dollars(x.min_price_cents)]),
      ["", "", "", `Total — ${r.total.items.toLocaleString("en-US")} items, ${r.total.priced.toLocaleString("en-US")} priced${r.truncated ? ` (first ${r.rows.length.toLocaleString("en-US")} listed)` : ""}`, "", "", "", "", ""]);
    return send(reply, buf, `TIO price book ${r.level.name}.xlsx`);
  });
  app.get("/api/v1/perfume/reports/price-book/export.pdf", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = priceBookQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    let r; try { r = await withCurrentUser(uid, (c) => priceBook(c, q.data)); } catch (e) { return fail(reply, e); }
    const body = r.rows.map((x) => `<tr><td>${esc(x.tio_code ?? "")}</td><td>${esc(x.upc ?? "")}</td><td>${esc(x.display_name)}</td><td>${esc(x.family ?? "")}</td>
      <td class="n">${x.on_hand.toLocaleString("en-US")}</td><td class="n">${usd(x.price_cents)}</td><td class="n">${x.special_price_cents == null ? "" : usd(x.special_price_cents)}</td></tr>`).join("");
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      body{font-family:Arial,Helvetica,sans-serif;font-size:9px;color:#1F2A44;margin:24px}h1{font-size:15px;margin:0 0 2px}.sub{color:#5B6B82;margin-bottom:10px}
      table{width:100%;border-collapse:collapse}th{background:#EEF2F6;text-align:left;border-bottom:1px solid #C6D1DC;padding:4px}td{border-bottom:1px solid #E5EAF0;padding:3px 4px}
      .n{text-align:right;font-variant-numeric:tabular-nums}tfoot td{font-weight:bold;border-top:1px solid #1F2A44}</style></head><body>
      <h1>TIO Perfumes — Price book · ${esc(r.level.name)}</h1><div class="sub">${esc(new Date().toLocaleDateString("en-US", { timeZone: "America/Chicago" }))}</div>
      <table><thead><tr><th>TIO code</th><th>UPC</th><th>Item</th><th>Family</th><th class="n">On hand</th><th class="n">${esc(r.level.name)}</th><th class="n">Special</th></tr></thead>
      <tbody>${body}</tbody><tfoot><tr><td colspan="7">${r.total.items.toLocaleString("en-US")} items · ${r.total.priced.toLocaleString("en-US")} priced${r.truncated ? ` · first ${r.rows.length.toLocaleString("en-US")} listed` : ""}</td></tr></tfoot></table></body></html>`;
    const { default: puppeteer } = await import("puppeteer");
    const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: "load" });
      const pdf = await page.pdf({ format: "Letter", printBackground: true, margin: { top: "0.4in", bottom: "0.4in", left: "0.3in", right: "0.3in" } });
      return send(reply, Buffer.from(pdf), `TIO price book ${r.level.name}.pdf`, "application/pdf");
    } finally { await browser.close(); }
  });

  // Vendor price tiers (owner 2026-11-27 15:40 CT): who lists high, medium, low on the items they have in common.
  app.get("/api/v1/perfume/reports/vendor-tiers", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = tierQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query", details: q.error.flatten() });
    return withCurrentUser(uid, (c) => vendorPriceTiers(c, q.data));
  });
  app.get("/api/v1/perfume/reports/vendor-tiers/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = tierQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    const r = await withCurrentUser(uid, (c) => vendorPriceTiers(c, q.data));
    const buf = await workbook("Vendor price tiers",
      [{ header: "Vendor", width: 46 }, { header: "Tier", width: 14 }, { header: "Price index % (100 = median)", width: 16 }, { header: "Items compared", width: 12 },
        { header: "Cheapest on %", width: 12 }, { header: "Most expensive on %", width: 14 }],
      r.rows.map((x) => [x.vendor, x.tier, x.index_pct ?? "", x.items_compared, x.cheapest_pct ?? "", x.priciest_pct ?? ""]),
      [`Total — ${r.total.vendors} vendors: ${r.total.low} low, ${r.total.medium} medium, ${r.total.high} high, ${r.total.too_few} too few items`, "", "", "", "", ""]);
    return send(reply, buf, "TIO vendor price tiers.xlsx");
  });

  // Round 100.2 AMENDED 2 — Testers pricing export.
  app.get("/api/v1/perfume/reports/testers-pricing/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const r = await withCurrentUser(uid, (c) => testersPricingExport(c));
    const buf = await (async () => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Testers 008");
      // Two header rows: group band + column name. Group bands colored per GROUP_COLORS.
      type ColDef = { group: keyof typeof GROUP_COLORS; header: string; width: number; money?: boolean; pct?: boolean };
      const cols: ColDef[] = [
        { group: "THIS_TESTER", header: "Section", width: 16 },
        { group: "THIS_TESTER", header: "Brand", width: 22 },
        { group: "THIS_TESTER", header: "Tester description", width: 50 },
        { group: "THIS_TESTER", header: "Size ml", width: 8 },
        { group: "THIS_TESTER", header: "Type", width: 7 },
        { group: "THIS_TESTER", header: "Gender", width: 7 },
        { group: "THIS_TESTER", header: "Tester item #", width: 14 },
        { group: "THIS_TESTER", header: "Tester UPC", width: 15 },
        { group: "THIS_TESTER", header: "Qty 008", width: 9 },
        { group: "THIS_TESTER", header: "Aging days", width: 10 },
        { group: "THIS_TESTER", header: "Last received", width: 13 },
        { group: "THIS_TESTER", header: "HK last cost", width: 11, money: true },
        { group: "THIS_TESTER", header: "Avg cost", width: 11, money: true },
        { group: "TESTER_PRICES", header: "Our list price", width: 12, money: true },
        { group: "TESTER_PRICES", header: "Margin at our list", width: 12, pct: true },
        { group: "TESTER_PRICES", header: "HK Price 10", width: 11, money: true },
        { group: "TESTER_PRICES", header: "Margin at Price 10", width: 12, pct: true },
        { group: "SOLD_AT", header: "Sold at (last sale, Ricardo 10/01-11/22; $0.01=only free)", width: 14, money: true },
        { group: "SOLD_AT", header: "Margin at sold", width: 11, pct: true },
        { group: "LAREDO", header: "Esperanza", width: 11, money: true },
        { group: "LAREDO", header: "Sonia", width: 10, money: true },
        { group: "LAREDO", header: "Broadway", width: 10, money: true },
        { group: "LAREDO", header: "Lowest Laredo (match)", width: 13, money: true },
        { group: "LAREDO", header: "Lowest Laredo is", width: 14 },
        { group: "LAREDO", header: "Margin at match", width: 12, pct: true },
        { group: "LAREDO", header: "Omni", width: 10, money: true },
        { group: "VENDORS", header: "Lowest vendor price", width: 13, money: true },
        { group: "VENDORS", header: "Margin at vendor 1", width: 12, pct: true },
        { group: "VENDORS", header: "Lowest vendor", width: 24 },
        { group: "VENDORS", header: "2nd vendor price", width: 12, money: true },
        { group: "VENDORS", header: "Margin at vendor 2", width: 12, pct: true },
        { group: "VENDORS", header: "2nd vendor", width: 24 },
        { group: "VENDORS", header: "# vendors", width: 9 },
        { group: "SUGGESTED", header: "Suggested cash", width: 14, money: true },
        { group: "SUGGESTED", header: "Margin at suggested", width: 14, pct: true },
        { group: "SUGGESTED", header: "Suggested credit", width: 14, money: true },
        { group: "SUGGESTED", header: "How suggested", width: 24 },
        { group: "SUGGESTED", header: "Confidence", width: 10 },
        { group: "SUGGESTED", header: "Engine flags", width: 20 },
        { group: "REGULAR", header: "Regular section", width: 14 },
        { group: "REGULAR", header: "Regular item #", width: 14 },
        { group: "REGULAR", header: "Regular description", width: 44 },
        { group: "REGULAR", header: "Regular UPC", width: 14 },
        { group: "REGULAR", header: "Regular qty 008", width: 12 },
        { group: "REGULAR", header: "Regular avg cost", width: 13, money: true },
        { group: "REGULAR", header: "Regular price", width: 12, money: true },
        { group: "REGULAR", header: "Regular price from", width: 12 },
        { group: "REGULAR", header: "Regular × 70%", width: 12, money: true },
        { group: "REGULAR", header: "Regular × 75%", width: 12, money: true },
      ];
      ws.columns = cols.map((c) => ({ width: c.width }));
      // Row 1: group bands
      const bandRow = ws.addRow(cols.map((c) => c.group.replace(/_/g, " ")));
      // Row 2: column headers
      const hdrRow = ws.addRow(cols.map((c) => c.header));
      // Apply colors + styles to rows 1 and 2
      cols.forEach((c, i) => {
        const col = i + 1;
        const fill: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: GROUP_COLORS[c.group] } };
        const b1 = bandRow.getCell(col); b1.fill = fill; b1.font = { bold: true, name: "Arial", size: 9 };
        b1.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        const b2 = hdrRow.getCell(col); b2.fill = fill; b2.font = { bold: true, name: "Arial", size: 9 };
        b2.alignment = { horizontal: "center", vertical: "top", wrapText: true };
        if (c.money) ws.getColumn(col).numFmt = MONEY;
        if (c.pct) ws.getColumn(col).numFmt = "0.00%";
      });
      // Merge band cells for same-group runs
      let gs = 0;
      for (let i = 1; i <= cols.length; i++) {
        if (i === cols.length || cols[i]!.group !== cols[gs]!.group) {
          if (i - gs > 1) ws.mergeCells(1, gs + 1, 1, i);
          gs = i;
        }
      }
      bandRow.height = 20; hdrRow.height = 36;
      ws.views = [{ state: "frozen", ySplit: 2 }];
      ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: cols.length } };

      // Data rows
      let dataRowIdx = 3;
      for (const row of r.rows) {
        const ourCents = row.our_list_cents;
        const laredoPrices = [row.comp["Esperanza"], row.comp["Sonia"], row.comp["Broadway"]].filter((x): x is number => x != null && x > 0);
        const hasLaredoCheaper = laredoPrices.some((p) => ourCents != null && p < ourCents);
        const cheapestOfAll = ourCents != null
          ? Math.min(ourCents, ...laredoPrices)
          : (laredoPrices.length ? Math.min(...laredoPrices) : null);

        const dr = ws.addRow([
          row.section ?? "", row.brand, row.display_name, row.size_ml ?? "", row.conc, row.gender,
          row.hk_code ?? "", row.upc ?? "", row.qty_008 ?? 0,
          row.aging_days ?? "", row.last_received ?? "",
          dollars(row.hk_last_cost_cents), dollars(row.hk_avg_cost_cents),
          dollars(row.our_list_cents), row.margin_our_list ?? "",
          dollars(row.hk_price10_cents), row.margin_price10 ?? "",
          dollars(row.sold_at_cents), row.margin_sold ?? "",
          dollars(row.comp["Esperanza"] ?? null), dollars(row.comp["Sonia"] ?? null), dollars(row.comp["Broadway"] ?? null),
          dollars(row.lowest_laredo_cents), row.lowest_laredo_name ?? "", row.margin_match ?? "",
          dollars(row.comp["Omni"] ?? null),
          dollars(row.vendor1_cents), row.margin_vendor1 ?? "", row.vendor1_name ?? "",
          dollars(row.vendor2_cents), row.margin_vendor2 ?? "", row.vendor2_name ?? "",
          row.n_vendors ?? "",
          dollars(row.suggested_cash_cents), row.margin_suggested ?? "", dollars(row.suggested_credit_cents),
          row.how_suggested, row.confidence, row.engine_flags.join(", "),
          row.regular_section ?? "", row.regular_hk_code ?? "", row.regular_display_name ?? "",
          row.regular_upc ?? "", row.regular_qty_008 ?? "", dollars(row.regular_avg_cost_cents),
          dollars(row.regular_our_cents), row.regular_price_from ?? "",
          dollars(row.regular_times_70), dollars(row.regular_times_75),
        ]);
        // Green fill = cheapest cell of Esperanza/Sonia/Broadway/our list
        const priceColIdxMap: Array<[number, number | null]> = [
          [14, row.our_list_cents],
          [20, row.comp["Esperanza"] ?? null],
          [21, row.comp["Sonia"] ?? null],
          [22, row.comp["Broadway"] ?? null],
        ];
        if (cheapestOfAll != null) {
          for (const [colNum, cents] of priceColIdxMap) {
            if (cents != null && cents === cheapestOfAll) {
              dr.getCell(colNum).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF92d050" } };
            }
          }
        }
        // Red fill on our list price when any Laredo is cheaper (overrides green)
        if (hasLaredoCheaper && row.our_list_cents != null) {
          dr.getCell(14).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFff0000" } };
        }
        // Orange fill on suggested cash (col 34) when STOPPED AT COST
        if (row.engine_flags.some((f) => f.startsWith("STOPPED AT COST"))) {
          dr.getCell(34).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFED7D31" } };
        }
        // Yellow fill on suggested cash (col 34) when LAREDO HIGHER — not raising
        if (row.engine_flags.some((f) => f.includes("LAREDO HIGHER"))) {
          dr.getCell(34).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
        }
        // Red text on negative margin cells (col 35 = margin at suggested)
        for (const colNum of [15, 17, 19, 25, 28, 31, 35]) {
          const cell = dr.getCell(colNum);
          const v = typeof cell.value === "number" ? cell.value : null;
          if (v != null && v < 0) cell.font = { color: { argb: "FFff0000" }, name: "Arial", size: 9 };
        }
        dataRowIdx++;
      }

      // Totals row
      ws.addRow([
        `${r.total} rows · sold: ${r.with_sold} · priced: ${r.with_priced} · NEEDS PRICE: ${r.needs_price} · vendor-1: ${r.with_vendor_1} · vendor-2: ${r.with_vendor_2}`,
        ...Array(cols.length - 1).fill(""),
      ]).font = { bold: true, name: "Arial" };

      return Buffer.from(await wb.xlsx.writeBuffer());
    })();
    const asOf = r.snapshot_as_of ? new Date(r.snapshot_as_of).toISOString().slice(0, 10) : "export";
    return send(reply, buf, `TIO testers pricing ${asOf}.xlsx`);
  });

  // All-reports workbook (ROUND 100.1 — 2026-12-10): 7-tab Excel, every number from live engines, read-only.
  app.get("/api/v1/perfume/reports/all-reports/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = allReportsQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query", details: q.error.issues.slice(0, 3) });
    const buf = await withCurrentUser(uid, (c) => buildAllReportsWorkbook(c, q.data));
    return send(reply, buf, "TIO all-reports.xlsx");
  });

  // 6. Product family report.
  const famQ = z.object({ active_only: reportFilter.shape.active_only });
  app.get("/api/v1/perfume/reports/families", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = famQ.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, (c) => familyReport(c, q.data));
  });
  app.get("/api/v1/perfume/reports/families/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = famQ.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    const r = await withCurrentUser(uid, (c) => familyReport(c, q.data));
    const buf = await workbook("Product families",
      [{ header: "Family", width: 34 }, { header: "Brand", width: 22 }, { header: "Items", width: 9 }, { header: "Items on hand", width: 13 }, { header: "Units on hand", width: 13 },
        { header: "Value", width: 14, money: true }],
      r.rows.map((x) => [x.family, x.brand ?? "", x.items, x.items_on_hand, x.on_hand, dollars(x.value_cents)]),
      [`Total — ${r.total.families.toLocaleString("en-US")} families`, "", r.total.items, r.total.items_on_hand, r.total.on_hand, dollars(r.total.value_cents)]);
    return send(reply, buf, "TIO product families.xlsx");
  });
}
