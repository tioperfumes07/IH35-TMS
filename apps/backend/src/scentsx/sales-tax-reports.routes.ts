/**
 * Routes for the ScentsX sales-tax reports (sales-tax-reports.service.ts): sales tax by store, the shipper-export register, their Excel
 * files (live SUM formulas on every total — owner law: Excel exports carry live formulas) and the shipper-export manifest PDF.
 * Owner + perfume desk only, read only.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import ExcelJS from "exceljs";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "../perfume/desk.routes.js";
import { htmlToPdf } from "../perfume/print-docs.service.js";
import { ScentsxLinkInvalid, ScentsxLinkNotFound, ScentsxNotSetUp } from "./links.service.js";
import { salesTaxByStore, shipperExportManifestHtml, shipperExportRegister, taxReportQuery } from "./sales-tax-reports.service.js";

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
const cd = (name: string) => `attachment; filename="${name.replace(/[^\w .#-]+/g, "")}"`;
function fail(reply: FastifyReply, e: unknown) {
  if (e instanceof ScentsxNotSetUp) return reply.code(409).send({ error: "scentsx_not_set_up", message: e.message });
  if (e instanceof ScentsxLinkInvalid) return reply.code(400).send({ error: "invalid", message: e.message });
  if (e instanceof ScentsxLinkNotFound) return reply.code(404).send({ error: "not_found" });
  throw e;
}

type Col = { header: string; width: number; money?: boolean; pct?: boolean; sum?: boolean };
/** One sheet: header row, data rows, then a bold totals row whose `sum` columns are live =SUM() formulas over the data rows. */
export async function sheetWithTotals(title: string, cols: Col[], rows: unknown[][], totalLabel: string) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.slice(0, 31));
  ws.columns = cols.map((c) => ({ header: c.header, width: c.width }));
  for (const r of rows) ws.addRow(r);
  const first = 2, last = rows.length + 1;
  const totals = cols.map((c, i) => {
    if (i === 0) return totalLabel;
    if (!c.sum) return "";
    const col = ws.getColumn(i + 1).letter;
    return rows.length ? { formula: `SUM(${col}${first}:${col}${last})` } : 0;
  });
  const t = ws.addRow(totals);
  t.font = { bold: true, name: "Arial" };
  cols.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    if (c.money) col.numFmt = '"$"#,##0.00;[Red]-"$"#,##0.00';
    if (c.pct) col.numFmt = '0.0000"%"';
    col.font = { name: "Arial" };
    col.alignment = { horizontal: c.money || c.pct || c.sum ? "right" : "left" };
  });
  ws.getRow(1).font = { bold: true, name: "Arial" };
  t.font = { bold: true, name: "Arial" };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function registerScentsxSalesTaxReportRoutes(app: FastifyInstance) {
  app.get("/api/v1/scentsx/sales-tax/by-store", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = taxReportQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid", issues: q.error.issues });
    try { return await withCurrentUser(uid, (c) => salesTaxByStore(c, q.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/sales-tax/by-store/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = taxReportQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid", issues: q.error.issues });
    let r; try { r = await withCurrentUser(uid, (c) => salesTaxByStore(c, q.data)); } catch (e) { return fail(reply, e); }
    const buf = await sheetWithTotals("Sales tax by store",
      [{ header: "Store", width: 30 }, { header: "State", width: 7 }, { header: "Jurisdiction", width: 38 }, { header: "Rate", width: 10, pct: true },
        { header: "Duty free", width: 10 }, { header: "Invoices", width: 10, sum: true }, { header: "Taxable sales", width: 16, money: true, sum: true },
        { header: "Exempt sales", width: 16, money: true, sum: true }, { header: "Tax on invoices", width: 16, money: true, sum: true },
        { header: "Export refunds", width: 14, sum: true }, { header: "Tax refunded", width: 16, money: true, sum: true }, { header: "Net tax due", width: 16, money: true, sum: true }],
      r.stores.map((s, i) => [s.store, s.state ?? "", s.jurisdiction ?? "", s.rate_pct ?? "", s.duty_free ? "Yes" : "No", s.invoices,
        s.taxable_sales_cents / 100, s.exempt_sales_cents / 100, s.tax_cents / 100, s.export_refunds, s.tax_refunded_cents / 100,
        // Net tax due is a live formula on its own row: tax on invoices − tax refunded.
        { formula: `I${i + 2}-K${i + 2}` }]),
      `Total ${r.from} to ${r.to}`);
    return reply.header("Content-Type", XLSX).header("Content-Disposition", cd(`ScentsX sales tax by store ${r.from} to ${r.to}.xlsx`)).send(buf);
  });
  app.get("/api/v1/scentsx/shipper-exports", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = taxReportQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid", issues: q.error.issues });
    try { return await withCurrentUser(uid, (c) => shipperExportRegister(c, q.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/shipper-exports/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = taxReportQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid", issues: q.error.issues });
    let r; try { r = await withCurrentUser(uid, (c) => shipperExportRegister(c, q.data)); } catch (e) { return fail(reply, e); }
    const live = r.rows.filter((x) => !x.voided);
    const buf = await sheetWithTotals("Shipper exports",
      [{ header: "Refund date", width: 12 }, { header: "Credit memo", width: 14 }, { header: "Invoice", width: 14 }, { header: "Invoice date", width: 12 },
        { header: "Customer", width: 32 }, { header: "Store", width: 8 }, { header: "Tax refunded", width: 14, money: true, sum: true },
        { header: "Given back", width: 18 }, { header: "Method", width: 9 }, { header: "Bank", width: 22 }, { header: "Reference", width: 16 },
        { header: "Export proof", width: 30 }, { header: "Proof no.", width: 16 }, { header: "Crossed", width: 12 }, { header: "Port", width: 14 }],
      live.map((x) => [x.refund_date, x.credit_memo ?? "", x.invoice ?? "", x.invoice_date ?? "", x.customer ?? "", x.location_code ?? "",
        x.tax_refunded_cents / 100, x.given_back === "applied_to_invoice" ? "Applied to the invoice" : "Paid back", x.method ?? "", x.bank ?? "",
        x.reference ?? "", x.proof_kind ?? "NOT ON FILE", x.proof_document ?? "", x.crossed_on ?? "", x.port ?? ""]),
      `Total ${r.from} to ${r.to} (voided refunds left out: ${r.total.voided})`);
    return reply.header("Content-Type", XLSX).header("Content-Disposition", cd(`ScentsX shipper exports ${r.from} to ${r.to}.xlsx`)).send(buf);
  });
  app.get("/api/v1/scentsx/shipper-exports/:id/manifest.pdf", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      const m = await withCurrentUser(uid, (c) => shipperExportManifestHtml(c, id.data));
      const pdf = await htmlToPdf(m.html);
      return reply.header("Content-Type", "application/pdf").header("Content-Disposition", cd(`${m.title}.pdf`)).send(pdf);
    } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/scentsx/shipper-exports/:id/manifest.html", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { const m = await withCurrentUser(uid, (c) => shipperExportManifestHtml(c, id.data)); return reply.header("Content-Type", "text/html; charset=utf-8").send(m.html); }
    catch (e) { return fail(reply, e); }
  });
}
