/**
 * PERFUME-CONTACTS routes — /api/v1/perfume/contacts/* and /api/v1/perfume/prospects/*. Owner + desk user only, like every
 * perfume route (RLS perfume.is_owner() underneath).
 *
 * Owner 2026-11-25 22:04 / 22:11 CT — the contacts database (vendors, customers, both; how, where and when each started).
 * Owner 2026-11-25 22:09 CT — "Yes ask for it and I want is possible all the data": Google business search, full fields.
 * Research session ROUND P1.4 #5 — the first batch is one city (Nuevo Laredo); the full matrix only after a finished one.
 */
import { reversalBody, reverseSweepWrites } from "./phone-sweep-reversal.service.js";
import { applySort, sortApplySchema, sortQueue } from "./sort-contacts.service.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "./desk.routes.js";
import { emptyTally, importRecords, importRecordSchema } from "./contacts.import.js";
import { googleKey, GoogleProspectsNotConfigured, PERFUME_PROSPECT_FIELD_MASK } from "./google-prospects.js";
import {
  batchPlan, batchRunning, contactCounts, roleCountsInView, contactFacets, FIRST_RUN_CITY, getContact, listContacts, listRuns, singleSearch, startBatch, stopBatch,
} from "./contacts.service.js";
import { applyNameFixes, applyNameFixesSchema, previewNameFixes } from "./company-names.service.js";
import { deleteContacts, deleteContactsSchema, deleteNoCompanyNameEntries, deleteNoNameSchema, restoreContacts } from "./contact-delete.service.js";
import { approveCompanies, approveSchema, DirectBrandAsCustomerError, unapproveCompanies, unapproveSchema } from "./lead-approval.service.js";
import { findContactInfo, findContactInfoSchema, unreachableCounts } from "./contact-enrich.service.js";
import { SisterLinkedError, companyLocations, duplicateGroups, mergeCompanies, mergeDuplicateGroups, mergeOneSchema, mergeSchema, mergeSamePeople, mergeSamePeopleAll } from "./company-merge.service.js";
import { confirmDuplicates, decideSchema, dismissDuplicates, listRecommendations, scanDuplicates } from "./duplicate-detector.service.js";
import { companyDuplicates } from "./company-duplicates.service.js";
import { vendorRanking } from "../scentsx/vendor-ranking.service.js";
import { fillFromMail, listNoCompanyName, listNoCompanyNameRecommendations, mailFillSchema } from "./mail-fill.service.js";
import { removedLog } from "./removed-log.service.js";
import { assignPeopleSchema, assignPeopleToCompany, listContactsView } from "./leaked-emails.service.js";
import { completenessQuery, contactsCompleteness, exportCompanies, exportQuery, pageView, viewPageQuery, exportArchivedCompanies } from "./contacts-export.service.js";
import { assignBody, assignSalesperson, companySalesperson, createSalesperson, listSalespeople, salesBySalesperson, salespersonBody, salespersonCustomers, salespersonPatch,
  SalespersonInvalid, salesRepQuery, updateSalesperson } from "./salespeople.service.js";
import { byMonthQuery, byYearQuery, companyTier, customerRanking, historyImportSchema, importPurchaseHistory, rankingQuery, relinkPurchaseHistory, salesByCustomerByMonth, salesByCustomerByYear } from "./customer-ranking.service.js";
import { unassignedSuggest, unassignedSuggestQuery } from "./unassigned-suggest.service.js";
import { listPersonDuplicates, mergePhoneCardGroup, mergePeoplePair } from "./person-duplicates.service.js";
import { strictAssignPhoneCards, mergeDuplicatePhoneContacts } from "./phone-contacts.service.js";
import { namePeople } from "./name-people.service.js";
import { contactsForList, forListQuery } from "./company-business-type.service.js";
import { phoneSweepBody, sweepPhoneRegions } from "./phone-sweep.service.js";
import { autoAssignOwnDomain, ownDomainBody } from "./own-domain-assign.service.js";
import { decideMany, decideManyBody, listProposals, decideRelation, decideRelationBody, linkCandidatesAsSisters, linkCompanies, listRelations, mergesOfDay, mergesQuery, relationBody, RELATION_ERROR_STATUS,
  RelationError, voidRelation, voidRelationBody } from "./company-relations.service.js";
import { dedupeAllPeople, dedupeBody, MergeOneError, mergeOneBody, mergePeopleOne, unmergeOneBody, unmergePeopleOne } from "./people-merge-one.service.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}

const RL_READ = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_SEARCH = { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } } as const;
const RL_WRITE_ONE = { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } } as const;
export const listSchema = z.object({
  role: z.enum(["vendor", "customer", "both", "none", "all"]).optional(),
  // Owner 2026-11-28 14:30 CT: Leads = not approved yet; Customers / Vendors = approved only.
  stage: z.enum(["lead", "approved", "deleted", "all"]).optional(),
  origin: z.enum(["mine", "research", "phone", "email", "leaked"]).optional(),
  q: z.string().max(200).optional(),
  source: z.string().max(120).optional(),
  country: z.string().max(60).optional(),
  // Several values per box, "|"-separated (a city name can hold a comma).
  countries: z.string().max(4000).optional(), states: z.string().max(4000).optional(), cities: z.string().max(8000).optional(),
  categories: z.string().max(4000).optional(), sources: z.string().max(2000).optional(), hows: z.string().max(2000).optional(),
  regions: z.string().max(4000).optional(), ctypes: z.string().max(4000).optional(), vtypes: z.string().max(2000).optional(),
  segments: z.string().max(4000).optional(), statuses: z.string().max(400).optional(), shows: z.string().max(8000).optional(), reach: z.string().max(200).optional(), research: z.string().max(60).optional(),
  kinds: z.string().max(2000).optional(),
  relationships: z.string().max(2000).optional(), industries: z.string().max(2000).optional(), tags: z.string().max(4000).optional(),
  title_ids: z.string().max(4000).optional(), divisions: z.string().max(4000).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  sort: z.enum(["recent", "code"]).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
const searchSchema = z.object({
  query: z.string().trim().min(2).max(120),
  city: z.string().trim().max(120).optional(),
  state: z.string().trim().max(120).optional(),
  country: z.string().trim().max(60).optional(),
  max: z.number().int().min(1).max(60).optional(),
});
const runSchema = z.object({ city: z.string().trim().max(160) });
const importSchema = z.object({ records: z.array(importRecordSchema).min(1).max(500) });
const RL_IMPORT = { bodyLimit: 8 * 1024 * 1024, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } } as const;

/** The list query with every "|"-separated box split into its values (the list and the Excel download read the same filters). */
export function contactQueryFrom(d: z.infer<typeof listSchema>) {
  const many = (v?: string) => (v ? v.split("|").map((x) => x.trim()).filter(Boolean).slice(0, 300) : undefined);
  return { ...d, countries: many(d.countries), states: many(d.states), cities: many(d.cities),
    categories: many(d.categories), sources: many(d.sources), hows: many(d.hows), regions: many(d.regions),
    ctypes: many(d.ctypes), vtypes: many(d.vtypes), segments: many(d.segments), statuses: many(d.statuses),
    shows: many(d.shows), reach: many(d.reach), research: many(d.research), kinds: many(d.kinds),
    relationships: many(d.relationships), industries: many(d.industries), tags: many(d.tags),
    title_ids: many(d.title_ids), divisions: many(d.divisions) };
}

/** Owner 2026-11-28 19:49 CT ("it takes forever to delete"): the duplicate re-scan reads every company (measured 19.5 s once) and ran
 *  inside each delete / merge / create before the answer came back. It now runs right after the answer, on its own connection — one
 *  at a time; asked again while one runs, it runs once more after. The duplicate list is fresh a few seconds later, the click is not held. */
let scanRunning = false, scanAgain = false;
export function rescanDuplicatesSoon(uid: string, log?: { error: (o: object, m: string) => void }) {
  if (scanRunning) { scanAgain = true; return; }
  scanRunning = true;
  setImmediate(async () => {
    try { do { scanAgain = false; await withCurrentUser(uid, (c) => scanDuplicates(c)); } while (scanAgain); }
    catch (e) { log?.error({ err: (e as Error).message }, "perfume duplicate re-scan failed"); }
    finally { scanRunning = false; }
  });
}

export async function registerPerfumeContactsRoutes(app: FastifyInstance) {
  app.get("/api/v1/perfume/contacts", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = listSchema.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query", details: q.error.flatten() });
    // ROUND 144.3: a text search finds every company that exists; each row carries record_state.
    const query = { ...contactQueryFrom(q.data), any_state: true };
    // Owner 2026-11-28 19:49 CT "I need more speed": the four reads run side by side (each its own read-only connection) instead of one after another.
    const [counts, in_view, facets, list] = await Promise.all([
      withCurrentUser(uid, (c) => contactCounts(c)), withCurrentUser(uid, (c) => roleCountsInView(c, query)),
      withCurrentUser(uid, (c) => contactFacets(c, query)), withCurrentUser(uid, (c) => listContacts(c, query)),
    ]);
    return { counts, in_view, facets, ...list };
  });
  // ROUND 182.1 — who a list goes to: the side, then the business types of that side. Read only; nothing is sent from here.
  app.get("/api/v1/perfume/contacts/for-list", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = forListQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "invalid_query", details: q.error.flatten() });
    return withCurrentUser(uid, (c) => contactsForList(c, q.data));
  });

  // ROUND L.31 M18 E3 — salespeople, a customer's salesperson (with history), sales / commission by salesperson (read only).
  const spFail = (reply: FastifyReply, e: unknown) => { if (e instanceof SalespersonInvalid) return reply.code(400).send({ error: "invalid", message: e.message }); throw e; };
  app.get("/api/v1/perfume/salespeople", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, async (c) => ({ salespeople: await listSalespeople(c) }));
  });
  app.post("/api/v1/perfume/salespeople", RL_WRITE_ONE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = salespersonBody.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid", issues: b.error.issues });
    try { return reply.code(201).send(await withCurrentUser(uid, (c) => createSalesperson(c, uid, b.data))); } catch (e) { return spFail(reply, e); }
  });
  app.patch("/api/v1/perfume/salespeople/:id", RL_WRITE_ONE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = salespersonPatch.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid", issues: b.error.issues });
    try { return await withCurrentUser(uid, (c) => updateSalesperson(c, id.data, b.data)); } catch (e) { return spFail(reply, e); }
  });
  app.post("/api/v1/perfume/salespeople/assign", RL_WRITE_ONE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = assignBody.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "invalid", issues: b.error.issues });
    try { return await withCurrentUser(uid, (c) => assignSalesperson(c, uid, b.data)); } catch (e) { return spFail(reply, e); }
  });
  app.get("/api/v1/perfume/companies/:id/salesperson", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    return withCurrentUser(uid, (c) => companySalesperson(c, id.data));
  });
  app.get("/api/v1/perfume/salespeople/report", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = salesRepQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid", issues: q.error.issues });
    return withCurrentUser(uid, (c) => salesBySalesperson(c, q.data));
  });
  app.get("/api/v1/perfume/salespeople/report/customers", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const raw = req.query as { salesperson_id?: string };
    const sp = raw.salesperson_id && raw.salesperson_id !== "unassigned" ? z.string().uuid().safeParse(raw.salesperson_id) : { success: true as const, data: null };
    if (!sp.success) return reply.code(400).send({ error: "invalid_salesperson" });
    const q = salesRepQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid", issues: q.error.issues });
    return withCurrentUser(uid, async (c) => ({ customers: await salespersonCustomers(c, sp.data, q.data) }));
  });
  // ROUND P1.31 L1 (owner 15:45 CT item 10): customer ranking A/B/C on purchases (history import has no balances — owner 14:12 CT).
  app.get("/api/v1/perfume/customers/ranking", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = rankingQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, (c) => customerRanking(c, q.data));
  });
  // L.43.1 — sales by customer by month (source: customer_purchase_history + ScentsX books when present).
  app.get("/api/v1/perfume/customers/sales-by-month", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = byMonthQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, (c) => salesByCustomerByMonth(c, q.data));
  });
  // L.43.1 — sales by customer by year — last 5 calendar years side by side + growth %.
  app.get("/api/v1/perfume/customers/sales-by-year", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = byYearQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, (c) => salesByCustomerByYear(c, q.data));
  });
  // ROUND L.31 M27: vendor ranking — ScentsX bills per vendor (the books), then POs ordered / received, ABC on billed. Read only.
  app.get("/api/v1/perfume/vendors/ranking", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => vendorRanking(c));
  });
  // LEAD item 23: re-link the purchase history to companies after customers are imported or merged (owner presses it on Ranking).
  app.post("/api/v1/perfume/customers/purchase-history/relink", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => relinkPurchaseHistory(c));
  });
  app.post("/api/v1/perfume/customers/purchase-history/import", { config: { rateLimit: { max: 30, timeWindow: "1 minute" }, bodyLimit: 8 * 1024 * 1024 } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = historyImportSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message });
    return withCurrentUser(uid, (c) => importPurchaseHistory(c, uid, b.data.rows));
  });
  app.get("/api/v1/perfume/contacts/:id/tier", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    return withCurrentUser(uid, (c) => companyTier(c, id.data));
  });
  // Owner 2026-11-27 21:39 CT: delete the selected contacts that are not for the business (companies with business on file are kept).
  app.post("/api/v1/perfume/contacts/delete", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = deleteContactsSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    const r = await withCurrentUser(uid, (c) => deleteContacts(c, uid, b.data.ids)); rescanDuplicatesSoon(uid, req.log); return r;
  });
  // Owner 2026-11-28 14:30 CT: leads become customers / vendors only when approved; "Send back to leads" undoes it.
  app.post("/api/v1/perfume/contacts/approve", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = approveSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => approveCompanies(c, uid, b.data.ids, b.data.role)); }
    catch (e) { if (e instanceof DirectBrandAsCustomerError) return reply.code(400).send({ error: "direct_brand_vendor_only", message: e.message }); throw e; }
  });
  app.post("/api/v1/perfume/contacts/unapprove", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = unapproveSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => unapproveCompanies(c, uid, b.data.ids));
  });
  // Owner 2026-11-28 14:24–14:26 CT: a lead with no email or phone — find its contact info (Google Places + its own website).
  app.get("/api/v1/perfume/contacts/no-contact-info", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, async (c) => ({ configured: googleKey() != null, ...(await unreachableCounts(c)) }));
  });
  // Owner 2026-11-28 16:40 CT: the letterhead / signature read from his own mail fills blanks on the company that owns the email.
  app.post("/api/v1/perfume/contacts/fill-from-mail", RL_IMPORT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = mailFillSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error", details: b.error.issues.slice(0, 5) });
    return withCurrentUser(uid, (c) => fillFromMail(c, uid, b.data.records));
  });
  app.post("/api/v1/perfume/contacts/people/merge-same", { config: { rateLimit: { max: 4, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => mergeSamePeopleAll(c, uid));
  });
  // Owner 19:01 CT: every number, email and contact removed — the live source of his Removed Excel.
  app.get("/api/v1/perfume/contacts/removed-log", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => removedLog(c));
  });
  // Owner 20:04 / 20:05 CT: one row per contact (person or phone card), A–Z, where it came from and where it sits; Leaked emails = only=leaked.
  // L.152 (owner 12-12-2026 14:11 CT): ONE Sort contacts screen — the queue with a suggestion per row, and one apply for many rows.
  app.get("/api/v1/perfume/contacts/sort-queue", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    // ROUND 172.1a: an email or phone card at ONE company's own domain is certain — written before the queue is built, never asked.
    return withCurrentUser(uid, async (c) => { const own = await autoAssignOwnDomain(c, uid, { dry_run: false }); const q = await sortQueue(c);
      return { ...q, own_domain: { people_assigned: own.people_assigned, cards_assigned: own.cards_assigned, companies_created: own.companies_created } }; });
  });
  // ROUND 172.1a/c: the own-domain pass on demand. dry_run (default) returns the plan and writes nothing.
  app.post("/api/v1/perfume/contacts/own-domain-assign", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = ownDomainBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => autoAssignOwnDomain(c, uid, b.data));
  });
  // ROUND 180.2: every phone on file through the region resolver. dry_run (default) returns the counts and writes nothing.
  app.post("/api/v1/perfume/contacts/phones/resolve-regions", { config: { rateLimit: { max: 4, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = phoneSweepBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => sweepPhoneRegions(c, uid, b.data));
  });
  // ROUND 180.7D: undo single phone-sweep writes back to the value on file before them. dry_run (default) writes nothing.
  app.post("/api/v1/perfume/contacts/phones/resolve-regions/reverse", { config: { rateLimit: { max: 4, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = reversalBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => reverseSweepWrites(c, uid, b.data));
  });
  app.post("/api/v1/perfume/contacts/sort/apply", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = sortApplySchema.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    try { const r = await withCurrentUser(uid, (c) => applySort(c, uid, b.data)); rescanDuplicatesSoon(uid, req.log); return r; }
    catch (e) {
      if (e instanceof DirectBrandAsCustomerError) return reply.code(400).send({ error: "direct_brand_vendor_only", message: e.message });
      const m = (e as Error).message;
      if (m === "company_not_found" || m === "person_not_found") return reply.code(404).send({ error: m });
      throw e;
    }
  });
  app.get("/api/v1/perfume/contacts/view", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = viewPageQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error", message: q.error.issues[0]?.message ?? "Invalid." });
    const only = q.data.only === "leaked" ? "leaked" as const : undefined;
    // ROUND 141.1: `limit` / `cursor` page the answer (at most 2,000 rows a page); with neither, every row as before (the frontend page).
    const view = await withCurrentUser(uid, (c) => listContactsView(c, only));
    return { counts: view.counts, ...pageView(view.rows, q.data) };
  });
  // ROUND 141.1: every live company in pages of 2,000 (keyset cursor on id) — the bulk read the one-by-one GET /contacts/:id never was.
  app.get("/api/v1/perfume/contacts/companies/export", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = exportQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error", message: q.error.issues[0]?.message ?? "Invalid." });
    // ROUND 144.2: archived=1 = the set-aside companies ("Not relevant" on Sort contacts), same paging, read only.
    if (q.data.archived) return withCurrentUser(uid, (c) => exportArchivedCompanies(c, q.data));
    return withCurrentUser(uid, (c) => exportCompanies(c, q.data));
  });
  // ROUND 141.1: the one completeness count (dashboard and lead read the same numbers). Blank includes the literal "Not verified".
  app.get("/api/v1/perfume/contacts/completeness", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = completenessQuery.safeParse(req.query ?? {});
    if (!q.success) return reply.code(400).send({ error: "validation_error", message: q.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => contactsCompleteness(c, q.data));
  });
  app.post("/api/v1/perfume/contacts/people/assign", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = assignPeopleSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => assignPeopleToCompany(c, uid, b.data.ids, b.data.company_id, b.data.phone_card_ids, { title_id: b.data.title_id ?? null, division: b.data.division ?? null })); }
    catch (e) { if ((e as Error).message === "company_not_found") return reply.code(404).send({ error: "company_not_found" }); throw e; }
  });
  app.get("/api/v1/perfume/contacts/no-company-name", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const recs = (req.query as { recs?: string }).recs !== "0";
    return withCurrentUser(uid, (c) => listNoCompanyName(c, { recs }));
  });
  // Owner 2026-11-30 09:49 CT: the recommendations load on their own (slow look-up), so the list itself reloads at once after an Add.
  app.get("/api/v1/perfume/contacts/no-company-name/recommendations", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => listNoCompanyNameRecommendations(c));
  });
  app.post("/api/v1/perfume/contacts/no-company-name/delete", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = deleteNoNameSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => deleteNoCompanyNameEntries(c, uid, b.data.entries));
  });

  app.get("/api/v1/perfume/contacts/unassigned-suggest", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = unassignedSuggestQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ error: "invalid_query", details: q.error.flatten() });
    return withCurrentUser(uid, (c) => unassignedSuggest(c, q.data.field, q.data.q, q.data.limit));
  });
  app.post("/api/v1/perfume/contacts/find-contact-info", RL_SEARCH, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = findContactInfoSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    if (!googleKey()) return reply.code(503).send({ error: "google_places_key_missing" });
    // L.169: every DB step and the whole batch are timed in the log (live 12-12: batches never answered and no step was visible).
    const t0 = Date.now(); let dbMs = 0, dbCalls = 0;
    const timedDb = async <T,>(fn: (c: import("pg").PoolClient) => Promise<T>) => { const t = Date.now(); try { return await withCurrentUser(uid, (c) => fn(c)); } finally { dbMs += Date.now() - t; dbCalls++; if (Date.now() - t > 5000) req.log.warn({ ms: Date.now() - t }, "find contact info: slow db step"); } };
    try { const r = await findContactInfo(timedDb, uid, b.data); req.log.info({ ms: Date.now() - t0, dbMs, dbCalls, looked_up: r.looked_up }, "find contact info batch"); return r; }
    catch (e) {
      if (e instanceof GoogleProspectsNotConfigured) return reply.code(503).send({ error: "google_places_key_missing" });
      req.log.error({ err: (e as Error).message }, "perfume find contact info failed");
      return reply.code(502).send({ error: "find_contact_info_failed", message: (e as Error).message });
    }
  });
  app.post("/api/v1/perfume/contacts/restore", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = deleteContactsSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => restoreContacts(c, uid, b.data.ids));
  });
  // Owner 16:32 CT: one company, many contacts — duplicate companies merged into one (the others kept as its locations).
  app.get("/api/v1/perfume/contacts/duplicates", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, async (c) => { const groups = await duplicateGroups(c); return { groups: groups.length, extra: groups.reduce((s, g) => s + g.merge.length, 0), rows: groups }; });
  });
  app.post("/api/v1/perfume/contacts/duplicates/merge", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = mergeSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    const r = await withCurrentUser(uid, (c) => mergeDuplicateGroups(c, uid, b.data.keys)); rescanDuplicatesSoon(uid, req.log); return r;
  });
  // Owner 17:25 CT: click a duplicate company → pop-up with every record of it → pick the one that stays → Confirm.
  app.post("/api/v1/perfume/contacts/duplicates/merge-one", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = mergeOneSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    let merged: number;
    try { merged = await withCurrentUser(uid, (c) => mergeCompanies(c, uid, b.data.keep, b.data.ids, "duplicate companies: owner confirmed in the pop-up"));
    } catch (e) {
      if (e instanceof SisterLinkedError) return reply.code(409).send({ error: "sister_companies_linked", message: "These are linked as sister companies — they are never merged. Remove the link first if they are really one company." });
      throw e;
    }
    rescanDuplicatesSoon(uid, req.log); return { merged };
  });
  // L.108.2: company duplicates by domain, place_id, phone, or same name + same country (country-aware).
  app.get("/api/v1/perfume/contacts/companies/duplicates", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => companyDuplicates(c));
  });
  // L.110.2: move a person-as-company into the real company (merge + archive the person-company).
  app.post("/api/v1/perfume/contacts/companies/move-person", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = z.object({ person_company_id: z.string().uuid(), real_company_id: z.string().uuid() }).safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error" });
    let merged: number;
    try { merged = await withCurrentUser(uid, (c) => mergeCompanies(c, uid, b.data.real_company_id, [b.data.person_company_id], "person-as-company: moved to real company"));
    } catch (e) {
      if (e instanceof SisterLinkedError) return reply.code(409).send({ error: "sister_companies_linked", message: "These are linked as sister companies — they are never merged. Remove the link first if they are really one company." });
      throw e;
    }
    rescanDuplicatesSoon(uid, req.log); return { merged };
  });
  // ROUND 168.3 — sister companies are never merged: they are linked (company_relations). Both stay live with their own people.
  const relErr = (reply: FastifyReply, e: unknown) => {
    if (e instanceof RelationError) return reply.code(RELATION_ERROR_STATUS[e.code]).send({ error: e.code, message: e.message });
    throw e;
  };
  const idParam = z.object({ id: z.string().uuid() });
  app.get("/api/v1/perfume/companies/:id/relations", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = idParam.safeParse(req.params); if (!p.success) return reply.code(400).send({ error: "validation_error" });
    return { rows: await withCurrentUser(uid, (c) => listRelations(c, p.data.id)) };
  });
  app.post("/api/v1/perfume/companies/:id/relations", RL_WRITE_ONE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = idParam.safeParse(req.params); const b = relationBody.safeParse(req.body ?? {});
    if (!p.success || !b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => linkCompanies(c, uid, p.data.id, b.data)); } catch (e) { return relErr(reply, e); }
  });
  // ROUND 174.3 (L10): the engine's sister-company proposals in one list; link or decline several at once. Never a merge.
  app.get("/api/v1/perfume/companies/relations/proposed", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return { rows: await withCurrentUser(uid, (c) => listProposals(c)) };
  });
  app.post("/api/v1/perfume/companies/relations/decide-many", RL_WRITE_ONE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = decideManyBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => decideMany(c, uid, b.data.ids, b.data.decision));
  });
  app.post("/api/v1/perfume/companies/relations/:id/decide", RL_WRITE_ONE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = idParam.safeParse(req.params); const b = decideRelationBody.safeParse(req.body ?? {});
    if (!p.success || !b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => decideRelation(c, uid, p.data.id, b.data.decision)); } catch (e) { return relErr(reply, e); }
  });
  // DELETE = void: the row stays, the link leaves both cards.
  app.delete("/api/v1/perfume/companies/relations/:id", RL_WRITE_ONE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = idParam.safeParse(req.params); const b = voidRelationBody.safeParse(req.body ?? {});
    if (!p.success || !b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => voidRelation(c, uid, p.data.id, b.data.reason)); } catch (e) { return relErr(reply, e); }
  });
  app.post("/api/v1/perfume/contacts/duplicate-recommendations/sister", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => linkCandidatesAsSisters(c, uid, b.data.ids));
  });
  // Every company merge of a day (Chicago date), both names — Put back is the existing undo of a placement (assigned/undo-email).
  app.get("/api/v1/perfume/contacts/merges", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = mergesQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => mergesOfDay(c, q.data.day));
  });
  // Owner 17:17 CT: automatic duplicate detector — recommendations (same / similar name, phone, domain, address); the owner confirms.
  app.get("/api/v1/perfume/contacts/duplicate-recommendations", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    // The scan already runs after every import / Excel update / merge; on open it re-runs only when the last scan is over 60 minutes
    // old (measured 2026-11-27: a full scan of 3,810 live companies took 19.5 s in the owner's browser).
    return withCurrentUser(uid, async (c) => {
      const stale = (await c.query<{ stale: boolean }>(
        `SELECT coalesce(max(last_seen_at) < now() - interval '60 minutes', true) AS stale FROM perfume.duplicate_candidates`)).rows[0]!.stale;
      if (stale) rescanDuplicatesSoon(uid, req.log);
      return { ...(await listRecommendations(c)), found: null, scanned: !stale, rescanning: stale };
    });
  });
  app.post("/api/v1/perfume/contacts/duplicate-recommendations/confirm", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = decideSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    const result = await withCurrentUser(uid, (c) => confirmDuplicates(c, uid, b.data.ids, b.data.keep ?? {}));
    rescanDuplicatesSoon(uid, req.log);
    return result;
  });
  app.post("/api/v1/perfume/contacts/duplicate-recommendations/dismiss", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = decideSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => dismissDuplicates(c, uid, b.data.ids, b.data.reason));
  });
  app.get("/api/v1/perfume/contacts/:id/locations", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    return withCurrentUser(uid, async (c) => ({ locations: await companyLocations(c, id.data) }));
  });
  // ROUND P1.31 L2 (owner 15:47 CT): company names in proper format — preview, then Apply (one history row per rename).
  app.get("/api/v1/perfume/contacts/name-format/preview", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, async (c) => { const fixes = await previewNameFixes(c); return { count: fixes.length, fixes }; });
  });
  app.post("/api/v1/perfume/contacts/name-format/apply", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = applyNameFixesSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => applyNameFixes(c, uid, b.data.ids));
  });
  app.get("/api/v1/perfume/contacts/:id", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = z.string().uuid().safeParse((req.params as { id?: string }).id);
    if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const out = await withCurrentUser(uid, (c) => getContact(c, id.data));
    if (!out) return reply.code(404).send({ error: "not_found" });
    return out;
  });

  // Owner 2026-11-27 18:21 CT: "we are missing create vendor create customer, and the correct pop up and profile creator". One company
  // through the same import engine (match key / phone / domain → never a second record for a company already on file); returns its id
  // and whether it already existed, so the pop-up opens the profile either way.
  app.post("/api/v1/perfume/contacts/create", RL_WRITE_ONE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = importRecordSchema.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", details: b.error.issues.slice(0, 5) });
    return withCurrentUser(uid, async (c) => {
      let id: string | null = null, inserted = false;
      await importRecords(c, [b.data], uid, emptyTally(), (cid, ins) => { id = cid; inserted = ins; });
      // A customer / vendor the owner creates by hand is approved at once (owner 2026-11-28 14:30 CT) — imports stay leads.
      const role = (b.data as { company?: { role?: string | null } }).company?.role;
      if (id && (role === "customer" || role === "vendor" || role === "both")) await approveCompanies(c, uid, [id], role);
      return { id, existed: !inserted };
    }).then((r) => { rescanDuplicatesSoon(uid, req.log); return r; });
  });

  // The Master Database and the INEGI DENUE pull, sent from the Contacts tab in batches of up to 500 (one transaction each).
  app.post("/api/v1/perfume/contacts/import", RL_IMPORT, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = importSchema.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "invalid_records", details: body.error.issues.slice(0, 5) });
    // The duplicate detector runs after every import (owner 17:17 CT): new companies are checked against what is already on file.
    // Owner 2026-11-28 17:53 CT: duplicate PEOPLE too — every company the import touched gets its same-person rows folded together.
    return withCurrentUser(uid, async (c) => {
      const touched = new Set<string>();
      const t = await importRecords(c, body.data.records, uid, emptyTally(), (id) => { touched.add(id); });
      let people_merged = 0;
      for (const id of touched) people_merged += await mergeSamePeople(c, uid, id);
      return { ...t, people_merged };
    }).then((r) => { rescanDuplicatesSoon(uid, req.log); return r; });
  });

  app.get("/api/v1/perfume/prospects/google-plan", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const runs = await withCurrentUser(uid, (c) => listRuns(c));
    const firstDone = runs.some((r) => r["kind"] === "batch" && r["status"] === "done");
    return { configured: googleKey() != null, field_mask: PERFUME_PROSPECT_FIELD_MASK, running: batchRunning(), full_matrix_unlocked: firstDone, ...batchPlan(), runs };
  });

  app.post("/api/v1/perfume/prospects/google-search", RL_SEARCH, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = searchSchema.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "invalid_body", details: body.error.flatten() });
    try {
      return await singleSearch(uid, body.data);
    } catch (e) {
      if (e instanceof GoogleProspectsNotConfigured) return reply.code(503).send({ error: "google_places_key_missing" });
      req.log.error({ err: (e as Error).message }, "perfume google search failed");
      return reply.code(502).send({ error: "google_search_failed", message: (e as Error).message });
    }
  });

  app.post("/api/v1/perfume/prospects/google-run", RL_SEARCH, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = runSchema.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "invalid_body", details: body.error.flatten() });
    if (!googleKey()) return reply.code(503).send({ error: "google_places_key_missing" });
    if (body.data.city === "all") {
      const runs = await withCurrentUser(uid, (c) => listRuns(c));
      if (!runs.some((r) => r["kind"] === "batch" && r["status"] === "done")) {
        return reply.code(409).send({ error: "first_city_first", message: `Run ${FIRST_RUN_CITY} first and look at its result.` });
      }
    }
    try {
      const id = await startBatch(uid, { city: body.data.city });
      return { run_id: id };
    } catch (e) {
      const m = (e as Error).message;
      if (m === "google_batch_already_running") return reply.code(409).send({ error: m });
      if (m === "google_batch_unknown_city") return reply.code(400).send({ error: m });
      throw e;
    }
  });

  app.post("/api/v1/perfume/prospects/google-run/:id/stop", RL_SEARCH, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = String((req.params as { id?: string }).id ?? "");
    return { stopping: stopBatch(id) };
  });

  // L.103.1: person-level duplicates — phone card collisions and same-company same-phone people pairs.
  app.get("/api/v1/perfume/contacts/person-duplicates", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => listPersonDuplicates(c));
  });
  const mergeCardSchema = z.object({ keep_id: z.string().uuid(), archive_ids: z.array(z.string().uuid()).min(1).max(20) });
  app.post("/api/v1/perfume/contacts/person-duplicates/merge-cards", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = mergeCardSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => mergePhoneCardGroup(c, uid, b.data.keep_id, b.data.archive_ids));
  });
  const mergePeopleSchema = z.object({ keep_id: z.string().uuid(), archive_id: z.string().uuid() });
  app.post("/api/v1/perfume/contacts/person-duplicates/merge-people", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = mergePeopleSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => mergePeoplePair(c, uid, b.data.keep_id, b.data.archive_id)); }
    catch (e) { const m = (e as Error).message; if (m === "person_not_found" || m === "different_companies") return reply.code(400).send({ error: m }); throw e; }
  });

  // ROUND 167.1b (owner 12-14 16:55 CT): merge people of one company into one — every phone, email, title and the history kept;
  // merged people are archived, never deleted. people-merge-one.service.ts; guard scripts/verify-people-merge-one.mjs.
  app.post("/api/v1/perfume/people/merge-one", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = mergeOneBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => mergePeopleOne(c, uid, b.data.keep, b.data.ids)); }
    catch (e) { if (e instanceof MergeOneError) return reply.code(e.code === "person_not_found" ? 404 : 400).send({ error: e.code, message: e.message }); throw e; }
  });

  // ROUND 172.1 audit: undo one merge — the merged person back, the keeper's values back to the given subset, its phone cards back.
  app.post("/api/v1/perfume/people/unmerge-one", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = unmergeOneBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => unmergePeopleOne(c, uid, b.data)); }
    catch (e) { if (e instanceof MergeOneError) return reply.code(e.code === "person_not_found" ? 404 : e.code === "not_merged_into_keep" ? 409 : 400).send({ error: e.code, message: e.message }); throw e; }
  });
  // ROUND 172.1b: the same person twice on one company -> one, every company at once, through mergePeopleOne (the merge-one code).
  // dry_run (default) returns the groups and writes nothing.
  app.post("/api/v1/perfume/people/dedupe", { config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = dedupeBody.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => dedupeAllPeople(c, uid, b.data));
  });

  // L.105.2: bulk-assign 115 strict company suggestions through the app route.
  app.post("/api/v1/perfume/contacts/phone-cards/strict-assign", { config: { rateLimit: { max: 2, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => strictAssignPhoneCards(c, uid));
  });

  // L.105.2: auto-merge same-name same-phone card groups (the safe subset that doesn't need owner review).
  app.post("/api/v1/perfume/contacts/phone-cards/auto-merge", { config: { rateLimit: { max: 2, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => mergeDuplicatePhoneContacts(c, uid));
  });

  // R108.1: batch-name unnamed private-domain contacts from (1) mail-dump, (2) website, (3) mail display names.
  const namePeopleSchema = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });
  app.post("/api/v1/perfume/contacts/name-people", { config: { rateLimit: { max: 2, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const body = namePeopleSchema.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "invalid_body", issues: body.error.issues });
    return withCurrentUser(uid, (c) => namePeople(c, uid, { limit: body.data.limit }));
  });
}
