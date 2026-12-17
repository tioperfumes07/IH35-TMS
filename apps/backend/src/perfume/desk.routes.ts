/**
 * PERFUME-DESK routes — /api/v1/perfume/*. Owner role only (and RLS: perfume.is_owner()).
 * No operating_company_id anywhere: this module belongs to TIO Perfumes, not to any carrier.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser, withLuciaBypass } from "../auth/db.js";
import { AnthropicRateLimitError, AnthropicTimeoutError } from "../ai/anthropic-messages.js";
import {
  AnthropicNotConfiguredError,
  extractPriceLines,
  PERFUME_EXTRACT_MAX_IMAGES,
  PERFUME_EXTRACT_MEDIA,
  PerfumeExtractInputError,
} from "./extract.service.js";
import { listTesters, setTesterPctOverride, setTesterPctSchema } from "./desk.testers.service.js";
import { listIntegritySnapshots } from "./integrity-snapshot.service.js";
import { runIntegrityChecks, summarize, repairK5, repairK7LinkVendor } from "./company-integrity.service.js";
import { deskListRows,
  buildGrid, bulkReview, consolidateVendorLists, auditMatches, withUpcColumns, mySavedLists, useSavedList, importMyList, useMyList, SavedListError, filterMine, confirmRow, rematchReview, exportWorkbook, filterFacets, filterView, getOrBuildView, gridFacets, getRules, ImportCheckFailed, importList, invalidateGridCache, listLists, listVendors, previewImport, putRules,
  canonicalizeItemBrands, exportColumnsWithInputs, exportListWorkbook, rekeyItems, REVIEW_SUGGEST_BUCKETS, reviewQueue, searchCompetitorLines, searchItems, searchRows, setInternalCode, setMyPrice, confirmPricesIntoList, MyPriceError, listLocations, saveLocation, LocationError, splitPicks, setListCurrent, sortRows, upsertVendor, VendorNameTaken, voidList, listVoidedLists, restoreList, ListRestoreError, type GridView,
} from "./desk.service.js";

type RematchJob = { state: "idle" | "running" | "done" | "failed"; started_at: string | null; finished_at: string | null; result: unknown; error: string | null };
let rematchJob: RematchJob = { state: "idle", started_at: null, finished_at: null, result: null, error: null };


/** Owner role AND listed in perfume.desk_users (owner order: "it would only be me"). Other Owner-role users get 403. */
export async function deskAllowed(uid: string): Promise<boolean> {
  return withCurrentUser(uid, async (c) => {
    const r = await c.query<{ ok: boolean }>("SELECT perfume.is_owner() AS ok");
    return r.rows[0]?.ok === true;
  });
}
async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") {
    void reply.code(403).send({ error: "owner_only" });
    return null;
  }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) {
    void reply.code(403).send({ error: "perfume_desk_not_granted" });
    return null;
  }
  return uid;
}
function bad(reply: FastifyReply, e: z.ZodError) {
  return reply.code(400).send({ error: "validation_error", details: e.flatten() });
}

const cents = z.number().int().min(0).max(100_000).nullable().optional();
const vendorSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(120),
  short_name: z.string().trim().max(12).nullable().optional(),
  kind: z.enum(["buy", "sell", "both", "offer", "inventory"]).optional(),
  cushion_lo_cents: cents, cushion_hi_cents: cents, freight_lo_cents: cents, freight_hi_cents: cents,
  earn_pct: z.number().min(0).max(99).nullable().optional(),
  sells_by_box: z.boolean().optional(),
  contact: z.string().max(300).nullable().optional(),
  column_mapping: z.record(z.string(), z.unknown()).optional(),
  // Owner 2026-11-23 12:32 CT: purchase / trading / wholesale — the tabs the vendor's list feeds (toggle buttons).
  roles: z.array(z.enum(["purchase", "trading", "wholesale", "distributor", "customer"])).max(5).optional(),
});
const rulesSchema = z.object({
  round_step: z.enum(["1", "5", "10", "25", "50", "100", "75"]).optional(),
  round_dir: z.enum(["up", "nearest", "down"]).optional(),
  cushion_lo_cents: z.number().int().min(0).max(10_000).optional(),
  cushion_hi_cents: z.number().int().min(0).max(10_000).optional(),
  freight_lo_cents: z.number().int().min(0).max(10_000).optional(),
  freight_hi_cents: z.number().int().min(0).max(10_000).optional(),
  vendor_earn_pct: z.number().min(0).max(99).optional(),
  store_earn_pct: z.number().min(0).max(99).optional(),
  wholesale_targets_pct: z.array(z.number().min(0).max(99)).max(6).optional(),
  competitor_cushion_tiers: z.array(z.object({ over_cents: z.number().int().min(0).max(1_000_000), cushion_cents: z.number().int().min(0).max(10_000) })).max(6).optional(),
  match_under_cents: z.number().int().min(0).max(10_000).optional(),
  // Owner 2026-11-27 15:40 CT: margin % per group (my margin; the % vendors earn on Trading). null clears a group.
  group_margins: z.record(z.enum(["new_launch", "exclusive", "tester", "set", "mini", "regular"]), z.number().min(0).max(99).nullable()).optional(),
  group_earn: z.record(z.enum(["new_launch", "exclusive", "tester", "set", "mini", "regular"]), z.number().min(0).max(99).nullable()).optional(),
  columns: z.record(z.string(), z.array(z.string()).max(200)).optional(),
  // ROUND 180.3c: our own identity (tenant config read by our-identity.service.ts). Replaced whole when sent.
  our_identity: z.object({ phones: z.array(z.string().trim().min(7).max(40)).max(20).optional(), emails: z.array(z.string().trim().toLowerCase().email().max(320)).max(20).optional(),
    domains: z.array(z.string().trim().toLowerCase().min(3).max(120)).max(20).optional() }).strict().optional(),
});
const rowSchema = z.object({
  sheet: z.string().max(120).nullable().optional(),
  row_no: z.number().int().min(1),
  raw: z.unknown().optional(),
  upc: z.string().max(40).nullable().optional(),
  sku: z.string().max(80).nullable().optional(),
  brand: z.string().max(120).nullable().optional(),
  description: z.string().max(400),
  size_text: z.string().max(60).nullable().optional(),
  gender: z.string().max(30).nullable().optional(),
  type: z.string().max(40).nullable().optional(),
  section: z.string().max(120).nullable().optional(),
  price: z.union([z.number(), z.string().max(30)]).nullable(),
  qty: z.union([z.number(), z.string().max(30)]).nullable().optional(),
  case_pack: z.union([z.number(), z.string().max(30)]).nullable().optional(),
  // My inventory file (owner 2026-11-14): when I bought it, how many, how many sold.
  purchase_date: z.string().max(30).nullable().optional(),
  qty_purchased: z.union([z.number(), z.string().max(30)]).nullable().optional(),
  qty_sold: z.union([z.number(), z.string().max(30)]).nullable().optional(),
  // My inventory by location (owner 2026-11-20): { "008": 12, "011": 5 }.
  qty_by_location: z.record(z.string().max(10), z.union([z.number(), z.string().max(30)])).nullable().optional(),
});
const importSchema = z.object({
  vendor_id: z.string().uuid(),
  list_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  label: z.string().max(200).nullable().optional(),
  file_name: z.string().min(1).max(300),
  source_kind: z.enum(["xlsx", "xls", "csv", "pdf_text", "image", "manual"]),
  rows_read: z.number().int().min(0).max(100_000),
  file_price_total_cents: z.number().int().min(0),
  rows: z.array(rowSchema).max(100_000),
  replaces_current: z.boolean().optional(),
  save_as_new: z.boolean().optional(),
});
const gridQuery = z.object({
  view: z.enum(["buy", "trade", "wholesale", "comp", "analysis", "all"]).default("buy"),
  sort: z.string().max(120).optional(),
  dir: z.enum(["asc", "desc"]).default("asc"),
  q: z.string().max(200).default(""),
  mine: z.enum(["offer", "inventory", "need"]).optional(),
  // Owner 2026-11-14: "filter so i can select only the items from the competitions list".
  carried: z.enum(["0", "1"]).optional(),
  // List analysis: whose list (mine | theirs) and which rows (all | matched | unmatched) — owner 2026-11-14.
  base: z.enum(["mine", "theirs"]).default("mine"),
  match: z.enum(["all", "matched", "unmatched"]).default("all"),
  // Owner 2026-11-23 12:32 CT: the wholesalers picked with the toggle buttons (vendor ids, comma separated); none = all.
  comps: z.string().max(2000).optional(),
  // Comma-separated facet picks; empty = all. Category is the type (Women, Men, Set Men, Tester Women, Cosmetics, Various…).
  category: z.string().max(400).default(""),
  gender: z.string().max(200).default(""),
  brand: z.string().max(4000).default(""),
  size: z.string().max(1000).default(""),
  vendor: z.string().max(4000).default(""),
  group: z.string().max(400).default(""),
  // The margin the owner types on the grid; drives the "My target" columns.
  target_pct: z.coerce.number().min(0).max(95).optional(),
  // The % the owner believes his vendors earn — the Trading tab's box.
  earn_pct: z.coerce.number().min(0).max(95).optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

const RL_READ = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_WRITE = { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } } as const;
const RL_IMPORT = { bodyLimit: 25 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } } as const;

// Pictures are read in small batches (the screen loops), so one call stays well under the request timeout.
const RL_EXTRACT = { bodyLimit: 40 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } } as const;
const extractSchema = z.object({
  images: z.array(z.object({
    name: z.string().min(1).max(200),
    media_type: z.enum(PERFUME_EXTRACT_MEDIA),
    data_base64: z.string().min(16).regex(/^[A-Za-z0-9+/=]+$/),
  })).min(1).max(PERFUME_EXTRACT_MAX_IMAGES),
});

// Owner 2026-11-15 13:27 CT: "from the analysis in the match, remove the brand, competitor, match … i just need one
// column with their description." Those stay on Review · My list ↔ competitor, where the matching is done.
const ANALYSIS_MATCH_EXTRAS = new Set(["a:c_brand", "a:c_vendor", "a:match"]);
const ANALYSIS_ENGINE_KEYS = new Set(["a:purch_date", "a:qty", "a:last_cost", "a:sold", "a:inv_qty", "a:margin", "a:markup", "a:offer", "a:esp", "a:low_sales", "a:min_buy", "a:min_margin", "a:low_vendor", "a:low_price", "a:offer2", "a:esp2", "a:under_by", "a:under_pct", "a:can_inc", "a:new_margin", "a:over_by", "a:lower_pct", "a:c_list", "a:c_cushion", "a:c_sales"]);

/** ROUND 12 (owner 2026-11-15 20:15 CT "i need speed") — measured 02:30Z after the fixes: a warm grid search answers in
 *  ~200 ms, a cold one ~12 s (the first read on each server after a deploy or after any perfume write). Every 20 s each
 *  server asks the data fingerprint (one catalog read) and, when it moved, builds the grid in the background — so the
 *  owner's next read is warm. It runs as the owner who last read the desk (perfume is owner-only, RLS is_owner()). */
let warmOwnerUid: string | null = null;
let warmTimer: NodeJS.Timeout | null = null;
let warmLog: FastifyInstance["log"] | null = null;
/** Builds the grid in the background as the desk owner (single-flight inside buildGrid). */
function warmNow() {
  const uid = warmOwnerUid;
  if (!uid) return;
  void withCurrentUser(uid, (c) => buildGrid(c, {})).catch((e: unknown) => warmLog?.warn({ err: e }, "[PERFUME] grid warm failed"));
}
/** Owner 2026-11-16 16:26 CT ("fix lets go") — measured live 21:01Z after a deploy: the first grid read took 22.9 s and the
 *  first Review read rebuilt the brand index (5.0 s), because the warmer only knew the owner after the owner's own first
 *  read. Each server now learns the desk owner at start (one read of perfume.desk_users — the app can only see its own
 *  row there, so this read runs under the Lucia bypass, read-only, no write) and builds before anyone asks. */
async function resolveWarmOwner(): Promise<void> {
  if (warmOwnerUid) return;
  const r = await withLuciaBypass((c) => c.query<{ user_id: string }>(
    `SELECT d.user_id FROM perfume.desk_users d JOIN identity.users u ON u.id = d.user_id
      WHERE u.role::text = 'Owner' AND u.deactivated_at IS NULL ORDER BY d.added_at LIMIT 1`));
  warmOwnerUid = warmOwnerUid ?? r.rows[0]?.user_id ?? null;
}
function startGridWarmer(log: FastifyInstance["log"]) {
  if (warmTimer) return;
  warmLog = log;
  const boot = setTimeout(() => { void resolveWarmOwner().then(warmNow).catch((e: unknown) => log.warn({ err: e }, "[PERFUME] warm owner lookup failed")); }, 3_000);
  boot.unref?.();
  warmTimer = setInterval(warmNow, 20_000);
  warmTimer.unref?.();
}
/** Every desk write: drop the cache and start the rebuild at once, so the owner's background refresh joins a build that is
 *  already running instead of starting one (it was up to 20 s before the warmer noticed). */
function dataChanged(opts: { itemsUnchanged?: boolean } = {}) {
  invalidateGridCache(opts);
  // 1.5 s: the data fingerprint (pg_stat counters) shows a committed write within ~1 s; building sooner would file the new
  // grid under the old fingerprint and the next read would build it again.
  const t = setTimeout(warmNow, 1_500);
  t.unref?.();
}

export async function registerPerfumeDeskRoutes(app: FastifyInstance) {
  startGridWarmer(app.log);
  // Lets the company selector show the TIO Perfumes entry only to the desk user. Never 403s an Owner.
  app.get("/api/v1/perfume/access", RL_READ, async (req, reply) => {
    if (!requireAuth(req, reply)) return reply;
    if (String(req.user?.role ?? "") !== "Owner") return { allowed: false };
    return { allowed: await deskAllowed(req.user!.uuid) };
  });
  app.get("/api/v1/perfume/rules", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => getRules(c));
  });
  app.put("/api/v1/perfume/rules", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = rulesSchema.safeParse(req.body); if (!p.success) return bad(reply, p.error);
    // Answer with the rules as STORED (read back after the save), not an echo of the request body (CodeQL js/reflected-xss).
    const result = await withCurrentUser(uid, async (c) => { await putRules(c, uid, p.data); return getRules(c); });
    dataChanged();
    return reply.type("application/json; charset=utf-8").send(result);
  });

  app.get("/api/v1/perfume/vendors", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return { vendors: await withCurrentUser(uid, (c) => listVendors(c)) };
  });
  app.post("/api/v1/perfume/vendors", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = vendorSchema.safeParse(req.body); if (!p.success) return bad(reply, p.error);
    let result;
    try { result = await withCurrentUser(uid, (c) => upsertVendor(c, uid, p.data)); }
    catch (e) { if (e instanceof VendorNameTaken) return reply.code(409).send({ error: "vendor_name_exists", message: e.message }); throw e; }
    dataChanged();
    return result;
  });

  // L.120 (owner 12-11-2026 11:45 CT): mark a vendor outside the US — "EXW DUBAI / PANAMA / NETHERLANDS / HONG KONG …".
  // null = a US vendor. Kept apart from the vendor form so saving the form never clears it.
  app.patch("/api/v1/perfume/vendors/:id/exw", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    const p = z.object({ exw_country: z.string().trim().min(2).max(40).nullable() }).safeParse(req.body ?? {});
    if (!id.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    const row = await withCurrentUser(uid, async (c) => (await c.query<{ id: string; name: string; exw_country: string | null }>(
      `UPDATE perfume.vendors SET exw_country = $2, updated_at = now() WHERE id = $1 AND archived_at IS NULL RETURNING id, name, exw_country`,
      [id.data, p.data.exw_country ? p.data.exw_country.toUpperCase() : null])).rows[0]);
    if (!row) return reply.code(404).send({ error: "not_found" });
    invalidateGridCache(); dataChanged();
    return row;
  });

  // L.131 (owner 12-12-2026 09:57 CT): a vendor that sends partial daily offers (WCDI) keeps each item's price until it sends a
  // newer one — its new list carries the older lists' items it does not price. Kept apart from the vendor form like EXW.
  app.patch("/api/v1/perfume/vendors/:id/keeps-items", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    const p = z.object({ keeps_items_until_replaced: z.boolean() }).strict().safeParse(req.body ?? {});
    if (!id.success || !p.success) return reply.code(400).send({ error: "validation_error" });
    const row = await withCurrentUser(uid, async (c) => (await c.query<{ id: string; name: string; keeps_items_until_replaced: boolean }>(
      `UPDATE perfume.vendors SET keeps_items_until_replaced = $2, updated_at = now() WHERE id = $1 AND archived_at IS NULL
       RETURNING id, name, keeps_items_until_replaced`, [id.data, p.data.keeps_items_until_replaced])).rows[0]);
    if (!row) return reply.code(404).send({ error: "not_found" });
    dataChanged();
    return row;
  });

  app.post("/api/v1/perfume/vendors/:id/consolidate-lists", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "validation_error" });
    try {
      const r = await withCurrentUser(uid, (c) => consolidateVendorLists(c, uid, id.data));
      invalidateGridCache(); dataChanged();
      return r;
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      if (m === "vendor_not_found") return reply.code(404).send({ error: "not_found" });
      if (m === "vendor_does_not_keep_items") return reply.code(400).send({ error: m, message: "Turn on 'keeps items until replaced' for this vendor first." });
      throw e;
    }
  });

  app.get("/api/v1/perfume/lists", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return { lists: await withCurrentUser(uid, (c) => listLists(c)) };
  });
  // Reads offer photos / scanned price-list pages. Writes NOTHING: the lines go back to the owner to fix and
  // approve; only the approved lines are saved, through POST /lists like any file (to-the-cent check intact).
  app.post("/api/v1/perfume/extract", RL_EXTRACT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = extractSchema.safeParse(req.body); if (!p.success) return bad(reply, p.error);
    try {
      return await extractPriceLines(p.data.images);
    } catch (e) {
      if (e instanceof PerfumeExtractInputError) return reply.code(400).send({ error: "extract_input", message: e.message });
      if (e instanceof AnthropicNotConfiguredError) return reply.code(503).send({ error: "reader_not_configured", message: "The picture reader is not configured on the server (no Claude API key on the backend)." });
      if (e instanceof AnthropicRateLimitError) return reply.code(429).send({ error: "reader_busy", message: "The picture reader is busy — wait a minute and press Read again." });
      if (e instanceof AnthropicTimeoutError) return reply.code(504).send({ error: "reader_timeout", message: "The picture reader took too long — try fewer pictures at a time." });
      req.log.error({ err: e }, "perfume extract failed");
      return reply.code(502).send({ error: "reader_failed", message: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  });
  app.post("/api/v1/perfume/lists/preview", RL_IMPORT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = importSchema.safeParse(req.body); if (!p.success) return bad(reply, p.error);
    return withCurrentUser(uid, (c) => previewImport(c, p.data));
  });
  app.post("/api/v1/perfume/lists", RL_IMPORT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = importSchema.safeParse(req.body); if (!p.success) return bad(reply, p.error);
    try {
      const result = await withCurrentUser(uid, (c) => importList(c, uid, p.data));
      dataChanged();
      return result;
    } catch (e) {
      if (e instanceof ImportCheckFailed) return reply.code(422).send({ error: "import_check_failed", check: e.check });
      throw e;
    }
  });
  // One vendor list as written + the BRAND the engine reads + its link and vendor coverage (owner 11-14).
  app.get("/api/v1/perfume/lists/:id/export.xlsx", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params); if (!params.success) return bad(reply, params.error);
    const out = await withCurrentUser(uid, (c) => exportListWorkbook(c, params.data.id));
    if (!out) return reply.code(404).send({ error: "list_not_found" });
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", `attachment; filename="${out.fileName}"`)
      .send(out.buf);
  });

  app.post("/api/v1/perfume/lists/:id/void", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params); if (!params.success) return bad(reply, params.error);
    const body = z.object({ reason: z.string().trim().min(3).max(500) }).safeParse(req.body); if (!body.success) return bad(reply, body.error);
    await withCurrentUser(uid, (c) => voidList(c, params.data.id, body.data.reason, uid));
    dataChanged();
    return { ok: true };
  });

  // Voided lists and the restore button (owner 2026-11-27 08:51 CT: "Add void buttons etc restore buttons").
  app.get("/api/v1/perfume/lists/voided", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return { lists: await withCurrentUser(uid, (c) => listVoidedLists(c)) };
  });

  app.post("/api/v1/perfume/lists/:id/restore", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params); if (!params.success) return bad(reply, params.error);
    const body = z.object({ reason: z.string().trim().min(3).max(500), replace: z.boolean() }).safeParse(req.body); if (!body.success) return bad(reply, body.error);
    try {
      const out = await withCurrentUser(uid, (c) => restoreList(c, params.data.id, body.data.reason, uid, body.data.replace));
      dataChanged();
      return { ok: true, ...out };
    } catch (e) {
      if (e instanceof ListRestoreError) return reply.code(409).send({ error: e.message });
      throw e;
    }
  });

  app.post("/api/v1/perfume/lists/:id/current", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params); if (!params.success) return bad(reply, params.error);
    const body = z.object({ current: z.boolean() }).safeParse(req.body); if (!body.success) return bad(reply, body.error);
    await withCurrentUser(uid, (c) => setListCurrent(c, params.data.id, body.data.current));
    dataChanged();
    return { ok: true };
  });

  // My saved lists (offer / inventory): see them all, put one in use, switch back any time — nothing is deleted.
  app.get("/api/v1/perfume/mine/saved-lists", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return { saved: await withCurrentUser(uid, (c) => mySavedLists(c)) };
  });
  app.post("/api/v1/perfume/mine/saved-lists/use", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = z.object({ vendor_id: z.string().uuid(), key: z.string().min(1).max(300).nullable() }).safeParse(req.body); if (!body.success) return bad(reply, body.error);
    try {
      const r = await withCurrentUser(uid, (c) => useSavedList(c, body.data.vendor_id, body.data.key));
      dataChanged();
      return { ok: true, ...r };
    } catch (e) {
      if (e instanceof SavedListError) return reply.code(422).send({ error: "saved_list", message: e.message });
      throw e;
    }
  });

  // L.158 — ONE list of mine: one file with cost and my price per line; stored on both sides under one name (desk.service importMyList).
  const myListRow = z.object({
    row_no: z.number().int().min(1), raw: z.unknown().optional(), upc: z.string().max(40).nullable().optional(), sku: z.string().max(80).nullable().optional(),
    brand: z.string().max(120).nullable().optional(), description: z.string().max(400), size_text: z.string().max(60).nullable().optional(),
    gender: z.string().max(30).nullable().optional(), type: z.string().max(40).nullable().optional(), section: z.string().max(120).nullable().optional(),
    cost: z.union([z.number(), z.string().max(30)]).nullable(), cash: z.union([z.number(), z.string().max(30)]).nullable(),
    qty: z.union([z.number(), z.string().max(30)]).nullable().optional(),
    qty_by_location: z.record(z.string().max(10), z.union([z.number(), z.string().max(30)])).nullable().optional(),
  });
  app.post("/api/v1/perfume/mine/my-list", RL_IMPORT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = z.object({ list_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), label: z.string().trim().min(3).max(200), file_name: z.string().min(1).max(300),
      rows: z.array(myListRow).min(1).max(100_000) }).safeParse(req.body); if (!p.success) return bad(reply, p.error);
    try {
      const r = await withCurrentUser(uid, (c) => importMyList(c, uid, p.data));
      dataChanged();
      return r;
    } catch (e) {
      if (e instanceof ImportCheckFailed) return reply.code(422).send({ error: "import_check_failed", check: e.check });
      if (e instanceof SavedListError) return reply.code(422).send({ error: "saved_list", message: e.message });
      throw e;
    }
  });
  app.post("/api/v1/perfume/mine/my-list/use", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = z.object({ key: z.string().min(1).max(300).nullable() }).safeParse(req.body); if (!body.success) return bad(reply, body.error);
    try {
      const r = await withCurrentUser(uid, (c) => useMyList(c, body.data.key));
      dataChanged();
      return { ok: true, ...r };
    } catch (e) {
      if (e instanceof SavedListError) return reply.code(422).send({ error: "saved_list", message: e.message });
      throw e;
    }
  });

  // The owner's locations register (owner 2026-11-20 20:38 CT): number + name of every store / bodega.
  app.get("/api/v1/perfume/locations", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return { locations: await withCurrentUser(uid, (c) => listLocations(c)) };
  });
  app.post("/api/v1/perfume/locations", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = z.object({ code: z.string().min(1).max(10), name: z.string().min(1).max(120), sort_order: z.number().int().min(0).max(100_000).nullable().optional(),
      active: z.boolean().nullable().optional() }).safeParse(req.body);
    if (!body.success) return bad(reply, body.error);
    try {
      const location = await withCurrentUser(uid, (c) => saveLocation(c, uid, body.data));
      dataChanged();
      return { location };
    } catch (e) {
      if (e instanceof LocationError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });

  // Review line filters arrive as comma lists (gender=M,W&kind=TESTER).
  const csvList = z.preprocess((v) => (Array.isArray(v) ? v : typeof v === "string" && v ? v.split(",") : undefined), z.array(z.string().max(80)).max(200).optional());
  app.get("/api/v1/perfume/review", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = z.object({ list_id: z.string().uuid().optional(),
      list_ids: z.string().max(4000).optional().transform((v) => (v ? v.split(",").filter(Boolean) : undefined)).pipe(z.array(z.string().uuid()).max(50).optional()),
      q: z.string().max(200).optional(), status: z.enum(["review", "unmatched"]).optional(), mine: z.enum(["offer"]).optional(),
      gender: csvList, conc: csvList, kind: csvList, category: csvList, brand: csvList, suggest: z.enum(REVIEW_SUGGEST_BUCKETS).optional(), limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0) }).safeParse(req.query);
    if (!q.success) return bad(reply, q.error);
    warmOwnerUid = uid;
    return withCurrentUser(uid, (c) => reviewQueue(c, q.data));
  });
  app.post("/api/v1/perfume/rows/:id/confirm", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params); if (!params.success) return bad(reply, params.error);
    const body = z.object({ item_id: z.string().uuid().optional(), create_new: z.boolean().optional(), force_create: z.boolean().optional() })
      .refine((b) => Boolean(b.item_id) !== Boolean(b.create_new || b.force_create), "send item_id or create_new").safeParse(req.body);
    if (!body.success) return bad(reply, body.error);
    let result;
    try { result = await withCurrentUser(uid, (c) => confirmRow(c, uid, params.data.id, body.data)); }
    catch (e) {
      // L.109: a line with no product words is the owner's to name — a 400 with the reason, never a 500.
      if (e instanceof Error && e.message === "item_needs_a_name") return reply.status(400).send({ error: "item_needs_a_name", message: "This line names no product. Pick the item, or rename the line." });
      throw e;
    }
    // RC11: twin candidates return 409 so the frontend can show the merge/rename dialog.
    if (result.action === "twin_candidate") return reply.status(409).send(result);
    // Linking to an existing item writes no item: the brand index stays (create_new may add an item).
    dataChanged({ itemsUnchanged: !body.data.create_new });
    return result;
  });

  // Re-derive every item's key with the current reading rules; dry_run (default true) writes nothing.
  app.post("/api/v1/perfume/items/rekey", RL_IMPORT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = z.object({ dry_run: z.boolean().default(true) }).safeParse(req.body ?? {}); if (!body.success) return bad(reply, body.error);
    const result = await withCurrentUser(uid, (c) => rekeyItems(c, { dryRun: body.data.dry_run }));
    dataChanged();
    return result;
  });

  app.post("/api/v1/perfume/items/canonicalize-brands", RL_IMPORT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const result = await withCurrentUser(uid, (c) => canonicalizeItemBrands(c));
    dataChanged();
    return result;
  });

  // Company integrity check + repair — L.95.1b (2026-12-10).
  // dry_run:true (default): read-only, returns counts + planned repairs.
  // dry_run:false: applies K5 + K7 repairs in one transaction through the service layer (≤1/sec).
  app.post("/api/v1/perfume/companies/integrity", RL_IMPORT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = z.object({ dry_run: z.boolean().default(true) }).safeParse(req.body ?? {});
    if (!body.success) return bad(reply, body.error);
    const { dry_run } = body.data;

    return withCurrentUser(uid, async (c) => {
      const result = await runIntegrityChecks(c);
      const summary = summarize(result);

      const planned = {
        k5_to_archive: result.k5_people.map((p) => ({
          person_id: p.person_id, person_name: p.person_name,
          company_id: p.company_id, company_name: p.company_name,
        })),
        k7_vendors_to_link: result.k7_vendors.map((v) => ({
          vendor_id: v.vendor_id, vendor_name: v.vendor_name,
        })),
      };

      if (dry_run) {
        return { dry_run: true, summary, planned, applied: null };
      }

      // Apply repairs
      const k5Result = await repairK5(c, uid);
      const k7Results: Array<{ vendor_id: string; vendor_name: string; company_id: string }> = [];
      for (const v of result.k7_vendors) {
        // ≤1/sec between writes per round policy
        await new Promise((r) => setTimeout(r, 1100));
        const r2 = await repairK7LinkVendor(c, uid, v.vendor_id, v.vendor_name ?? "");
        k7Results.push({ vendor_id: v.vendor_id, vendor_name: v.vendor_name ?? "", company_id: r2.company_id });
      }

      // Re-read counts after repair
      const afterResult = await runIntegrityChecks(c);
      const afterSummary = summarize(afterResult);

      return {
        dry_run: false,
        before: summary,
        after: afterSummary,
        applied: { k5_archived_people: k5Result.archived_people, k7_linked: k7Results },
      };
    });
  });

  // The rematch reads every waiting line of every current list — minutes, not a request's worth. It runs in the
  // background (one at a time); POST answers 202 at once and GET /review/rematch reports it (measured 01:22Z and
  // 01:38Z: the request itself died with a 502 at 270 s / 173 s and nothing was saved).
  // L.134 (owner 12-12-2026 10:09 CT): audit every matched line of the lists in use — read-only, one page per call (the service
  // runs several instances, so a background job's state is not visible to the next request; measured 12-12 15:32Z).
  app.post("/api/v1/perfume/review/match-audit", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = z.object({ offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(5000).default(3000) }).safeParse(req.body ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => auditMatches(c, q.data));
  });

  app.post("/api/v1/perfume/review/rematch", RL_IMPORT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    if (rematchJob.state === "running") return reply.code(202).send(rematchJob);
    rematchJob = { state: "running", started_at: new Date().toISOString(), finished_at: null, result: null, error: null };
    void withCurrentUser(uid, (c) => rematchReview(c, uid))
      .then((result) => { rematchJob = { ...rematchJob, state: "done", finished_at: new Date().toISOString(), result }; dataChanged(); })
      .catch((e: unknown) => { rematchJob = { ...rematchJob, state: "failed", finished_at: new Date().toISOString(), error: e instanceof Error ? e.message : String(e) }; });
    return reply.code(202).send(rematchJob);
  });
  app.get("/api/v1/perfume/review/rematch", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return rematchJob;
  });

  app.post("/api/v1/perfume/rows/bulk", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const ids = z.array(z.string().uuid()).min(1).max(500);
    const body = z.discriminatedUnion("action", [
      z.object({ action: z.literal("confirm_best"), row_ids: ids }),
      z.object({ action: z.literal("link_item"), row_ids: ids, item_id: z.string().uuid() }),
      z.object({ action: z.literal("create_new"), row_ids: ids }),
      z.object({ action: z.literal("set_gender"), row_ids: ids, gender: z.enum(["M", "W", "U"]) }),
      // L.107.1 — unlink: move rows back to review and recompute suggestions.
      z.object({ action: z.literal("unlink"), row_ids: ids }),
    ]).safeParse(req.body);
    if (!body.success) return bad(reply, body.error);
    const result = await withCurrentUser(uid, (c) => bulkReview(c, uid, body.data));
    dataChanged({ itemsUnchanged: body.data.action === "confirm_best" || body.data.action === "link_item" });
    return result;
  });

  app.get("/api/v1/perfume/items/search", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = z.object({ q: z.string().max(200), gender: z.enum(["M", "W"]).optional() }).safeParse(req.query); if (!q.success) return bad(reply, q.error);
    return { items: await withCurrentUser(uid, (c) => searchItems(c, q.data.q, 25, q.data.gender ?? null)) };
  });
  app.get("/api/v1/perfume/lines/search", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = z.object({ q: z.string().max(200), gender: z.enum(["M", "W"]).optional() }).safeParse(req.query); if (!q.success) return bad(reply, q.error);
    return { lines: await withCurrentUser(uid, (c) => searchCompetitorLines(c, q.data.q, 25, q.data.gender ?? null)) };
  });
  // Owner 2026-11-17 14:04 CT: "all price boxes editable in my lists so i can change price and engine automatically
  // calculates for that item the margin etc. in all tabs." My list price (my current offer list) or my last / avg cost.
  app.put("/api/v1/perfume/mine/price", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = z.object({
      item_id: z.string().uuid().nullable().optional(), line_id: z.string().uuid().nullable().optional(),
      field: z.enum(["offer", "last_cost", "avg_cost"]), cents: z.number().int().min(0).max(10_000_000).nullable(),
    }).safeParse(req.body);
    if (!body.success) return bad(reply, body.error);
    try {
      const result = await withCurrentUser(uid, (c) => setMyPrice(c, uid, body.data));
      dataChanged({ itemsUnchanged: true });
      return { ok: true, ...result };
    } catch (e) {
      if (e instanceof MyPriceError) return reply.code(e.message === "not_on_my_list" ? 409 : 400).send({ error: e.message });
      throw e;
    }
  });
  // L.30 item 11: confirm the ticked items' "My price @ my margin" into my current offer list (one transaction).
  app.post("/api/v1/perfume/mine/confirm-prices", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = z.object({
      item_ids: z.array(z.string().uuid()).min(1).max(5000),
      target_pct: z.number().min(0).max(95).nullable().optional(), earn_pct: z.number().min(0).max(95).nullable().optional(),
    }).safeParse(req.body);
    if (!body.success) return bad(reply, body.error);
    try {
      const result = await withCurrentUser(uid, (c) => confirmPricesIntoList(c, uid, body.data));
      if (result.updated) dataChanged({ itemsUnchanged: true });
      return { ok: true, ...result };
    } catch (e) {
      if (e instanceof MyPriceError) return reply.code(409).send({ error: e.message });
      throw e;
    }
  });
  app.put("/api/v1/perfume/items/:id/internal-code", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params); if (!params.success) return bad(reply, params.error);
    const body = z.object({ internal_code: z.string().max(60).nullable() }).safeParse(req.body); if (!body.success) return bad(reply, body.error);
    await withCurrentUser(uid, (c) => setInternalCode(c, params.data.id, body.data.internal_code));
    dataChanged();
    return { ok: true };
  });

  app.get("/api/v1/perfume/grid", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    warmOwnerUid = uid;
    const q = gridQuery.safeParse(req.query); if (!q.success) return bad(reply, q.error);
    const g = await withCurrentUser(uid, (c) => buildGrid(c, { targetPct: q.data.target_pct, earnPct: q.data.earn_pct }));
    if (q.data.sort && !g.cols.some((c) => c.key === q.data.sort)) return reply.code(400).send({ error: "unknown_sort_column" });
    // Level-2 view cache: pre-sorted rows + zero-picks facets, cached per (version, view, mine, sort, dir).
    const vp = getOrBuildView(g, q.data.view as GridView, q.data.mine, q.data.sort, q.data.dir, q.data.base, q.data.match, splitPicks(q.data.comps ?? ""));
    // Per-request: text search and facet picks only; sort is already applied in vp.sorted.
    const searched = deskListRows(vp.sorted, q.data.q);
    const viewRows = q.data.carried === "1" ? searched.filter((r) => r.low_sell != null) : searched;
    const picks = { category: splitPicks(q.data.category), gender: splitPicks(q.data.gender), brand: splitPicks(q.data.brand), size: splitPicks(q.data.size), vendor: splitPicks(q.data.vendor), group: splitPicks(q.data.group) };
    const hasPicksArr = [...picks.category, ...picks.gender, ...picks.brand, ...(picks.size ?? []), ...(picks.vendor ?? [])];
    const rows = hasPicksArr.length > 0 ? filterFacets(viewRows, picks) : viewRows;
    const facets = hasPicksArr.length > 0 ? gridFacets(viewRows, picks) : vp.facets0;
    return { cols: g.cols, total: rows.length, rows: rows.slice(q.data.offset, q.data.offset + q.data.limit), facets, rules: g.rules, vendors: g.vendors, target_pct: g.target_pct, earn_pct: g.earn_pct, measured_at: new Date().toISOString() };
  });
  app.get("/api/v1/perfume/export.xlsx", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = gridQuery.extend({ cols: z.string().max(8000).optional() }).safeParse(req.query); if (!q.success) return bad(reply, q.error);
    const g = await withCurrentUser(uid, (c) => buildGrid(c, { targetPct: q.data.target_pct, earnPct: q.data.earn_pct }));
    const sortKey = q.data.sort && g.cols.some((c) => c.key === q.data.sort) ? q.data.sort : undefined;
    const vp = getOrBuildView(g, q.data.view as GridView, q.data.mine, sortKey, q.data.dir, q.data.base, q.data.match, splitPicks(q.data.comps ?? ""));
    const searched = deskListRows(vp.sorted, q.data.q);
    const viewRows = q.data.carried === "1" ? searched.filter((r) => r.low_sell != null) : searched;
    const rows = filterFacets(viewRows, { category: splitPicks(q.data.category), gender: splitPicks(q.data.gender), brand: splitPicks(q.data.brand), size: splitPicks(q.data.size), vendor: splitPicks(q.data.vendor), group: splitPicks(q.data.group) });
    const want = q.data.cols ? q.data.cols.split(",") : null;
    const picked = want ? want.map((k) => g.cols.find((c) => c.key === k)).filter((c): c is NonNullable<typeof c> => Boolean(c)) : g.cols;
    // List analysis = the owner's PERFUME ENGINE FORMATS.xlsx, every column of it, always (owner 2026-11-15 13:17 CT:
    // "the engines i uploaded … what did you remove? i am also missing the markup etc."). The screen hides the
    // purchase / cost columns while no inventory upload fills them; the workbook never drops them — they carry the
    // Margin / Markup / New Margin formulas, live as soon as a LAST COST is typed.
    const shown = q.data.view === "analysis"
      ? g.cols.filter((c) => (picked.some((p) => p.key === c.key) || ANALYSIS_ENGINE_KEYS.has(c.key)) && !ANALYSIS_MATCH_EXTRAS.has(c.key))
      : picked;
    const { cols, added } = exportColumnsWithInputs(q.data.view === "analysis" ? shown : withUpcColumns(shown), g.cols);
    const buf = await exportWorkbook(cols, rows, g.rules, `TIO ${q.data.view}`, added);
    const stamp = new Date().toISOString().slice(0, 10);
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", `attachment; filename="TIO-Perfumes-${q.data.view}-${stamp}.xlsx"`)
      .send(buf);
  });
}


// ─── L.73.2 Tester Engine ──────────────────────────────────────────────────

export async function registerTesterRoutes(app: FastifyInstance) {
  app.get("/api/v1/perfume/desk/testers", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => listTesters(c));
  });

  app.put("/api/v1/perfume/desk/testers/:itemId/pct-override", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const { itemId } = req.params as { itemId: string };
    const body = setTesterPctSchema.safeParse(req.body); if (!body.success) return reply.status(400).send({ error: body.error.flatten() });
    await withCurrentUser(uid, (c) => setTesterPctOverride(c, uid, itemId, body.data.pct));
    return reply.status(204).send();
  });
}


// ─── L.78 Gate 3 Integrity Snapshots ──────────────────────────────────────

export async function registerIntegritySnapshotRoutes(app: FastifyInstance) {
  app.get("/api/v1/perfume/desk/integrity-snapshots", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = z.object({ limit: z.coerce.number().min(1).max(90).optional() }).safeParse(req.query);
    if (!q.success) return reply.status(400).send({ error: q.error.flatten() });
    return withCurrentUser(uid, (c) => listIntegritySnapshots(c, q.data.limit ?? 30));
  });
}
