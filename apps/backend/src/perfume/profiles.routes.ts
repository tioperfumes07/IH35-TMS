/**
 * PERFUME-PROFILES routes (owner 2026-11-26 19:12 CT). Desk owner only. Reads, plus linking a vendor to its Contacts company.
 */
import { linkedinBulkSchema, setLinkedin } from "./linkedin.service.js";
import { companyBrands } from "./company-brands.service.js";
import { companyCampaigns } from "./campaigns.service.js";
import { companyCenter, companyNotesSchema, saveCompanyNotes } from "./company-center.service.js";
import { completeTask, createTask, createTaskSchema, listCompanyTasks, myOpenTasks, reopenTask, voidTask, voidTaskSchema } from "./company-tasks.service.js";
import { linkCompanyDocument, listCompanyDocs } from "./company-docs.service.js";
import { CompanyDetailsError, companyDetailsSchema, updateCompanyDetails } from "./company-details.service.js";
import { setWebsiteStatus, websiteStatusBody, WebsiteStatusError } from "./website-status.service.js";
import { leadsHome } from "./leads-home.service.js";
import { listAssigned, unassignEmailPlacements, unassignEmailSchema, unassignPhoneContacts, unassignPersonPlacements, unassignPersonSchema, unassignSchema } from "./assigned.service.js";
import { deskHome } from "./desk-home.service.js";
import { purchasingHome } from "./purchasing-home.service.js";
import { itemsHome } from "./items-home.service.js";
import { salesHome } from "./sales-home.service.js";
import { customersHome } from "./customers-home.service.js";
import { vendorsHome } from "./vendors-home.service.js";
import { campaignsHome } from "./campaigns-home.service.js";
import { tradersHome } from "./traders-home.service.js";
import { showsHome } from "./shows-home.service.js";
import { catalogsHome } from "./catalogs-home.service.js";
import { mailHome } from "./mail-home.service.js";
import { addPerson, addPersonTitle, addPersonTitleSchema, archivePersonTitle, listPersonTitles, mergePersonTitle, renamePersonTitle, assignPhoneContacts, CompanyPeopleError, movePerson, movePersonSchema, personPatchSchema, personSchema, removePerson, removePersonSchema, setHowStarted, updatePerson } from "./company-people.service.js";
import { howStartedBulkSchema } from "./how-started.js";
import { archivePhoneContacts, mergeDuplicatePhoneContacts, contactPicker, idsSchema, importPhoneContacts, phoneImportSchema, pickerQuery, restorePhoneContacts, reviewPhoneContacts, reviewQuery, assignSchema, setPhonesSchema, setPhoneContactPhones } from "./phone-contacts.service.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth } from "../auth/session-middleware.js";
import { withCurrentUser } from "../auth/db.js";
import { deskAllowed } from "./desk.routes.js";
import { companyActivity, itemCostHistory, itemProfile, ProfileInvalid, ProfileNotFound, rememberedQuerySchema, vendorProfile, vendorRemembered } from "./profiles.service.js";
import { applyLinksSchema, applyVendorLinks, companyNameCheck, companyNameSchema, companyRoleSchema, confirmCompanyName, linkVendorCompany, renameCompany, setCompanyRole, vendorLinkPreview } from "./vendor-company.service.js";

async function ownerOnly(req: FastifyRequest, reply: FastifyReply): Promise<string | null> {
  if (!requireAuth(req, reply)) return null;
  if (String(req.user?.role ?? "") !== "Owner") { void reply.code(403).send({ error: "owner_only" }); return null; }
  const uid = req.user!.uuid;
  if (!(await deskAllowed(uid))) { void reply.code(403).send({ error: "perfume_desk_not_granted" }); return null; }
  return uid;
}
const RL_READ = { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } } as const;
const RL_WRITE = { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } } as const;
const idOf = (req: FastifyRequest) => z.string().uuid().safeParse((req.params as { id?: string }).id);
function fail(reply: FastifyReply, e: unknown) {
  if (e instanceof ProfileNotFound) return reply.code(404).send({ error: "not_found" });
  if (e instanceof ProfileInvalid) return reply.code(400).send({ error: "invalid", message: e.message });
  throw e;
}

export async function registerPerfumeProfileRoutes(app: FastifyInstance) {
  app.get("/api/v1/perfume/vendors/:id/profile", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => vendorProfile(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/vendors/:id/remembered", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const p = rememberedQuerySchema.safeParse(req.query ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => vendorRemembered(c, id.data, p.data)); } catch (e) { return fail(reply, e); }
  });
  app.patch("/api/v1/perfume/vendors/:id/company", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const p = z.object({ company_id: z.string().uuid().nullable() }).safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { await withCurrentUser(uid, (c) => linkVendorCompany(c, uid, id.data, p.data.company_id)); return { ok: true }; } catch (e) { return fail(reply, e); }
  });
  // One company record (owner 2026-11-27 17:25 CT): every supplier / competitor list linked to its company in Contacts.
  app.get("/api/v1/perfume/vendor-links/preview", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => vendorLinkPreview(c));
  });
  app.post("/api/v1/perfume/vendor-links/apply", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = applyLinksSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error", message: p.error.issues[0]?.message ?? "Invalid decisions." });
    try { return await withCurrentUser(uid, (c) => applyVendorLinks(c, uid, p.data)); } catch (e) { return fail(reply, e); }
  });
  // Leads "Convert to vendor / customer / both" + vendor / customer type (Trader …) on the one company record.
  app.patch("/api/v1/perfume/companies/:id/role", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const p = companyRoleSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error", message: p.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => setCompanyRole(c, uid, id.data, p.data)); } catch (e) { return fail(reply, e); }
  });
  // Owner 18:21 CT: the company profile's own Edit pop-up — contact fields + Relationship / Industry / Review tags / Business type.
  app.patch("/api/v1/perfume/companies/:id/details", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const p = companyDetailsSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error", message: p.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => updateCompanyDetails(c, uid, id.data, p.data)); }
    catch (e) { if (e instanceof CompanyDetailsError) return reply.code(e.code === "not_found" ? 404 : e.code === "field_not_blank" ? 409 : 400).send({ error: e.code, message: e.message }); throw e; }
  });
  // ROUND 144.3: what a check of the website found — ok / dead / parked — stored beside the website; the website is never cleared.
  app.post("/api/v1/perfume/companies/:id/website-status", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const p = websiteStatusBody.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error", message: p.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => setWebsiteStatus(c, uid, id.data, p.data)); }
    catch (e) { if (e instanceof WebsiteStatusError) return reply.code(e.code === "not_found" ? 404 : 409).send({ error: e.code, message: e.message }); throw e; }
  });
  // Owner 2026-11-28 14:05 CT: the people of a company — add, change, remove (archive) from the company profile.
  const peopleFail = (reply: FastifyReply, e: unknown) => {
    if (e instanceof CompanyPeopleError) return reply.code(e.code === "not_found" ? 404 : e.code === "email_in_use" ? 409 : 400).send({ error: e.code, message: e.message });
    throw e;
  };
  app.post("/api/v1/perfume/companies/:id/people", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const p = personSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error", message: p.error.issues[0]?.message ?? "Invalid." });
    try { return reply.code(201).send(await withCurrentUser(uid, (c) => addPerson(c, uid, id.data, p.data))); } catch (e) { return peopleFail(reply, e); }
  });
  // Owner 2026-12-11 11:42 CT: "How it started" per person, in bulk (up to 2,000 people per call).
  app.post("/api/v1/perfume/people/how-started", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = howStartedBulkSchema.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => setHowStarted(c, uid, b.data.items));
  });
  app.patch("/api/v1/perfume/people/:id", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const p = personPatchSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error", message: p.error.issues[0]?.message ?? "Invalid." });
    try { return await withCurrentUser(uid, (c) => updatePerson(c, uid, id.data, p.data)); } catch (e) { return peopleFail(reply, e); }
  });
  // Owner 2026-11-28 21:09 + 21:37 CT: the Leads home (KPIs, origin / country mix, 12-week intake vs approvals).
  app.get("/api/v1/perfume/leads/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => leadsHome(c));
  });
  app.get("/api/v1/perfume/desk/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => deskHome(c));
  });
  app.get("/api/v1/perfume/purchasing/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => purchasingHome(c));
  });
  app.get("/api/v1/perfume/items/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => itemsHome(c));
  });
  app.get("/api/v1/perfume/sales/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => salesHome(c));
  });
  // L.55 — module homes (owner 2026-11-28 21:37 CT: "every single module must follow the transp app format, a home page for each module").
  app.get("/api/v1/perfume/customers/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => customersHome(c));
  });
  app.get("/api/v1/perfume/vendors/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => vendorsHome(c));
  });
  app.get("/api/v1/perfume/campaigns/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => campaignsHome(c));
  });
  app.get("/api/v1/perfume/traders/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => tradersHome(c));
  });
  app.get("/api/v1/perfume/shows/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => showsHome(c));
  });
  app.get("/api/v1/perfume/catalogs/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => catalogsHome(c));
  });
  app.get("/api/v1/perfume/mail/home", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => mailHome(c));
  });
  // Owner 2026-11-28 21:58 CT: the person-title catalog + the divisions on file (Title and Division boxes).
  app.get("/api/v1/perfume/person-titles", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => listPersonTitles(c));
  });
  app.post("/api/v1/perfume/person-titles", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const p = addPersonTitleSchema.safeParse(req.body ?? {});
    if (!p.success) return reply.code(400).send({ error: "validation_error", message: p.error.issues[0]?.message ?? "Invalid." });
    try { return reply.code(201).send(await withCurrentUser(uid, (c) => addPersonTitle(c, uid, p.data))); } catch (e) { return peopleFail(reply, e); }
  });
  // L.60.3: rename a person title (case-insensitive duplicate check).
  app.post("/api/v1/perfume/person-titles/:id/rename", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); const b = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => renamePersonTitle(c, uid, id.data, b.data.name)); } catch (e) { return peopleFail(reply, e); }
  });
  // L.60.3: merge a person title into another (moves contact_people.title_id, unions aliases, archives merged).
  app.post("/api/v1/perfume/person-titles/:id/merge", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); const b = z.object({ into_id: z.string().uuid() }).safeParse(req.body ?? {});
    if (!id.success || !b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => mergePersonTitle(c, uid, id.data, b.data.into_id)); } catch (e) { return peopleFail(reply, e); }
  });
  // L.60.3: archive a person title (soft-delete; refused if any live people still use it).
  app.post("/api/v1/perfume/person-titles/:id/archive", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => archivePersonTitle(c, uid, id.data)); } catch (e) { return peopleFail(reply, e); }
  });
  app.post("/api/v1/perfume/people/:id/move", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const p = movePersonSchema.safeParse(req.body ?? {}); if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => movePerson(c, uid, id.data, p.data.company_id)); } catch (e) { return peopleFail(reply, e); }
  });
  // Owner 2026-11-28 15:12 CT: one search box over every person on file + the phone contacts of both phones.
  app.get("/api/v1/perfume/contact-picker", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = pickerQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, (c) => contactPicker(c, q.data));
  });
  // Owner 2026-11-28 17:24 CT: Leads › Phone contacts review — list (unassigned / assigned / deleted), delete (archive), put back,
  // assign one or several to a company.
  app.get("/api/v1/perfume/phone-contacts", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const q = reviewQuery.safeParse(req.query ?? {}); if (!q.success) return reply.code(400).send({ error: "invalid_query" });
    return withCurrentUser(uid, (c) => reviewPhoneContacts(c, q.data));
  });
  app.post("/api/v1/perfume/phone-contacts/delete", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = idsSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => archivePhoneContacts(c, uid, b.data.ids, b.data.reason));
  });
  // Owner 2026-11-28 19:48 CT: the same person entered twice in his phones → one phone contact (rule in phone-contacts.service.ts).
  app.post("/api/v1/perfume/phone-contacts/merge-duplicates", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => mergeDuplicatePhoneContacts(c, uid));
  });
  // Leads › Assigned (owner 2026-11-29 17:19 CT): everything already placed on a company, and Undo for a phone contact.
  app.get("/api/v1/perfume/assigned", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => listAssigned(c));
  });
  app.post("/api/v1/perfume/phone-contacts/unassign", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = unassignSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => unassignPhoneContacts(c, uid, b.data.ids));
  });
  app.post("/api/v1/perfume/contacts/assigned/undo-people", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = unassignPersonSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => unassignPersonPlacements(c, uid, b.data.event_ids));
  });
  app.post("/api/v1/perfume/contacts/assigned/undo-email", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = unassignEmailSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => unassignEmailPlacements(c, uid, b.data.event_ids));
  });
  app.post("/api/v1/perfume/phone-contacts/:id/phones", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = setPhonesSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => setPhoneContactPhones(c, uid, id.data, b.data.phones, b.data.reason));
  });
  app.post("/api/v1/perfume/phone-contacts/restore", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = idsSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    return withCurrentUser(uid, (c) => restorePhoneContacts(c, b.data.ids));
  });
  app.post("/api/v1/perfume/phone-contacts/assign", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = assignSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => assignPhoneContacts(c, uid, b.data.ids, b.data.company_id, { title_id: b.data.title_id ?? null, division: b.data.division ?? null })); } catch (e) { return peopleFail(reply, e); }
  });
  app.post("/api/v1/perfume/phone-contacts/import", { bodyLimit: 4 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = phoneImportSchema.safeParse(req.body ?? {}); if (!b.success) return reply.code(400).send({ error: "validation_error", details: b.error.issues.slice(0, 3) });
    return withCurrentUser(uid, (c) => importPhoneContacts(c, uid, b.data.rows));
  });
  app.post("/api/v1/perfume/people/:id/remove", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const p = removePersonSchema.safeParse(req.body ?? {}); if (!p.success) return reply.code(400).send({ error: "validation_error" });
    try { return await withCurrentUser(uid, (c) => removePerson(c, uid, id.data, p.data.reason)); } catch (e) { return peopleFail(reply, e); }
  });
  // The company's real name (owner 2026-11-27 18:32 CT): the check list, rename, and "this name is right".
  app.get("/api/v1/perfume/vendor-links/names", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    return withCurrentUser(uid, (c) => companyNameCheck(c));
  });
  app.patch("/api/v1/perfume/companies/:id/name", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const p = companyNameSchema.safeParse(req.body ?? {}); if (!p.success) return reply.code(400).send({ error: "validation_error", message: "A company needs a name." });
    try { return await withCurrentUser(uid, (c) => renameCompany(c, uid, id.data, p.data.name)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/companies/:id/name-ok", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => confirmCompanyName(c, uid, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/items/:id/profile", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => itemProfile(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/items/:id/cost-history", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => itemCostHistory(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  // M19: customer center / vendor center on the one company record — open A/R + A/P, every transaction, notes.
  app.get("/api/v1/perfume/companies/:id/center", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => companyCenter(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.put("/api/v1/perfume/companies/:id/notes", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = companyNotesSchema.safeParse(req.body); if (!b.success) return reply.code(400).send({ error: "invalid_body" });
    return withCurrentUser(uid, (c) => saveCompanyNotes(c, uid, id.data, b.data.notes));
  });
  app.get("/api/v1/perfume/contacts/:id/activity", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => companyActivity(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/companies/:id/brands", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => companyBrands(c, id.data)); } catch (e) { return fail(reply, e); }
  });

  // L.58.5 — CRM tasks per company.
  app.get("/api/v1/perfume/companies/:id/tasks", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => listCompanyTasks(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/companies/:id/tasks", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = createTaskSchema.safeParse(req.body); if (!b.success) return reply.code(400).send({ error: "invalid_body", issues: b.error.issues });
    try { return await withCurrentUser(uid, (c) => createTask(c, uid, id.data, b.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/tasks/:id/complete", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => completeTask(c, uid, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/tasks/:id/reopen", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => reopenTask(c, uid, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/tasks/:id/void", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = voidTaskSchema.safeParse(req.body); if (!b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, (c) => voidTask(c, uid, id.data, b.data.void_reason)); } catch (e) { return fail(reply, e); }
  });
  app.get("/api/v1/perfume/tasks/mine", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    try { return await withCurrentUser(uid, (c) => myOpenTasks(c, uid)); } catch (e) { return fail(reply, e); }
  });

  // L.58.6 — Document aggregation per company.
  app.get("/api/v1/perfume/companies/:id/docs", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => listCompanyDocs(c, id.data)); } catch (e) { return fail(reply, e); }
  });
  app.post("/api/v1/perfume/companies/:id/docs", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    const b = z.object({ file_id: z.string().uuid(), label: z.string().max(200).nullable().optional() }).safeParse(req.body);
    if (!b.success) return reply.code(400).send({ error: "invalid_body" });
    try { return await withCurrentUser(uid, (c) => linkCompanyDocument(c, uid, id.data, b.data.file_id, b.data.label ?? null)); } catch (e) { return fail(reply, e); }
  });

  // L.59 reverse-route: campaigns this company was sent (reverse of /campaigns/:id/companies).
  app.get("/api/v1/perfume/companies/:id/campaigns", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    try { return await withCurrentUser(uid, (c) => companyCampaigns(c, id.data)); } catch (e) { return fail(reply, e); }
  });

  // L.59 reverse-route: phone contacts assigned to this company.
  app.get("/api/v1/perfume/companies/:id/phone-contacts", RL_READ, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const id = idOf(req); if (!id.success) return reply.code(400).send({ error: "invalid_id" });
    return withCurrentUser(uid, async (c) => {
      const rows = (await c.query<{ id: string; name: string | null; phones: string[]; emails: string[]; section: string | null; assigned_at: string | null }>(
        `SELECT pc.id::text, pc.name, pc.phones, pc.emails, pc.section, pc.assigned_at::text
           FROM perfume.phone_contacts pc
          WHERE pc.assigned_company_id = $1::uuid AND pc.archived_at IS NULL
          ORDER BY pc.section NULLS LAST, pc.name NULLS LAST`, [id.data])).rows;
      return { rows };
    });
  });

  // ROUND 103.4 — LinkedIn store: bulk-upsert linkedin_* columns on contact_people.
  app.post("/api/v1/perfume/people/linkedin", RL_WRITE, async (req, reply) => {
    const uid = await ownerOnly(req, reply); if (!uid) return;
    const b = linkedinBulkSchema.safeParse(req.body ?? {});
    if (!b.success) return reply.code(400).send({ error: "validation_error", message: b.error.issues[0]?.message ?? "Invalid." });
    return withCurrentUser(uid, (c) => setLinkedin(c, uid, b.data.items));
  });
}
