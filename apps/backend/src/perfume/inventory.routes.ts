/**
 * PERFUME-INVENTORY routes (owner 2026-11-26 20:21 CT). Desk owner only. The stock ledger is append-only; counts over $500
 * are posted by a second person; opening stock comes in only when the owner presses Apply.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import ExcelJS from "exceljs";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { wrapPdfDocument } from "../render/pdf-template.js";
import { deskAllowed } from "./desk.routes.js";
import { reorderMakeSchema, reorderQuery, reorderReport, reorderToPurchaseOrders } from "./replenishment.service.js";
import { PoInvalid } from "./purchases.service.js";
import { appendSnapshotLines, appendSnapshotSales, createSnapshot, finishSnapshot, inventoryHome, inventoryHomeQuery, InventoryHomeError,
  snapshotCreateSchema, snapshotLinesSchema, snapshotSalesSchema } from "./inventory-home.service.js";
import { D365ImportError, importD365Onhand, importD365Schema } from "./inventory-import-d365.service.js";
import { HkSalesImportError, importHkSalesLines } from "./hk-sales-lines.service.js";
import { marketInputs } from "./market-price.loader.js";
import { planApply } from "./apply-suggested.js";
import { setMyPrice, MyPriceError } from "./desk.service.js";
import { suggestPrice } from "./market-price.js";
import {
  addTransferLine, cancelCount, cancelTransfer, countSelectionSchema, countSheetBody, createCount, createTransfer, getCount, getTransfer, InvInvalid, InvNotFound, itemLots, listCounts, listMoves,
  listSites, listTransfers, openingApply, openingPreview, postCount, receiveTransfer, removeTransferLine, setCountLine, setReorder, itemSites, shipTransfer, siteSchema,
  stockOnHand, submitCount, transferSchema, updateSite,
  addWriteoffLine, cancelWriteoff, createWriteoff, getWriteoff, listWriteoffs, postWriteoff, removeWriteoffLine, submitWriteoff, valuation, writeoffSchema,
} from "./inventory.service.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}
const RL_READ = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_WRITE = { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } } as const;
const RL_FILE = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } } as const;
const uuid = z.string().uuid();
const idOf = (req: FastifyRequest) => uuid.safeParse((req.params as { id?: string }).id);
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
function fail(reply: FastifyReply, e: unknown) {
  if (e instanceof InvNotFound) return reply.code(404).send({ error: "not_found" });
  if (e instanceof InvInvalid || e instanceof PoInvalid) return reply.code(400).send({ error: "invalid", message: e.message });
  throw e;
}
const stockQuery = z.object({ location: z.string().max(40).optional(), q: z.string().max(200).optional(), item_id: uuid.optional(), low: z.enum(["1"]).optional() });

export async function registerPerfumeInventoryRoutes(app: FastifyInstance) {
  // Owner 2026-11-28 20:53 CT: the inventory home page — KPIs, aging, sites, sales, filters — from the current HK aging report + sales.
  const homeFail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof InventoryHomeError) return reply.code(e.code === "not_found" ? 404 : 409).send({ error: e.code, message: e.message });
    throw e;
  };
  const RL_LOAD = { bodyLimit: 8 * 1024 * 1024, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
  app.get("/api/v1/perfume/inventory/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = inventoryHomeQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => inventoryHome(c, q.data));
  });
  app.post("/api/v1/perfume/inventory/snapshots", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = snapshotCreateSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return reply.code(201).send(await withCurrentUser(uid, (c) => createSnapshot(c, uid, b.data)));
  });
  app.post("/api/v1/perfume/inventory/snapshots/:id/lines", RL_LOAD, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = snapshotLinesSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error", details: b.error.issues.slice(0, 3) });
    try { return await withCurrentUser(uid, (c) => appendSnapshotLines(c, id.data, b.data.lines)); } catch (e) { return homeFail(reply, e); }
  });
  app.post("/api/v1/perfume/inventory/snapshots/:id/sales", RL_LOAD, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = snapshotSalesSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error", details: b.error.issues.slice(0, 3) });
    try { return await withCurrentUser(uid, (c) => appendSnapshotSales(c, id.data, b.data.rows)); } catch (e) { return homeFail(reply, e); }
  });
  app.post("/api/v1/perfume/inventory/snapshots/:id/finish", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => finishSnapshot(c, id.data)); } catch (e) { return homeFail(reply, e); }
  });

  // L.73.1 — D365 on-hand .xlsb one-shot import (creates snapshot + loads all beauty lines).
  // Owner 2026-12-09: "create efficient engines"; "only warehouse 008, consolidate the items ... i just need the quantities".
  const RL_D365 = { bodyLimit: 32 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } } as const;
  // L.144: void an inventory report that is NOT in use (kept with its reason, never deleted). The current report cannot be voided —
  // load a newer report instead. 12-12: two superseded Dec-07 imports (42a0d07c site-keyed, e44027dc pre-warehouse) stayed live.
  app.post("/api/v1/perfume/inventory/snapshots/:id/void", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    const b = z.object({ reason: z.string().trim().min(3).max(500) }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "validation_error", message: "Give the report and a reason." });
    return withCurrentUser(uid, async (c) => {
      const r = await c.query<{ id: string }>(
        `UPDATE perfume.inventory_snapshots SET voided_at = now(), void_reason = $2
          WHERE id = $1::uuid AND NOT is_current AND voided_at IS NULL RETURNING id::text`, [id.data, b.data.reason]);
      if (!r.rowCount) return reply.code(409).send({ error: "not_voidable", message: "Only a report that is not in use and not already voided can be voided." });
      return { ok: true, id: r.rows[0]!.id };
    });
  });

  app.post("/api/v1/perfume/inventory/snapshots/import-d365", RL_D365, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const data = await req.file();
    if (!data) return reply.code(400).send({ error: "no_file" });
    const meta = importD365Schema.safeParse({
      as_of: (req.query as Record<string, string>).as_of,
      label: (req.query as Record<string, string>).label ?? data.filename,
      source_file: data.filename,
    });
    if (!meta.success) return reply.code(400).send({ error: "validation_error", details: meta.error.issues.slice(0, 3) });
    const buf = await data.toBuffer();
    try {
      const result = await withCurrentUser(uid, (c) => importD365Onhand(c, uid, buf, meta.data));
      return reply.code(201).send(result);
    } catch (e) {
      if (e instanceof D365ImportError) return reply.code(400).send({ error: e.code, message: e.message });
      throw e;
    }
  });

  app.get("/api/v1/perfume/inventory/sites", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, async (c) => ({ sites: await listSites(c) }));
  });
  app.patch("/api/v1/perfume/inventory/sites/:code", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const code = z.string().min(1).max(40).safeParse((req.params as { code?: string }).code);
    const p = siteSchema.safeParse(req.body ?? {});
    if (!code.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    try { await withCurrentUser(uid, (c) => updateSite(c, uid, code.data, p.data)); return { ok: true }; } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/inventory/stock", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = stockQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, async (c) => ({ stock: await stockOnHand(c, { ...q.data, low: q.data.low === "1" }) }));
  });
  app.get("/api/v1/perfume/inventory/stock/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = stockQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    const rows = await withCurrentUser(uid, (c) => stockOnHand(c, { ...q.data, low: q.data.low === "1" }));
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Stock on hand");
    ws.columns = [{ header: "Item", width: 50 }, { header: "My code", width: 14 }, { header: "Site", width: 10 }, { header: "Site name", width: 24 }, { header: "On hand", width: 10 },
      { header: "Avg cost", width: 12 }, { header: "FIFO value", width: 14 }, { header: "Oldest lot", width: 12 }, { header: "Min", width: 8 }, { header: "Max", width: 8 }];
    for (const r of rows) ws.addRow([r.display_name, r.internal_code ?? "", r.location_code, r.location_name, r.qty, Number(r.avg_cost_cents) / 100, Number(r.fifo_value_cents) / 100, r.oldest_lot ?? "", r.min_qty ?? "", r.max_qty ?? ""]);
    ws.getColumn(6).numFmt = '"$"#,##0.00'; ws.getColumn(7).numFmt = '"$"#,##0.00'; ws.getRow(1).font = { bold: true, name: "Arial" };
    return reply.header("Content-Type", XLSX).header("Content-Disposition", `attachment; filename="Stock on hand.xlsx"`).send(Buffer.from(await wb.xlsx.writeBuffer()));
  });
  // Replenishment (owner 2026-11-27 08:10 CT): items at or below their min, and the PO maker.
  app.get("/api/v1/perfume/inventory/reorder-report", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = reorderQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, (c) => reorderReport(c, q.data));
  });
  app.post("/api/v1/perfume/inventory/reorder-report/purchase-orders", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = reorderMakeSchema.safeParse(req.body ?? {}); if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => reorderToPurchaseOrders(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/inventory/item-sites/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = uuid.safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    return withCurrentUser(uid, (c) => itemSites(c, id.data));
  });
  app.put("/api/v1/perfume/inventory/reorder", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = z.object({ item_id: uuid, location_code: z.string().min(1).max(40), min_qty: z.number().int().min(0).nullable(), max_qty: z.number().int().min(0).nullable(),
      bin: z.string().trim().max(40).nullable().optional(), reorder_qty: z.number().int().min(1).max(1_000_000).nullable().optional() }).safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { await withCurrentUser(uid, (c) => setReorder(c, p.data.item_id, p.data.location_code, p.data.min_qty, p.data.max_qty, { bin: p.data.bin, reorder_qty: p.data.reorder_qty })); return { ok: true }; } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/items/:id/lots", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    return withCurrentUser(uid, async (c) => ({ lots: await itemLots(c, id.data), stock: await stockOnHand(c, { item_id: id.data }) }));
  });
  app.get("/api/v1/perfume/inventory/moves", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = z.object({ item_id: uuid.optional(), location: z.string().max(40).optional(), kind: z.string().max(20).optional(), purchase_order_id: uuid.optional(),
      sales_order_id: uuid.optional(), limit: z.coerce.number().int().min(1).max(5000).optional() }).safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, async (c) => ({ moves: await listMoves(c, q.data) }));
  });
  // Transfers
  app.get("/api/v1/perfume/inventory/transfers", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, async (c) => ({ transfers: await listTransfers(c) }));
  });
  app.post("/api/v1/perfume/inventory/transfers", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = transferSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => createTransfer(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/inventory/transfers/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => getTransfer(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/inventory/transfers/:id/lines", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); const p = z.object({ item_id: uuid, qty: z.number().int().min(1).max(1_000_000) }).safeParse(req.body ?? {});
    if (!id.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => addTransferLine(c, id.data, p.data.item_id, p.data.qty)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/inventory/transfer-lines/:id/archive", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { await withCurrentUser(uid, (c) => removeTransferLine(c, id.data)); return { ok: true }; } catch (e) { return fail(reply, e); }
  });
  for (const [verb, fn] of [["ship", shipTransfer], ["receive", receiveTransfer]] as const) {
    app.post(`/api/v1/perfume/inventory/transfers/:id/${verb}`, RL_WRITE, async (req, reply) => {
      const uid = await ownerOnly(req, reply); if (!uid) return;
      const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
      try { await withCurrentUser(uid, (c) => fn(c, uid, id.data)); return { ok: true }; } catch (e) { return fail(reply, e); }
    });
  }
  app.post("/api/v1/perfume/inventory/transfers/:id/cancel", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { await withCurrentUser(uid, (c) => cancelTransfer(c, id.data)); return { ok: true }; } catch (e) { return fail(reply, e); }
  });
  // Counts (every adjustment is a count)
  app.get("/api/v1/perfume/inventory/counts", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, async (c) => ({ counts: await listCounts(c) }));
  });
  app.post("/api/v1/perfume/inventory/counts", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = countSelectionSchema.extend({ location_code: z.string().min(1).max(40), notes: z.string().trim().max(2000).nullable().optional() }).safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => createCount(c, uid, p.data.location_code, p.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/inventory/counts/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => getCount(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/inventory/counts/:id/sheet.html", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try {
      const doc = await withCurrentUser(uid, (c) => countSheetBody(c, id.data));
      reply.header("Content-Type", "text/html; charset=utf-8");
      reply.header("Cache-Control", "no-store");
      return reply.send(wrapPdfDocument(doc));
    } catch (e) { return fail(reply, e); }
  });
  app.put("/api/v1/perfume/inventory/counts/:id/lines", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); const p = z.object({ item_id: uuid, counted_qty: z.number().int().min(0).max(10_000_000) }).safeParse(req.body ?? {});
    if (!id.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    try { await withCurrentUser(uid, (c) => setCountLine(c, id.data, p.data.item_id, p.data.counted_qty, uid)); return { ok: true }; } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/inventory/counts/:id/submit", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => submitCount(c, uid, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/inventory/counts/:id/post", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => postCount(c, uid, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/inventory/counts/:id/cancel", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { await withCurrentUser(uid, (c) => cancelCount(c, id.data)); return { ok: true }; } catch (e) { return fail(reply, e); }
  });
  // Write-offs (damaged / expired / stolen / counterfeit); over $500 a second person posts
  app.get("/api/v1/perfume/inventory/writeoffs", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, async (c) => ({ writeoffs: await listWriteoffs(c) }));
  });
  app.post("/api/v1/perfume/inventory/writeoffs", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = writeoffSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => createWriteoff(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/inventory/writeoffs/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => getWriteoff(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/inventory/writeoffs/:id/lines", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); const p = z.object({ item_id: uuid, qty: z.number().int().min(1).max(10_000_000), lot_id: uuid.nullable().optional() }).safeParse(req.body ?? {});
    if (!id.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => addWriteoffLine(c, id.data, p.data.item_id, p.data.qty, p.data.lot_id ?? null)); } catch (e) { return fail(reply, e); }
  });
  app.delete("/api/v1/perfume/inventory/writeoff-lines/:id", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { await withCurrentUser(uid, (c) => removeWriteoffLine(c, id.data)); return { ok: true }; } catch (e) { return fail(reply, e); }
  });
  const woSteps: Array<[string, (c: Parameters<typeof submitWriteoff>[0], uid: string, id: string) => Promise<unknown>]> = [["submit", submitWriteoff], ["post", postWriteoff]];
  for (const [verb, fn] of woSteps) {
    app.post(`/api/v1/perfume/inventory/writeoffs/:id/${verb}`, RL_WRITE, async (req, reply) => {
      const uid = await ownerOnly(req, reply); if (!uid) return;
      const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
      try { return await withCurrentUser(uid, (c) => fn(c, uid, id.data)); } catch (e) { return fail(reply, e); }
    });
  }
  app.post("/api/v1/perfume/inventory/writeoffs/:id/cancel", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { await withCurrentUser(uid, (c) => cancelWriteoff(c, id.data)); return { ok: true }; } catch (e) { return fail(reply, e); }
  });
  // Month-end valuation, FIFO and moving average, from the ledger
  const valQuery = z.object({ as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), location: z.string().max(40).optional() });
  app.get("/api/v1/perfume/inventory/valuation", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = valQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query", message: "Pick the date." });
    try { return await withCurrentUser(uid, (c) => valuation(c, q.data.as_of, q.data.location)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/inventory/valuation/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = valQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    const v = await withCurrentUser(uid, (c) => valuation(c, q.data.as_of, q.data.location));
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Valuation");
    const [y, m, d] = v.as_of.split("-");
    ws.addRow([`TIO Perfumes — stock valuation at close of ${m}/${d}/${y}`]).font = { bold: true, name: "Arial", size: 12 };
    ws.addRow([]);
    const head = ws.addRow(["Site", "Item", "On hand", "FIFO value", "Average value"]); head.font = { bold: true, name: "Arial" };
    for (const r of v.rows) ws.addRow([r.location_code, r.display_name, r.qty, r.fifo_cents / 100, r.avg_cents / 100]);
    ws.addRow([]);
    for (const s of v.sites) ws.addRow([s.location_code, "Site total", s.units, s.fifo_cents / 100, s.avg_cents / 100]).font = { bold: true, name: "Arial" };
    ws.addRow(["All sites", "Total", v.sites.reduce((t, s) => t + s.units, 0), v.total_fifo_cents / 100, v.total_avg_cents / 100]).font = { bold: true, name: "Arial" };
    ws.getColumn(1).width = 12; ws.getColumn(2).width = 52; ws.getColumn(3).width = 10; ws.getColumn(4).width = 16; ws.getColumn(5).width = 16;
    ws.getColumn(4).numFmt = '"$"#,##0.00'; ws.getColumn(5).numFmt = '"$"#,##0.00';
    return reply.header("Content-Type", XLSX).header("Content-Disposition", `attachment; filename="Stock valuation ${m}-${d}-${y}.xlsx"`).send(Buffer.from(await wb.xlsx.writeBuffer()));
  });
  // ── HK sales lines import (L.101.1) ────────────────────────────────────────
  // POST /api/v1/perfume/hk-sales-lines/import — owner uploads Invoiced_Sales_Order_Lines.xlsx
  // A new upload replaces the previous import of the same date range (owner rule).
  const RL_HK_IMPORT = { bodyLimit: 32 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } } as const;
  app.post("/api/v1/perfume/hk-sales-lines/import", RL_HK_IMPORT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const part = await req.file();
    if (!part) return reply.code(400).send({ error: "xlsx_required" });
    const buf = await part.toBuffer();
    const filename = part.filename ?? null;
    try {
      const result = await withCurrentUser(uid, (c) => importHkSalesLines(c, uid, buf, filename));
      return reply.code(201).send(result);
    } catch (e) {
      if (e instanceof HkSalesImportError) return reply.code(400).send({ error: "import_error", message: e.message });
      throw e;
    }
  });

  // ── Suggested pricing endpoint (L.101.1) ────────────────────────────────────
  // GET /api/v1/perfume/pricing/suggested?in_stock=1&q=&kind=tester|regular&cursor=&limit=
  const pricingQuery = z.object({
    in_stock: z.enum(["1", "0"]).optional(),
    q: z.string().max(200).optional(),
    kind: z.enum(["tester", "regular"]).optional(),
    limit: z.string().regex(/^\d+$/).optional(),
    cursor: z.string().uuid().optional(),
  });
  app.get("/api/v1/perfume/pricing/suggested", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = pricingQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    const { in_stock, q: search, kind, limit: limitStr, cursor } = q.data;
    const pageSize = Math.min(parseInt(limitStr ?? "200", 10), 500);
    return withCurrentUser(uid, async (c) => {
      // Build item filter
      const wheres: string[] = ["i.merged_into_id IS NULL"];
      const params: unknown[] = [];
      let p = 1;
      // L.124: "in stock" = HK on-hand, warehouse 008, current snapshot (perfume.item_stock is the app's own ledger and is empty at 008).
      if (in_stock === "1") { wheres.push(`EXISTS (SELECT 1 FROM perfume.inventory_snapshot_lines l JOIN perfume.inventory_snapshots s ON s.id = l.snapshot_id AND s.is_current AND s.voided_at IS NULL WHERE l.item_id = i.id AND l.site = '008' AND l.qty > 0 AND coalesce(l.item_group, '03') = '03')`); }
      if (search) { wheres.push(`(i.display_name ILIKE $${p} OR i.brand ILIKE $${p})`); params.push(`%${search}%`); p++; }
      if (kind === "tester") { wheres.push(`'TESTER' = ANY(coalesce(i.flags, '{}'))`); }
      if (kind === "regular") { wheres.push(`NOT ('TESTER' = ANY(coalesce(i.flags, '{}')))`); }
      if (cursor) { wheres.push(`i.id > $${p}::uuid`); params.push(cursor); p++; }
      const whereClause = wheres.join(" AND ");
      const rows = (await c.query<{ id: string; display_name: string; brand: string; flags: string[] }>(
        `SELECT i.id::text, i.display_name, i.brand, i.flags
           FROM perfume.items i WHERE ${whereClause}
           ORDER BY i.id
           LIMIT $${p}`, // L.126: the keyset cursor is i.id, so rows are ordered by i.id (brand order skipped rows: 1,067 of 1,532 returned)
        [...params, pageSize + 1]
      )).rows;
      const hasMore = rows.length > pageSize;
      const page = rows.slice(0, pageSize);
      const pageIds = page.map((r) => r.id);
      const inputs = await marketInputs(c, pageIds);
      const result = page.map((item) => {
        const inp = inputs.get(item.id) ?? {
          avg_cost_cents: null, my_list_cents: null, laredo: [], sales_low_cents: null,
          sales_last_cents: null, price10_cents: null, vendor_low_cents: null, is_tester: false,
        };
        const suggestion = suggestPrice(inp);
        return { item_id: item.id, display_name: item.display_name, brand: item.brand, flags: item.flags, inputs: inp, suggestion };
      });
      return { items: result, next_cursor: hasMore ? page[page.length - 1]!.id : null, count: page.length };
    });
  });

  // L.133: apply the engine's suggested cash price to MY list (owner design 12-10 step 4). Only items on my offer list change.
  const applySchema = z.object({ item_ids: z.array(z.string().uuid()).min(1).max(500), confirm: z.literal(true) });
  app.post("/api/v1/perfume/pricing/suggested/apply", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = applySchema.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: "Pick the items and confirm." });
    return withCurrentUser(uid, async (c) => {
      const plan = planApply(await marketInputs(c, b.data.item_ids), b.data.item_ids);
      let updated = 0;
      for (const d of plan) {
        if (d.action !== "change") continue;
        try { await setMyPrice(c, uid, { item_id: d.item_id, field: "offer", cents: d.to }); updated++; }
        catch (e) { if (!(e instanceof MyPriceError)) throw e; }
      }
      return {
        updated,
        unchanged: plan.filter((d) => d.action === "unchanged").length,
        not_on_my_list: plan.filter((d) => d.action === "not_on_my_list").map((d) => d.item_id),
        no_price: plan.filter((d) => d.action === "no_price").map((d) => d.item_id),
        changes: plan.filter((d) => d.action === "change"),
      };
    });
  });

  // Opening stock from the owner's inventory file
  app.get("/api/v1/perfume/inventory/opening", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => openingPreview(c));
  });
  app.post("/api/v1/perfume/inventory/opening", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = z.object({ on_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), confirm: z.literal(true) }).safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error", message: "Pick the date and confirm." });
    try { return await withCurrentUser(uid, (c) => openingApply(c, uid, p.data.on_date)); } catch (e) { return fail(reply, e); }
  });
}
