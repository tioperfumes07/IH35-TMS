/**
 * PERFUME-ITEM-FILE routes (owner 2026-11-26 22:51 CT). Desk owner only. The item file (list + one item, editable), UPCs and HK
 * codes onto an item, filling TIO codes from his own offer list when he presses it, and the linkage screen. Excel on the list.
 */
import { concCheck, concCheckQuery } from "./conc-check.service.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import ExcelJS from "exceljs";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "./desk.routes.js";
import {
  addHkCode, addUpc, removeUpc, fillCodesApply, fillCodesPreview, getItemFile, ItemInvalid, itemEditSchema, itemBulkSchema, bulkEditItems, itemCreateSchema, createItem, itemOptions, itemFileCounts, itemFileFacets, ItemNotFound, linkage, linkageQuery, linkItemTo, listItemDuplicates, applyUpcMajority, upcMajorityApplySchema, listItemMergeHistory, splitMergedItem, unmergeCandidates, listItemFile, listQuery,
  stockLinkQueue, stockQueueQuery, strictLinkApply, strictLinkPreview, updateItemFile,
} from "./items.service.js";
import { ProfileNotFound } from "./profiles.service.js";
import { applyBrandToPrefix, brandPrefixSchema, noBrandGroups } from "./items-brand.service.js";
import { posCodesRun } from "./items-pos-codes.service.js";
import { applyFillMissing, applyFillMissingSchema, preview as fillMissingPreview } from "./items-fill.service.js";
import { healStrandedMergedCosts } from "./desk.service.js";
import { archiveFamily, createFamily, FamilyInvalid, familyListQuery, FamilyNotFound, familyProfile, familySchema, listFamilies, updateFamily } from "./families.service.js";
import { barcodeView, upcCollectApply, upcCollectPreview, upcReport } from "./upc-collect.service.js";
import { applyOldNewUpcNew, applyOldNewUpcSchema, listOldNewUpcGroups } from "./items-old-new-upc.service.js";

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
const idOf = (req: FastifyRequest) => z.string().uuid().safeParse((req.params as { id?: string }).id);
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
function fail(reply: FastifyReply, e: unknown) {
  if (e instanceof ItemNotFound || e instanceof ProfileNotFound) return reply.code(404).send({ error: "not_found" });
  if (e instanceof ItemInvalid || e instanceof FamilyInvalid) return reply.code(400).send({ error: "invalid", message: e.message });
  if (e instanceof FamilyNotFound) return reply.code(404).send({ error: "not_found" });
  throw e;
}

export async function registerPerfumeItemFileRoutes(app: FastifyInstance) {
  app.get("/api/v1/perfume/item-file", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = listQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, async (c) => ({ ...(await listItemFile(c, q.data)), counts: await itemFileCounts(c) }));
  });
  // Owner 2026-11-27 20:59 CT: items with no concentration compared with every list — what the lists say, how many agree.
  app.get("/api/v1/perfume/item-file/conc-check", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = concCheckQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, (c) => concCheck(c, q.data));
  });
  app.get("/api/v1/perfume/item-file/facets", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => itemFileFacets(c));
  });
  app.get("/api/v1/perfume/item-file/export.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = listQuery.safeParse({ ...(req.query as object ?? {}), limit: 500 });
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    // Every matching item, 500 at a time.
    const all = await withCurrentUser(uid, async (c) => {
      const out: Array<Record<string, unknown>> = [];
      for (let offset = 0; ; offset += 500) {
        const page = await listItemFile(c, { ...q.data, limit: 500, offset });
        out.push(...page.rows);
        if (page.rows.length < 500 || out.length >= 40_000) break;
      }
      return out;
    });
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Item file");
    ws.columns = [{ header: "Item", width: 56 }, { header: "TIO code", width: 14 }, { header: "HK codes", width: 18 }, { header: "UPCs", width: 34 }, { header: "Brand", width: 20 },
      { header: "Size ml", width: 9 }, { header: "EDT / EDP / Parfum", width: 12 }, { header: "Gender", width: 8 },
      { header: "Model", width: 20 }, { header: "Product type", width: 14 }, { header: "Category", width: 14 }, { header: "Description", width: 30 }, { header: "Lists linked", width: 11 }, { header: "Best supplier cost", width: 16 },
      { header: "My avg cost", width: 12 }, { header: "My last cost", width: 12 },
      // CONTROL item fields (migration 202617100100).
      { header: "POS code", width: 12 }, { header: "Ticket description", width: 26 }, { header: "Sold by", width: 8 }, { header: "Units / pack", width: 10 },
      { header: "Preferred vendor", width: 22 }, { header: "Stock item", width: 9 }, { header: "Active", width: 8 }, { header: "Special price", width: 12 },
      { header: "Minimum price", width: 12 }, { header: "Change price", width: 11 }, { header: "Exclusive", width: 9 }, { header: "New launch", width: 10 }];
    const yn = (b: unknown) => (b === false ? "N" : "Y");
    for (const r of all) {
      ws.addRow([r.display_name, r.tio_code ?? "", (r.hk_codes as string[]).join(", "), (r.upcs as string[]).join(", "), r.brand, r.size_ml ?? "", r.conc ?? "", r.gender ?? "",
        r.model ?? "", r.product_type ?? "", r.category ?? "", r.description ?? "", r.lists_linked,
        r.best_cost_cents == null ? "" : Number(r.best_cost_cents) / 100, r.my_avg_cost_cents == null ? "" : Number(r.my_avg_cost_cents) / 100,
        r.my_last_cost_cents == null ? "" : Number(r.my_last_cost_cents) / 100,
        r.pos_code ?? "", r.ticket_description ?? "", r.sold_by === "pack" ? "Pack" : "Piece", r.units_per_pack ?? "", r.preferred_vendor ?? "",
        yn(r.is_stock_item), yn(r.is_active), r.special_price_cents == null ? "" : Number(r.special_price_cents) / 100,
        r.min_price_cents == null ? "" : Number(r.min_price_cents) / 100, yn(!r.price_locked), r.is_exclusive ? "Y" : "N", r.is_new_launch ? "Y" : "N"]);
    }
    for (const n of [14, 15, 16, 24, 25]) ws.getColumn(n).numFmt = '"$"#,##0.00';
    ws.getRow(1).font = { bold: true, name: "Arial" };
    return reply.header("Content-Type", XLSX).header("Content-Disposition", `attachment; filename="TIO item file.xlsx"`).send(Buffer.from(await wb.xlsx.writeBuffer()));
  });
  app.get("/api/v1/perfume/item-file/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => getItemFile(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.patch("/api/v1/perfume/item-file/:id", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); const p = itemEditSchema.safeParse(req.body ?? {});
    if (!id.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => updateItemFile(c, uid, id.data, p.data)); } catch (e) { return fail(reply, e); }
  });
  // Item families (owner 2026-11-27 08:10 CT).
  app.get("/api/v1/perfume/families", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = familyListQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, (c) => listFamilies(c, q.data));
  });
  app.get("/api/v1/perfume/families/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => familyProfile(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/families", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = familySchema.safeParse(req.body ?? {}); if (!p.success) return reply.code(400).send({ error: "validation_error", message: "A family needs a name." });
    try { return await withCurrentUser(uid, (c) => createFamily(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });
  app.patch("/api/v1/perfume/families/:id", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); const p = familySchema.partial().safeParse(req.body ?? {});
    if (!id.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => updateFamily(c, uid, id.data, p.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/families/:id/archive", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => archiveFamily(c, uid, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/item-file", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = itemCreateSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error", message: "Brand and name are required." });
    try { return await withCurrentUser(uid, (c) => createItem(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/item-file-options", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => itemOptions(c));
  });
  app.post("/api/v1/perfume/item-file-bulk", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = itemBulkSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => bulkEditItems(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/item-file/:id/upcs", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); const p = z.object({ upc: z.string().trim().min(1).max(40) }).safeParse(req.body ?? {});
    if (!id.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => addUpc(c, uid, id.data, p.data.upc)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/item-file/:id/upcs/remove", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); const p = z.object({ upc: z.string().trim().min(1).max(40) }).safeParse(req.body ?? {});
    if (!id.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => removeUpc(c, uid, id.data, p.data.upc)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/item-file/:id/hk-codes", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); const p = z.object({ hk_code: z.string().trim().min(1).max(40) }).safeParse(req.body ?? {});
    if (!id.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => addHkCode(c, uid, id.data, p.data.hk_code)); } catch (e) { return fail(reply, e); }
  });
  // Items with no brand, one row per short form the name starts with; the owner names the brand once (owner 2026-11-28 17:24 CT).
  app.get("/api/v1/perfume/item-file-no-brand", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => noBrandGroups(c));
  });
  app.post("/api/v1/perfume/item-file-no-brand", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = brandPrefixSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error", message: "Pick the brand for this short form." });
    try { return await withCurrentUser(uid, (c) => applyBrandToPrefix(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/item-file-fill-codes", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => fillCodesPreview(c));
  });
  app.post("/api/v1/perfume/item-file-fill-codes", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = z.object({ confirm: z.literal(true) }).safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => fillCodesApply(c, uid));
  });
  // Fill missing data: propose size/conc/gender/UPC from matched lines; apply with SAVEPOINT per item (owner 2026-11-28 18:12 CT).
  app.get("/api/v1/perfume/item-file-fill-missing", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => fillMissingPreview(c));
  });
  app.post("/api/v1/perfume/item-file-fill-missing", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = applyFillMissingSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => applyFillMissing(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });
  // Owner 2026-11-28 19:19 CT (CC2 L.49): merged items' stranded avg cost carried / weighted onto the survivor — dry run unless dry_run:false.
  app.post("/api/v1/perfume/items/heal-merged-costs", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const dry_run = (req.body as Record<string, unknown> | null)?.dry_run !== false;
    return withCurrentUser(uid, (c) => healStrandedMergedCosts(c, uid, { dry_run }));
  });
  // MY codes from MY POS item file (owner 2026-11-28 19:48 CT): preview by default, apply:true writes the ones that fit one item.
  app.post("/api/v1/perfume/item-file-pos-codes", { bodyLimit: 8 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = z.object({ rows: z.array(z.object({ code: z.string().trim().min(1).max(30), description: z.string().max(200) })).min(1).max(20000), apply: z.boolean().default(false) }).safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => posCodesRun(c, uid, p.data.rows, p.data.apply));
  });
  app.get("/api/v1/perfume/linkage", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = linkageQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query", message: "Type a UPC, a code or words." });
    return withCurrentUser(uid, (c) => linkage(c, q.data));
  });
  // Stock linkage (owner 2026-11-27 06:19 CT): confirm every one of OUR items to the vendors' item (UPCs, lines, codes, cost).
  app.get("/api/v1/perfume/stock-linkage", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = stockQueueQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, (c) => stockLinkQueue(c, q.data));
  });
  app.post("/api/v1/perfume/stock-linkage/link", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = z.object({ from_item_id: z.string().uuid(), to_item_id: z.string().uuid(), same_bottle_sizes: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try {
      return await withCurrentUser(uid, (c) => linkItemTo(c, uid, p.data.from_item_id, p.data.to_item_id, { sameBottleSizes: p.data.same_bottle_sizes === true }));
    } catch (e) { return fail(reply, e); }
  });
  // Owner 2026-11-28 22:53 CT "Yes split": split two different products that were merged back apart.
  app.post("/api/v1/perfume/items/:id/split", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const body = z.object({ row_ids: z.array(z.string().uuid()).max(500).optional() }).safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => splitMergedItem(c, uid, id.data, { rowIds: body.data.row_ids })); } catch (e) { return fail(reply, e); }
  });
  // L.89 (owner 12-10 06:55 CT "Yes unmerge button"): the lines Unmerge would give back, for the owner to tick.
  app.get("/api/v1/perfume/items/:id/unmerge-lines", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => unmergeCandidates(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  // L.60.4: Items › Merge history — every merged / split event with from, into, lines, cost, who/when.
  app.get("/api/v1/perfume/items/merge-history", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => listItemMergeHistory(c));
  });
  // L.129: rename every barcode item to its barcode's most common description; dry_run (default) writes nothing.
  app.post("/api/v1/perfume/items/upc-majority/apply", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = upcMajorityApplySchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => applyUpcMajority(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });
  // B19 / 108.3: items with two UPCs (old + new barcode); dry-run list + apply NEW label.
  app.get("/api/v1/perfume/items/old-new-upc", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => listOldNewUpcGroups(c));
  });
  app.post("/api/v1/perfume/items/old-new-upc/apply", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = applyOldNewUpcSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => applyOldNewUpcNew(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });

  app.get("/api/v1/perfume/items/duplicates", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const groups = await withCurrentUser(uid, (c) => listItemDuplicates(c));
    return { groups };
  });
  app.get("/api/v1/perfume/items/merge-history.xlsx", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const { rows } = await withCurrentUser(uid, (c) => listItemMergeHistory(c));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Merge history");
    ws.columns = [
      { header: "Event", key: "event_type", width: 10 },
      { header: "From item", key: "from_item_name", width: 40 },
      { header: "Into item", key: "into_item_name", width: 40 },
      { header: "Lines moved", key: "lines_moved", width: 14 },
      { header: "Cost carried", key: "cost_carried", width: 14 },
      { header: "When", key: "created_at", width: 22 },
      { header: "By", key: "by_name", width: 24 },
      { header: "From item ID", key: "from_item_id", width: 36 },
      { header: "Into item ID", key: "into_item_id", width: 36 },
    ];
    for (const r of rows) ws.addRow({ ...r, cost_carried: r.cost_carried ? "Yes" : "No", created_at: new Date(r.created_at).toLocaleString("en-US") });
    return reply.header("Content-Type", XLSX).header("Content-Disposition", `attachment; filename="Item merge history.xlsx"`).send(Buffer.from(await wb.xlsx.writeBuffer()));
  });
  app.get("/api/v1/perfume/stock-linkage/strict", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, async (c) => ({ pairs: await strictLinkPreview(c) }));
  });
  app.post("/api/v1/perfume/stock-linkage/strict", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = z.object({ confirm: z.literal(true) }).safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => strictLinkApply(c, uid)); } catch (e) { return fail(reply, e); }
  });

  // ---- UPC collect engine ----
  app.get("/api/v1/perfume/upc-collect/preview", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => upcCollectPreview(c));
  });
  app.post("/api/v1/perfume/upc-collect/apply", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => upcCollectApply(c, uid));
  });
  app.get("/api/v1/perfume/upc-report", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => upcReport(c));
  });

  // ---- Items by barcode view ----
  app.get("/api/v1/perfume/item-barcodes", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const qSchema = z.object({ q: z.string().trim().max(200).optional(), limit: z.coerce.number().int().min(1).max(500).default(500), offset: z.coerce.number().int().min(0).default(0) });
    const q = qSchema.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => barcodeView(c, q.data));
  });
  app.get("/api/v1/perfume/item-barcodes.xlsx", RL_FILE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const result = await withCurrentUser(uid, (c) => barcodeView(c, { limit: 5000 }));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Items by barcode");
    ws.columns = [
      { header: "UPC", key: "upc", width: 16 }, { header: "Item", key: "display_name", width: 40 },
      { header: "Brand", key: "brand", width: 20 }, { header: "Size ml", key: "size_ml", width: 10 },
      { header: "Type", key: "conc", width: 10 }, { header: "Gender", key: "gender", width: 10 },
      { header: "Kind", key: "product_type", width: 18 }, { header: "Section", key: "section", width: 20 },
      { header: "TIO code", key: "tio_code", width: 14 }, { header: "HK code", key: "hk_code", width: 14 },
    ];
    for (const r of result.rows) ws.addRow(r);
    return reply.header("Content-Type", XLSX).header("Content-Disposition", `attachment; filename="Items by barcode.xlsx"`).send(Buffer.from(await wb.xlsx.writeBuffer()));
  });
}
