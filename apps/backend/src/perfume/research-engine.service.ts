/**
 * The research engine's own writes (ROUND 152.3; owner decision 12-14-2026, Option 1 of
 * docs/perfume/12-14-2026-ENGINE-NIGHT-IDENTITY-OPTIONS.md). Every function here runs inside withCurrentUser(<engine user>):
 * the statements go out as ih35_app under the engine's policies (migration 202617840900) — there is no bypass and no owner
 * session. The rules are held twice: here (so a refusal has a plain reason) and in the database (so code cannot skip them):
 *   - fill-blank: only the engine's own queued candidate, score >= 80, into a field that is NULL, empty or "Not verified";
 *   - add-person: only a person_name candidate, score >= 80, whose name the company does not have; name and title only;
 *   - every write is marked: decided_by = 'engine' on the ledger row and one perfume.lead_events row.
 * Nothing is deleted, nothing on file is changed.
 */
import { ownPageRefusalFor } from "./own-page-gate.service.js";
import { ourOwnRefusalFor } from "./our-identity.service.js";
import { GOOGLE_FIELD_SHAPE } from "./google-field-shape.js";
import { legalNameSourceOf, sameCompanyName } from "./company-display-name.js";
import { SAME_NAME_REASON, sameLegalName } from "./legal-name.rules.js";
import type pg from "pg";
import { z } from "zod";
import { companyDetailsSchema } from "./company-details.service.js";
import { logEvent } from "./leads.events.js";
import { promoteEmailNamedCompany } from "./email-named-company.js";

export const ENGINE_ROLE = "ResearchEngine";
export const ENGINE_ACTOR = "engine";
/** Score bands (ROUND 152.3): >= 80 fill a blank; 50-79 wait for the owner; < 50 rejected. */
export const APPLY_SCORE = 80;
export const QUEUE_SCORE = 50;
/** Candidate kind -> the company column the engine may fill. The trigger's list also has other_phones and zip; no candidate kind maps to them yet. */
export const ENGINE_FIELD = { phone: "phone", address: "address", city: "city", state: "state", country: "country", website: "website",
  facebook: "facebook", instagram: "instagram", zip: "zip", google_place_id: "google_place_id", maps_uri: "maps_uri",
  // ROUND 175.1: a found company name is the REGISTERED name — the engine fills a blank legal_name, never name (the owner's trade name).
  company_name: "legal_name" } as const;
type EngineKind = keyof typeof ENGINE_FIELD;

export const engineCandidateBody = z.object({ candidate_id: z.string().uuid() }).strict();
export const engineSwitchBody = z.object({ enabled: z.boolean() }).strict();
export const engineQueuedQuery = z.object({ company_id: z.string().uuid() }).strict();
export const engineExportQuery = z.object({ after: z.string().uuid().optional(), limit: z.coerce.number().int().min(1).max(500).default(500) }).strict();
/** The owner stores the engine's password as an argon2id hash made on the job host; the password itself is never sent here. */
export const engineCredentialBody = z.object({ password_hash: z.string().regex(/^\$argon2id\$v=\d+\$m=\d+,t=\d+,p=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/).max(300) }).strict();

export class EngineError extends Error {
  constructor(public readonly code: "not_found" | "bad_state" | "not_applicable" | "score_too_low" | "value_not_accepted", message: string) { super(message); }
}
export const ENGINE_ERROR_STATUS: Record<EngineError["code"], number> = { not_found: 404, bad_state: 409, not_applicable: 400, score_too_low: 409, value_not_accepted: 400 };

/** Blank on file: NULL, empty, or the placeholder "Not verified". The same rule as the trigger perfume.engine_company_blank_only(). */
export const blankOnFile = (v: unknown): boolean => v == null || String(v).trim() === "" || String(v).trim().toLowerCase() === "not verified";
export const nameKey = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();
/** What a score means for the engine. */
export const bandOf = (score: number | null): "apply" | "queue" | "reject" => (score == null || score < QUEUE_SCORE ? "reject" : score >= APPLY_SCORE ? "apply" : "queue");

type Cand = { id: string; company_id: string | null; kind: string; value: string; score: number | null; decision: string; found_by: string; source_url: string;
  source_type: string | null };
async function ownQueued(c: pg.PoolClient, id: string): Promise<Cand> {
  const cand = (await c.query<Cand>(
    `SELECT id::text, company_id::text, kind, value, score, decision, found_by, source_url, source_type FROM perfume.research_candidates WHERE id = $1::uuid FOR UPDATE`, [id])).rows[0];
  if (!cand || !cand.company_id) throw new EngineError("not_found", "That research value is not on file.");
  if (cand.found_by !== ENGINE_ACTOR) throw new EngineError("bad_state", "The engine decides only the values it found itself.");
  if (cand.decision !== "queued") throw new EngineError("bad_state", `This value is already ${cand.decision}.`);
  if (bandOf(cand.score) !== "apply") throw new EngineError("score_too_low", `Score ${cand.score ?? "none"} is under ${APPLY_SCORE}: the owner decides this one.`);
  return cand;
}
async function decide(c: pg.PoolClient, id: string, decision: "applied" | "queued" | "rejected", reason: string): Promise<void> {
  await c.query(`UPDATE perfume.research_candidates SET decision = $2, reason = $3, decided_at = now(), decided_by = $4 WHERE id = $1::uuid`,
    [id, decision, reason.slice(0, 2000), ENGINE_ACTOR]);
}

export type EngineWrite = { id: string; decision: "applied" | "queued" | "rejected"; wrote: boolean; field?: string; reason: string;
  /** ROUND 175.2: the company was named after an email and took its verified legal name. */
  renamed?: { from: string; to: string } };

/** Write the engine's candidate into the company's blank field. A filled field is never touched: the candidate stays queued, with why.
 *  ROUND 175.2: after any decision on a found company name, a company still NAMED AFTER AN EMAIL takes the verified legal name on file. */
export async function engineFillBlank(c: pg.PoolClient, uid: string, candidateId: string): Promise<EngineWrite> {
  const out = await fillBlankOnce(c, uid, candidateId);
  if (out.field !== "legal_name") return out;
  const companyId = (await c.query<{ company_id: string }>(
    `SELECT company_id::text FROM perfume.research_candidates WHERE id = $1::uuid`, [candidateId])).rows[0]?.company_id;
  if (!companyId) return out;
  const p = await promoteEmailNamedCompany(c, uid, companyId, "engine");
  return p.promoted ? { ...out, renamed: { from: p.from!, to: p.to! }, reason: `${out.reason}; ${p.reason}` } : out;
}

export const engineCompanyBody = z.object({ company_id: z.string().uuid() });

/** ROUND 175.2: the sweep for legal names already on file — one company named after an email takes its verified legal name. */
export async function enginePromoteEmailName(c: pg.PoolClient, uid: string, companyId: string) {
  return { company_id: companyId, ...(await promoteEmailNamedCompany(c, uid, companyId, "engine")) };
}

/** ROUND 175.2: companies named after an email (name LIKE '%@%', live), how many have a verified legal name on file (the sweep's
 *  work, 0 once it ran), and how many have a verified company name found but no legal name yet (175.3's lane) — read only. */
export async function engineEmailNamed(c: pg.PoolClient) {
  const n = (await c.query<{ named_after_email: number; with_verified_name: number }>(
    `SELECT count(*)::int AS named_after_email,
            count(*) FILTER (WHERE merged_into_id IS NULL AND coalesce(btrim(legal_name), '') <> '' AND legal_name NOT LIKE '%@%'
                               AND legal_name_source IN ('own_site', 'registry', 'mail', 'owner'))::int AS with_verified_name
       FROM perfume.contact_companies WHERE archived_at IS NULL AND name LIKE '%@%'`)).rows[0]!;
  const ready = (await c.query<{ id: string }>(
    `SELECT id::text FROM perfume.contact_companies
      WHERE archived_at IS NULL AND merged_into_id IS NULL AND name LIKE '%@%' AND coalesce(btrim(legal_name), '') <> ''
        AND legal_name NOT LIKE '%@%' AND legal_name_source IN ('own_site', 'registry', 'mail', 'owner') ORDER BY id`)).rows.map((r) => r.id);
  const found = (await c.query<{ n: number }>(
    `SELECT count(DISTINCT co.id)::int AS n FROM perfume.contact_companies co
       JOIN perfume.research_candidates rc ON rc.company_id = co.id AND rc.kind = 'company_name' AND rc.decision <> 'rejected'
        AND rc.source_type IN ('own_site', 'own_social', 'registry', 'owner_mail') AND rc.value NOT LIKE '%@%'
      WHERE co.archived_at IS NULL AND co.merged_into_id IS NULL AND co.name LIKE '%@%' AND coalesce(btrim(co.legal_name), '') = ''`)).rows[0]!.n;
  return { ...n, ready_to_rename: ready, verified_name_found_no_legal_name: found };
}

async function fillBlankOnce(c: pg.PoolClient, uid: string, candidateId: string): Promise<EngineWrite> {
  const cand = await ownQueued(c, candidateId);
  if (!(cand.kind in ENGINE_FIELD)) throw new EngineError("not_applicable", "This kind of value is not a company field the engine may fill.");
  const ours = await ourOwnRefusalFor(c, cand.kind, cand.value);   // ROUND 180.3c: our own value is wrong on any counterparty
  if (ours) { await decide(c, cand.id, "rejected", ours); return { id: cand.id, decision: "rejected", wrote: false, field: ENGINE_FIELD[cand.kind as EngineKind], reason: ours }; }
  const notOurs = await ownPageRefusalFor(c, cand);   // ROUND 180.3b: another company's page is never this one's evidence
  if (notOurs) { await decide(c, cand.id, "queued", notOurs); return { id: cand.id, decision: "queued", wrote: false, field: ENGINE_FIELD[cand.kind as EngineKind], reason: notOurs }; }
  const field = ENGINE_FIELD[cand.kind as EngineKind];
  let value: string;
  const shape = GOOGLE_FIELD_SHAPE[field];
  if (shape) {
    value = cand.value.trim();
    if (!shape.test(value)) throw new EngineError("value_not_accepted", `This is not a Google ${field.replace(/_/g, " ")}.`);
    if (field === "google_place_id") {
      // The listing is already another company's (unique on file): a duplicate for the owner to look at, never a second holder.
      const other = (await c.query<{ name: string }>(
        `SELECT name FROM perfume.contact_companies WHERE google_place_id = $1 AND id <> $2::uuid LIMIT 1`, [value, cand.company_id])).rows[0];
      if (other) {
        const reason = `this Google listing is already on "${other.name}": the owner decides whether they are one company`;
        await decide(c, cand.id, "queued", reason);
        return { id: cand.id, decision: "queued", wrote: false, field, reason };
      }
    }
  } else if (field === "legal_name") {
    // The registered name counts only from the company's own site / social page, an official registry or the owner's own mail.
    if (!legalNameSourceOf(cand.source_type)) {
      const reason = "a legal name is taken only from the company's own site, an official registry or the owner's mail: the owner decides";
      await decide(c, cand.id, "queued", reason);
      return { id: cand.id, decision: "queued", wrote: false, field, reason };
    }
    // ROUND 175.3: the trade name written another way is not a registered name to add — except a registry's own form of it.
    if (cand.source_type !== "registry") {
      const trade = (await c.query<{ name: string | null }>(`SELECT name FROM perfume.contact_companies WHERE id = $1::uuid`, [cand.company_id])).rows[0]?.name ?? null;
      if (sameLegalName(cand.value, trade)) {
        await decide(c, cand.id, "rejected", SAME_NAME_REASON);
        return { id: cand.id, decision: "rejected", wrote: false, field, reason: SAME_NAME_REASON };
      }
    }
    const parsed = companyDetailsSchema.safeParse({ legal_name: cand.value });
    if (!parsed.success) throw new EngineError("value_not_accepted", parsed.error.issues[0]?.message ?? "This value does not fit the field.");
    value = String(parsed.data.legal_name ?? "").trim();
  } else {
    const parsed = companyDetailsSchema.safeParse({ [field]: cand.value });
    if (!parsed.success) throw new EngineError("value_not_accepted", parsed.error.issues[0]?.message ?? "This value does not fit the field.");
    value = String((parsed.data as Record<string, unknown>)[field] ?? "").trim();
  }
  if (!value) throw new EngineError("value_not_accepted", "This value is empty.");
  const co = (await c.query<{ on_file: string | null }>(
    `SELECT ${field} AS on_file FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE`, [cand.company_id])).rows[0];
  if (!co) throw new EngineError("not_found", "The company of this value is not on file.");
  if (!blankOnFile(co.on_file)) {
    if (String(co.on_file).trim() === value || (field === "legal_name" && sameCompanyName(co.on_file, value))) {
      const reason = "confirms the value on file";
      await decide(c, cand.id, "applied", reason);
      return { id: cand.id, decision: "applied", wrote: false, field, reason };
    }
    const reason = `the field already has a value; the engine fills blank fields only (score ${cand.score})`;
    await decide(c, cand.id, "queued", reason);
    return { id: cand.id, decision: "queued", wrote: false, field, reason };
  }
  // The WHERE repeats the blank rule; the trigger holds it again.
  const legal = field === "legal_name";
  const res = await c.query(
    `UPDATE perfume.contact_companies SET ${field} = $2${legal ? ", legal_name_source = $3" : ""}, updated_at = now()
      WHERE id = $1::uuid AND archived_at IS NULL AND (${field} IS NULL OR btrim(${field}) = '' OR lower(btrim(${field})) = 'not verified')`,
    legal ? [cand.company_id, value, legalNameSourceOf(cand.source_type)] : [cand.company_id, value]);
  if ((res.rowCount ?? 0) !== 1) throw new EngineError("bad_state", "The field was not blank any more.");
  await logEvent(c, uid, { entity: "company", entity_id: cand.company_id!, company_id: cand.company_id, action: "engine_filled_blank",
    detail: { field, to: value, was: co.on_file ?? null, candidate_id: cand.id, source_url: cand.source_url, score: cand.score } });
  const reason = `filled the blank ${field} (score ${cand.score})`;
  await decide(c, cand.id, "applied", reason);
  return { id: cand.id, decision: "applied", wrote: true, field, reason };
}

/** Add the person the engine found (name, and the title found on the same page if there is exactly one). Never a second person with that name. */
export async function engineAddPerson(c: pg.PoolClient, uid: string, candidateId: string): Promise<EngineWrite & { person_id?: string }> {
  const cand = await ownQueued(c, candidateId);
  if (cand.kind !== "person_name") throw new EngineError("not_applicable", "Only a person's name can be added as a person.");
  const notOurs = await ownPageRefusalFor(c, cand);
  if (notOurs) { await decide(c, cand.id, "queued", notOurs); return { id: cand.id, decision: "queued", wrote: false, reason: notOurs }; }
  const name = cand.value.trim().replace(/\s+/g, " ");
  if (name.length < 3 || name.length > 200) throw new EngineError("value_not_accepted", "This is not a usable name.");
  const co = (await c.query(`SELECT 1 FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE`, [cand.company_id])).rows[0];
  if (!co) throw new EngineError("not_found", "The company of this value is not on file.");
  const people = (await c.query<{ name: string | null }>(`SELECT name FROM perfume.contact_people WHERE company_id = $1::uuid`, [cand.company_id])).rows;
  if (people.some((p) => p.name && nameKey(p.name) === nameKey(name))) {
    const reason = "confirms the person on file";
    await decide(c, cand.id, "applied", reason);
    return { id: cand.id, decision: "applied", wrote: false, reason };
  }
  // A title is taken only when the same page gave the engine exactly one for this company: two people on one page cannot be told apart here.
  const titles = (await c.query<{ value: string }>(
    `SELECT value FROM perfume.research_candidates
      WHERE company_id = $1::uuid AND kind = 'person_title' AND found_by = $2 AND source_url = $3 AND source_url <> '' AND decision <> 'rejected'`,
    [cand.company_id, ENGINE_ACTOR, cand.source_url])).rows;
  const names = (await c.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM perfume.research_candidates WHERE company_id = $1::uuid AND kind = 'person_name' AND found_by = $2 AND source_url = $3`,
    [cand.company_id, ENGINE_ACTOR, cand.source_url])).rows[0];
  const title = titles.length === 1 && Number(names?.n ?? 0) === 1 ? titles[0]!.value.trim().slice(0, 200) : null;
  const person = (await c.query<{ id: string }>(
    `INSERT INTO perfume.contact_people (company_id, name, title, found_in, created_by) VALUES ($1::uuid, $2, $3, 'engine', $4::uuid) RETURNING id::text`,
    [cand.company_id, name, title, uid])).rows[0]!;
  await logEvent(c, uid, { entity: "person", entity_id: person.id, company_id: cand.company_id, action: "engine_added_person",
    detail: { name, title, candidate_id: cand.id, source_url: cand.source_url, score: cand.score } });
  const reason = `added the person${title ? ` with title "${title}"` : ""} (score ${cand.score})`;
  await decide(c, cand.id, "applied", reason);
  return { id: cand.id, decision: "applied", wrote: true, person_id: person.id, reason };
}

/** The engine's own queued values for one company — the ids it needs to call fill-blank / add-person. */
/** ROUND 175.3: company_name candidates by decision and source, and how many live companies carry a legal name — read only, so a
 *  round's before / after is measured on live data without the owner's session. legal_name is counted only once the column exists. */
export async function engineNameSummary(c: pg.PoolClient) {
  const byDecision = (await c.query<{ decision: string; source_type: string; n: number }>(
    `SELECT decision, source_type, count(*)::int AS n FROM perfume.research_candidates WHERE kind = 'company_name' GROUP BY 1, 2 ORDER BY 1, 2`)).rows;
  const hasLegal = (await c.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = 'perfume' AND table_name = 'contact_companies' AND column_name = 'legal_name'`)).rowCount === 1;
  const legal = hasLegal ? (await c.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM perfume.contact_companies WHERE archived_at IS NULL AND coalesce(btrim(legal_name), '') <> ''`)).rows[0]!.n : null;
  // The trade name written another way and still queued (the 175.3 guard's --live check): 0 once the one pass ran.
  const queued = (await c.query<{ value: string; name: string | null }>(
    `SELECT rc.value, co.name FROM perfume.research_candidates rc JOIN perfume.contact_companies co ON co.id = rc.company_id
      WHERE rc.kind = 'company_name' AND rc.decision = 'queued' AND rc.source_type IS DISTINCT FROM 'registry' AND co.archived_at IS NULL`)).rows;
  const sameName = queued.filter((r) => sameLegalName(r.value, r.name)).length;
  return { company_name: byDecision, companies_with_legal_name: legal, legal_name_column: hasLegal, queued_same_name: sameName };
}
export async function engineQueued(c: pg.PoolClient, companyId: string) {
  const rows = (await c.query<{ id: string; kind: string; value: string; score: number | null; source_url: string }>(
    `SELECT id::text, kind, value, score, source_url FROM perfume.research_candidates
      WHERE company_id = $1::uuid AND found_by = $2 AND decision = 'queued' ORDER BY score DESC NULLS LAST, found_at`, [companyId, ENGINE_ACTOR])).rows;
  return { company_id: companyId, rows };
}

/**
 * ROUND 157.3: what is on file NOW, for the engine to decide against — live companies in id order, a page at a time, with their
 * live people. Read only; the engine's SELECT policies (contact_companies_engine_read, contact_people_engine_read) are what
 * lets it see these rows. Only the fields the engine compares or fills, and who the people are.
 */
export async function engineExport(c: pg.PoolClient, q: { after?: string; limit: number }) {
  const companies = (await c.query<{ id: string }>(
    `SELECT id::text, contact_code, name, legal_name, legal_name_source, role, domain, phone, other_phones, address, city, state, zip, country, website, facebook, instagram, linkedin,
            (approved_at IS NOT NULL) AS approved, source_kind
       FROM perfume.contact_companies
      WHERE archived_at IS NULL AND ($1::uuid IS NULL OR id > $1::uuid) ORDER BY id LIMIT $2`, [q.after ?? null, q.limit])).rows;
  const people = companies.length === 0 ? [] : (await c.query(
    `SELECT company_id::text, name, title, email, other_emails, phones, phone_labels FROM perfume.contact_people
      WHERE archived_at IS NULL AND company_id = ANY($1::uuid[]) ORDER BY company_id, created_at`, [companies.map((r) => r.id)])).rows;
  return { companies, people, next_after: companies.length === q.limit ? companies[companies.length - 1]!.id : null };
}

// ------------------------------------------------------------------------------------------------------------ the owner's side
export async function engineSwitchState(c: pg.PoolClient) {
  const r = (await c.query<{ enabled: boolean; updated_at: string; has_password: boolean }>(
    `SELECT s.enabled, s.updated_at, (u.password_hash IS NOT NULL) AS has_password
       FROM perfume.engine_switch s JOIN identity.users u ON u.id = s.user_id WHERE u.role::text = $1 AND u.deactivated_at IS NULL`, [ENGINE_ROLE])).rows[0];
  return r ?? null;
}
/** The off switch: enabled = false refuses the engine's next statement (perfume.is_research_engine()). */
export async function setEngineSwitch(c: pg.PoolClient, ownerUid: string, enabled: boolean) {
  const r = await c.query(`UPDATE perfume.engine_switch SET enabled = $1, updated_at = now(), updated_by = $2::uuid`, [enabled, ownerUid]);
  if ((r.rowCount ?? 0) !== 1) throw new EngineError("not_found", "The engine's switch is not on file.");
  return { enabled };
}
/** Store the engine's password hash on the engine's user row, and nowhere else. */
export async function setEngineCredential(c: pg.PoolClient, passwordHash: string) {
  const r = await c.query(`UPDATE identity.users SET password_hash = $1 WHERE role::text = $2 AND deactivated_at IS NULL`, [passwordHash, ENGINE_ROLE]);
  if ((r.rowCount ?? 0) !== 1) throw new EngineError("not_found", "The engine's user row could not be updated.");
  return { stored: true };
}
