/**
 * PERFUME-LEADS routes — catalogs and the contacts Excel round trip (owner 2026-11-26 17:38 CT). Owner + desk_users only,
 * like every perfume route; every call runs as the desk owner (RLS perfume.is_owner()).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "./desk.routes.js";
import { contactQueryFrom, listSchema } from "./contacts.routes.js";
import { applyCleanup, applyCleanupSchema, CatalogMergeError, findCatalogDuplicates, mergeCatalogValue, previewCleanup } from "./catalog-cleanup.service.js";
import {
  addCatalogValue, applySchema, archiveCatalogValue, bulkSetCompanyType, countUntypedCompanies, reorderCatalogValues, setCatalogTaxExempt, catalogValueSchema, discardUpload, exportWorkbook, getUpload, healStaleApplies,
  LeadsError, listCatalogs, listUploads, renameCatalogValue, saveUpload, startApply, uploadSchema,
} from "./leads.service.js";
import {
  addPaymentMethod, archivePaymentMethod, listPaymentMethodsCatalog, PaymentMethodError, reorderPaymentMethods, updatePaymentMethod,
} from "./doc-catalogs.service.js";
import { bulkSetTypeSchema, CompanyTypeError, correctCompanyType, correctTypeSchema, typesBySource, typesBySourceSchema } from "./company-type-source.service.js";
import { companyHistory, historyOf } from "./leads.events.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}
const RL_READ = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_WRITE = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_UPLOAD = { bodyLimit: 30 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } } as const;
const idParam = z.object({ id: z.string().uuid() });

function fail(reply: FastifyReply, e: unknown) {
  if (e instanceof LeadsError) return reply.code(e.code === "not_found" ? 404 : 409).send({ error: e.code, message: e.message });
  throw e;
}

export async function registerPerfumeLeadsRoutes(app: FastifyInstance) {
  app.get("/api/v1/perfume/catalogs", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => listCatalogs(c));
  });
  app.post("/api/v1/perfume/catalogs", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = catalogValueSchema.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", details: b.error.flatten() });
    try { return await withCurrentUser(uid, (c) => addCatalogValue(c, uid, b.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/catalogs/:id/rename", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idParam.safeParse(req.params); const b = z.object({ value: z.string().trim().min(1).max(200) }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => renameCatalogValue(c, id.data.id, b.data.value, uid)); } catch (e) { return fail(reply, e); }
  });
  // L.60.3: computed near-duplicate detector (case/space-insensitive) across catalog_values + person_titles.
  app.get("/api/v1/perfume/catalogs/duplicates", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => findCatalogDuplicates(c));
  });
  // Owner 2026-11-27 17:35 CT: clean the catalogs — product types without genders, customer types without overlaps. Preview, then Apply.
  app.get("/api/v1/perfume/catalogs/cleanup", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => previewCleanup(c));
  });
  app.post("/api/v1/perfume/catalogs/cleanup/apply", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = applyCleanupSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => applyCleanup(c, uid, b.data.keys));
  });
  // Owner 16:57 CT: merge a duplicate value into another of the same list (carriers move with history; the merged value is archived).
  app.post("/api/v1/perfume/catalogs/:id/merge", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idParam.safeParse(req.params); const b = z.object({ into_id: z.string().uuid() }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => mergeCatalogValue(c, uid, id.data.id, b.data.into_id)); }
    catch (e) { if (e instanceof CatalogMergeError) return reply.code(e.code === "not_found" ? 404 : 400).send({ error: e.code, message: e.message }); throw e; }
  });
  // Owner 2026-11-29 18:10 CT ("licor has no sales tax"): an item category's sales tax switch.
  app.post("/api/v1/perfume/catalogs/:id/sales-tax-exempt", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idParam.safeParse(req.params); const b = z.object({ exempt: z.boolean() }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => setCatalogTaxExempt(c, id.data.id, b.data.exempt)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/catalogs/:id/archive", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idParam.safeParse(req.params); if (!id.success) return reply.code(400).send({ error: "validation_error" });
    const note = z.object({ note: z.string().max(500).optional() }).safeParse(req.body ?? {}).data?.note;
    await withCurrentUser(uid, (c) => archiveCatalogValue(c, id.data.id, uid, note));
    return { ok: true };
  });

  app.patch("/api/v1/perfume/catalogs/reorder", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = z.object({ items: z.array(z.object({ id: z.string().uuid(), sort: z.number().int().min(0).max(10000) })).min(1).max(500) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => reorderCatalogValues(c, uid, b.data.items));
  });

  // L.68.2: payment methods catalog CRUD (catalogs.payment_methods, ScentsX-scoped).
  app.get("/api/v1/perfume/payment-methods", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => listPaymentMethodsCatalog(c));
  });
  app.post("/api/v1/perfume/payment-methods", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = z.object({ name: z.string().trim().min(1).max(120), sort_order: z.number().int().min(0).max(9999).optional() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", details: b.error.flatten() });
    try { return await withCurrentUser(uid, (c) => addPaymentMethod(c, uid, b.data)); }
    catch (e) { if (e instanceof PaymentMethodError) return reply.code(e.code === "exists" ? 409 : 400).send({ error: e.code, message: e.message }); throw e; }
  });
  app.patch("/api/v1/perfume/payment-methods/:id", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.object({ id: z.string().uuid() }).safeParse(req.params);
    const b = z.object({ name: z.string().trim().min(1).max(120).optional(), sort_order: z.number().int().min(0).max(9999).optional(), is_active: z.boolean().optional() }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => updatePaymentMethod(c, id.data.id, b.data)); }
    catch (e) { if (e instanceof PaymentMethodError) return reply.code(404).send({ error: e.code, message: e.message }); throw e; }
  });
  app.post("/api/v1/perfume/payment-methods/:id/archive", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.object({ id: z.string().uuid() }).safeParse(req.params);
    if (!id.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => archivePaymentMethod(c, uid, id.data.id)); }
    catch (e) { if (e instanceof PaymentMethodError) return reply.code(404).send({ error: e.code, message: e.message }); throw e; }
  });
  app.patch("/api/v1/perfume/payment-methods/reorder", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = z.object({ items: z.array(z.object({ id: z.string().uuid(), sort_order: z.number().int().min(0).max(9999) })).min(1).max(200) }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => reorderPaymentMethods(c, b.data.items));
  });

  app.post("/api/v1/perfume/companies/bulk-set-type", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = bulkSetTypeSchema.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => bulkSetCompanyType(c, uid, b.data.kind, b.data.value, b.data.source, b.data.company_ids));
  });
  // ROUND 181.1: the owner's ruling replaces a type on file; history keeps the previous value.
  app.post("/api/v1/perfume/companies/correct-type", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = correctTypeSchema.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", details: b.error.flatten() });
    try { return await withCurrentUser(uid, (c) => correctCompanyType(c, uid, b.data)); }
    catch (e) { if (e instanceof CompanyTypeError) return reply.code(e.code === "not_found" ? 404 : 409).send({ error: e.code, message: e.message }); throw e; }
  });
  app.get("/api/v1/perfume/companies/types-by-source", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = typesBySourceSchema.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => typesBySource(c, q.data.source));
  });

  app.get("/api/v1/perfume/companies/untyped-count", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const kind = z.enum(["vendor_type", "customer_type"]).safeParse((req.query as Record<string, string>).kind ?? "");
    if (!kind.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => countUntypedCompanies(c, kind.data));
  });

  // The contacts as one Excel file (the Leads list's own filters apply), for filtering and categorizing outside the app.
  app.get("/api/v1/perfume/contacts/export.xlsx", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = listSchema.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query", details: q.error.flatten() });
    const out = await withCurrentUser(uid, (c) => exportWorkbook(c, contactQueryFrom(q.data)));
    return reply
      .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", `attachment; filename="${out.fileName}"`)
      .header("X-Rows", String(out.rows))
      .send(out.buf);
  });

  // Upload → preview (the browser reads the workbook and sends each sheet's cells). Nothing but the upload is written.
  app.post("/api/v1/perfume/contacts/uploads", RL_UPLOAD, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = uploadSchema.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", details: b.error.issues.slice(0, 5) });
    return withCurrentUser(uid, (c) => saveUpload(c, uid, b.data));
  });
  app.get("/api/v1/perfume/contacts/uploads", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    await healStaleApplies(uid);
    return withCurrentUser(uid, async (c) => ({ uploads: await listUploads(c) }));
  });
  app.get("/api/v1/perfume/contacts/uploads/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idParam.safeParse(req.params); if (!id.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => getUpload(c, id.data.id)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/contacts/uploads/:id/apply", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idParam.safeParse(req.params); const b = applySchema.safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await startApply(uid, id.data.id, b.data); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/contacts/uploads/:id/discard", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idParam.safeParse(req.params); if (!id.success) return reply.code(400).send({ error: "validation_error" });
    await withCurrentUser(uid, (c) => discardUpload(c, id.data.id));
    return { ok: true };
  });

  // History (who / when) and the reverse links of a contact: its trades (offered by it or sold to it).
  app.get("/api/v1/perfume/contacts/:id/history", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idParam.safeParse(req.params); if (!id.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, async (c) => ({ events: await companyHistory(c, id.data.id) }));
  });
  app.get("/api/v1/perfume/contacts/:id/trades", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idParam.safeParse(req.params); if (!id.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, async (c) => ({ trades: (await c.query(
      `SELECT t.id, t.item, t.brand, t.stage, t.buy_cents, t.sell_cents, t.qty, t.updated_at,
              CASE WHEN t.from_company_id = $1 THEN 'offered by them' ELSE 'offered to them' END AS side, b.status AS buyer_status, b.offer_cents
         FROM perfume.trades t LEFT JOIN perfume.trade_buyers b ON b.trade_id = t.id AND b.company_id = $1 AND b.archived_at IS NULL
        WHERE t.archived_at IS NULL AND (t.from_company_id = $1 OR b.id IS NOT NULL) ORDER BY t.updated_at DESC LIMIT 200`, [id.data.id])).rows }));
  });
  for (const [path, entity] of [["trades", "trade"], ["campaigns", "campaign"], ["segments", "segment"], ["catalogs", "catalog_value"]] as const) {
    app.get(`/api/v1/perfume/${path}/:id/history`, RL_READ, async (req, reply) => {
      const uid = await ownerOnly(req, reply); if (!uid) return;
      const id = idParam.safeParse(req.params); if (!id.success) return reply.code(400).send({ error: "validation_error" });
      return withCurrentUser(uid, async (c) => ({ events: await historyOf(c, entity, id.data.id) }));
    });
  }
}
