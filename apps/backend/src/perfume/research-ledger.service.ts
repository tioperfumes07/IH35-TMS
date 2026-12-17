/**
 * Contact Match Engine — the research ledger (ROUND 133.3, PR-A; design 12-13-2026 §3 and §8).
 *
 * Owner 2026-12-13: "I don't know how many have been lost or disregarded because a coder is not performing the correct
 * research or is not smart enough to link." Every fact a researcher or the engine finds is written here and kept forever,
 * whether it was applied, queued or rejected; every search or page read is an attempt row, so "none" is only said when
 * the methods were really run.
 *
 * APPEND-ONLY. This file never changes a candidate's value or source and never removes a row. The only write besides
 * INSERT is the decision (decision, reason, decided_at, decided_by) — see tools/guards/research-ledger-append-only.mjs
 * and the triggers in migration 202617800900.
 */
import { logEvent } from "./leads.events.js";
import { addPerson, updatePerson } from "./company-people.service.js";
import { GOOGLE_FIELD_SHAPE } from "./google-field-shape.js";
import { ownPageRefusalFor } from "./own-page-gate.service.js";
import { ourOwnRefusalFor } from "./our-identity.service.js";
import { promoteEmailNamedCompany } from "./email-named-company.js";
import { legalNameSourceOf, sameCompanyName } from "./company-display-name.js";
import { SAME_NAME_REASON, sameLegalName } from "./legal-name.rules.js";
import type pg from "pg";
import { z } from "zod";
import { companyDetailsSchema, updateCompanyDetails } from "./company-details.service.js";
import { nameKey, sameFieldValue } from "./contact-match.rules.js";
import { isWritten, loadOnProfiles, splitTitle } from "./research-reconcile.service.js";
import { researchStatusCounts } from "./research-status.service.js";

type Db = Pick<pg.PoolClient, "query">;

export const CANDIDATE_KINDS = ["phone", "address", "city", "state", "country", "website", "facebook", "instagram", "linkedin",
  "person_name", "person_title", "company_name", "belongs_to_company", "zip", "google_place_id", "maps_uri"] as const;
import type { SourceType } from "./contact-match.rules.js";

/** The same 15 values as SourceType in contact-match.rules.ts and the table's CHECK (guard: research-ledger-append-only). */
export const SOURCE_TYPES = ["own_site", "own_social", "tenant_page", "registry", "linkedin", "owner_mail", "owner_phone_card",
  "owner_ruling", "search_summary", "directory", "people_search", "press", "import", "google_place", "numbering_plan"] as const satisfies readonly SourceType[];
/** ROUND 162.3: only the engine's google-place route writes these rows, after googlePlaceVerdict() judged the listing. */
export const ROUTE_ONLY_SOURCE_TYPES: ReadonlySet<string> = new Set(["google_place"]);
export const FOUND_BY = ["engine", "cc1", "cc2", "cc3", "lead"] as const;
export const DECISIONS = ["applied", "queued", "rejected", "superseded"] as const;
export const BULK_MAX = 500;

const uuid = z.string().uuid();
export const candidateSchema = z.object({
  company_id: uuid.nullish(),
  person_id: uuid.nullish(),
  kind: z.enum(CANDIDATE_KINDS),
  value: z.string().trim().min(1).max(2000),
  source_type: z.enum(SOURCE_TYPES),
  source_url: z.string().trim().max(2000).default(""),
  evidence_file: z.string().trim().max(1000).nullish(),
  found_at: z.string().datetime({ offset: true }).nullish(),
  found_by: z.enum(FOUND_BY),
  score: z.number().int().min(0).max(100).nullish(),
  decision: z.enum(DECISIONS).default("queued"),
  reason: z.string().trim().max(2000).nullish(),
}).refine((r) => !!r.company_id || !!r.person_id, { message: "company_id or person_id is required" });
export const candidatesBody = z.object({ candidates: z.array(candidateSchema).min(1).max(BULK_MAX) });

export const attemptSchema = z.object({
  company_id: uuid,
  method: z.string().trim().min(1).max(120),
  query: z.string().trim().max(2000).default(""),
  result_count: z.number().int().min(0).nullish(),
  at: z.string().datetime({ offset: true }).nullish(),
});
export const attemptsBody = z.object({ attempts: z.array(attemptSchema).min(1).max(BULK_MAX) });

export const decisionSchema = z.object({
  decision: z.enum(DECISIONS),
  reason: z.string().trim().max(2000).nullish(),
}).strict();

export type CandidateInput = z.infer<typeof candidateSchema>;
export type AttemptInput = z.infer<typeof attemptSchema>;
export type InsertResult = { received: number; inserted: number; duplicates: number; unknown_company: string[]; unknown_person: string[];
  /** ROUND 167.1: queued values that are the value on file in another format — stored as confirmations (applied, ledger only). */
  confirmed?: number };
export const SAME_AS_ON_FILE = "confirms the value on file (the same value written another way) — never a question";

export class AppendOnlyViolation extends Error {
  constructor(field: string) { super(`research ledger is append-only: "${field}" cannot be changed`); this.name = "AppendOnlyViolation"; }
}

/** Ids from the batch that are not in the table — reported back, never guessed or dropped silently. */
async function missingIds(c: Db, table: "contact_companies" | "contact_people", ids: string[]): Promise<Set<string>> {
  const uniq = [...new Set(ids)];
  if (!uniq.length) return new Set();
  const sql = table === "contact_companies"
    ? `SELECT id::text FROM perfume.contact_companies WHERE id = ANY($1::uuid[])`
    : `SELECT id::text FROM perfume.contact_people WHERE id = ANY($1::uuid[])`;
  const have = new Set((await c.query<{ id: string }>(sql, [uniq])).rows.map((r) => r.id));
  return new Set(uniq.filter((id) => !have.has(id)));
}

/**
 * Store found facts. The same fact from the same page (company + person + kind + value + source_url) is stored once:
 * a second insert is counted as a duplicate and the first row is left exactly as it was.
 */
export async function insertCandidates(c: Db, rows: CandidateInput[], decidedBy: string): Promise<InsertResult> {
  if (rows.length > BULK_MAX) throw new Error(`at most ${BULK_MAX} candidates per call`);
  const noCompany = await missingIds(c, "contact_companies", rows.flatMap((r) => (r.company_id ? [r.company_id] : [])));
  const noPerson = await missingIds(c, "contact_people", rows.flatMap((r) => (r.person_id ? [r.person_id] : [])));
  const ok = rows.filter((r) => !(r.company_id && noCompany.has(r.company_id)) && !(r.person_id && noPerson.has(r.person_id)));
  let inserted = 0; let confirmed = 0;
  if (ok.length) {
    // ROUND 167.1: a value equal to the one on file is never queued for the owner's eye; it is recorded as a confirmation.
    const profiles = await loadOnProfiles(c, ok.flatMap((r) => ((r.decision ?? "queued") === "queued" && r.company_id ? [r.company_id] : [])));
    const same = new Set(ok.filter((r) => {
      const on = (r.decision ?? "queued") === "queued" && r.company_id ? profiles.get(r.company_id) : undefined;
      return !!on && isWritten({ id: "", kind: r.kind, value: r.value, source_type: r.source_type }, on);
    }));
    confirmed = same.size;
    const payload = ok.map((r) => (same.has(r) ? { ...r, decision: "applied" as const, reason: SAME_AS_ON_FILE } : r)).map((r) => ({
      company_id: r.company_id ?? null, person_id: r.person_id ?? null, kind: r.kind, value: r.value, source_type: r.source_type,
      source_url: r.source_url ?? "", evidence_file: r.evidence_file ?? null, found_at: r.found_at ?? null, found_by: r.found_by,
      score: r.score ?? null, decision: r.decision ?? "queued", reason: r.reason ?? null,
    }));
    const res = await c.query(
      `INSERT INTO perfume.research_candidates
         (company_id, person_id, kind, value, source_type, source_url, evidence_file, found_at, found_by, score, decision, reason, decided_at, decided_by)
       SELECT x.company_id, x.person_id, x.kind, x.value, x.source_type, x.source_url, x.evidence_file, COALESCE(x.found_at, now()), x.found_by,
              x.score, x.decision, x.reason,
              CASE WHEN x.decision <> 'queued' THEN now() END, CASE WHEN x.decision <> 'queued' THEN $2::text END
         FROM jsonb_to_recordset($1::jsonb) AS x(company_id uuid, person_id uuid, kind text, value text, source_type text, source_url text,
              evidence_file text, found_at timestamptz, found_by text, score integer, decision text, reason text)
       ON CONFLICT DO NOTHING`,
      [JSON.stringify(payload), decidedBy]);
    inserted = res.rowCount ?? 0;
  }
  return { received: rows.length, inserted, duplicates: ok.length - inserted, unknown_company: [...noCompany], unknown_person: [...noPerson], ...(confirmed ? { confirmed } : {}) };
}

/** Store search / page-read attempts. The same company + method + query + moment is stored once. */
export async function insertAttempts(c: Db, rows: AttemptInput[]): Promise<InsertResult> {
  if (rows.length > BULK_MAX) throw new Error(`at most ${BULK_MAX} attempts per call`);
  const noCompany = await missingIds(c, "contact_companies", rows.map((r) => r.company_id));
  const ok = rows.filter((r) => !noCompany.has(r.company_id));
  let inserted = 0;
  if (ok.length) {
    const payload = ok.map((r) => ({ company_id: r.company_id, method: r.method, query: r.query ?? "", result_count: r.result_count ?? null, at: r.at ?? null }));
    const res = await c.query(
      `INSERT INTO perfume.research_attempts (company_id, method, query, result_count, at)
       SELECT x.company_id, x.method, x.query, x.result_count, COALESCE(x.at, now())
         FROM jsonb_to_recordset($1::jsonb) AS x(company_id uuid, method text, query text, result_count integer, at timestamptz)
       ON CONFLICT DO NOTHING`,
      [JSON.stringify(payload)]);
    inserted = res.rowCount ?? 0;
  }
  return { received: rows.length, inserted, duplicates: ok.length - inserted, unknown_company: [...noCompany], unknown_person: [] };
}

/**
 * Record the decision on one candidate. Only decision, reason, decided_at and decided_by are written; a request that
 * names any other field is refused before it reaches the database.
 */
export async function decideCandidate(c: Db, id: string, patch: Record<string, unknown>, decidedBy: string): Promise<{ updated: number }> {
  for (const k of Object.keys(patch)) if (k !== "decision" && k !== "reason") throw new AppendOnlyViolation(k);
  const p = decisionSchema.parse(patch);
  const res = await c.query(
    `UPDATE perfume.research_candidates SET decision = $2, reason = $3, decided_at = now(), decided_by = $4 WHERE id = $1::uuid`,
    [id, p.decision, p.reason ?? null, decidedBy]);
  return { updated: res.rowCount ?? 0 };
}

/** Everything the ledger holds for one company: its candidates (newest first) and every attempt made. */
export async function listForCompany(c: Db, companyId: string): Promise<{ company_id: string; candidates: Array<Record<string, unknown>>; attempts: Array<Record<string, unknown>> }> {
  const candidates = (await c.query(
    `SELECT id::text, company_id::text, person_id::text, kind, value, source_type, source_url, evidence_file, found_at, found_by, score,
            decision, reason, decided_at, decided_by
       FROM perfume.research_candidates WHERE company_id = $1::uuid ORDER BY found_at DESC, kind, value`, [companyId])).rows;
  const attempts = (await c.query(
    `SELECT id::text, company_id::text, method, query, result_count, at
       FROM perfume.research_attempts WHERE company_id = $1::uuid ORDER BY at DESC, method, query`, [companyId])).rows;
  return { company_id: companyId, candidates, attempts };
}

/** Counts for the dashboard: candidates by decision, by finder and by kind; attempts by method; companies touched. */
export async function ledgerSummary(c: Db): Promise<{
  candidates: number; by_decision: Record<string, number>; by_found_by: Record<string, number>; by_kind: Record<string, number>;
  attempts: number; by_method: Record<string, number>; companies_with_candidates: number; companies_with_attempts: number;
  companies: { found: number; not_public: number; not_finished: number };
}> {
  const tally = async (sql: string): Promise<Record<string, number>> =>
    Object.fromEntries((await c.query<{ k: string; n: string }>(sql)).rows.map((r) => [r.k, Number(r.n)]));
  const by_decision: Record<string, number> = { applied: 0, queued: 0, rejected: 0, superseded: 0,
    ...(await tally(`SELECT decision AS k, count(*)::text AS n FROM perfume.research_candidates GROUP BY decision`)) };
  const by_found_by = await tally(`SELECT found_by AS k, count(*)::text AS n FROM perfume.research_candidates GROUP BY found_by`);
  const by_kind = await tally(`SELECT kind AS k, count(*)::text AS n FROM perfume.research_candidates GROUP BY kind`);
  const by_method = await tally(`SELECT method AS k, count(*)::text AS n FROM perfume.research_attempts GROUP BY method`);
  const tot = (await c.query<{ cc: string; ca: string }>(
    `SELECT (SELECT count(DISTINCT company_id) FROM perfume.research_candidates)::text AS cc,
            (SELECT count(DISTINCT company_id) FROM perfume.research_attempts)::text AS ca`)).rows[0];
  const sum = (o: Record<string, number>): number => Object.values(o).reduce((s, n) => s + n, 0);
  const companies = await researchStatusCounts(c);
  return { candidates: sum(by_decision), by_decision, by_found_by, by_kind, attempts: sum(by_method), by_method,
    companies_with_candidates: Number(tot?.cc ?? 0), companies_with_attempts: Number(tot?.ca ?? 0), companies };
}

// ------------------------------------------------------------------------------------------------ the review queue (PR-D)
/** The company-profile column a candidate kind fills. Kinds not listed (people, names, "belongs to") have no column here. */
export const KIND_COLUMN = { phone: "phone", address: "address", city: "city", state: "state", country: "country", website: "website",
  facebook: "facebook", instagram: "instagram", linkedin: "linkedin",
  // ROUND 179.5: zip is in the details form; the two Google fields are written by their own shape-checked branch below.
  zip: "zip", google_place_id: "google_place_id", maps_uri: "maps_uri",
  // ROUND 175.1: a found company name is the REGISTERED name — it fills legal_name, never name (the owner's trade name).
  company_name: "legal_name" } as const;
type AppliableKind = keyof typeof KIND_COLUMN;
/** ROUND 179.5: a found person name / title fills that person's blank name / title. */
export const PERSON_FIELD = { person_name: "name", person_title: "title" } as const;
const ON_FILE_SQL = `CASE rc.kind ${Object.entries(KIND_COLUMN).map(([k, col]) => `WHEN '${k}' THEN co.${col}`).join(" ")} END`;

export const queueListQuery = z.object({
  decision: z.enum(["queued", "rejected"]).default("queued"),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
  q: z.string().trim().max(200).optional(),
});
export type QueueRow = { id: string; company_id: string | null; company: string | null; kind: string; value: string; source_type: string; source_url: string;
  score: number | null; reason: string | null; found_by: string; found_at: string; decided_at: string | null; on_file: string | null; can_apply: boolean };

/** Candidates waiting for the owner (queued) or set aside (rejected): highest score first, with the value now on file. */
export async function listQueue(c: Db, x: z.infer<typeof queueListQuery>): Promise<{ decision: string; total: number; rows: QueueRow[] }> {
  const args: unknown[] = [x.decision];
  let where = `rc.decision = $1`;
  if (x.q) { args.push(`%${x.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`); where += ` AND (co.name ILIKE $${args.length} OR rc.value ILIKE $${args.length})`; }
  const total = Number((await c.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM perfume.research_candidates rc LEFT JOIN perfume.contact_companies co ON co.id = rc.company_id WHERE ${where}`, args)).rows[0]?.n ?? 0);
  args.push(x.limit, x.offset);
  const rows = (await c.query<Omit<QueueRow, "can_apply">>(
    `SELECT rc.id::text, rc.company_id::text, co.name AS company, rc.kind, rc.value, rc.source_type, rc.source_url, rc.score, rc.reason, rc.found_by,
            rc.found_at, rc.decided_at, ${ON_FILE_SQL} AS on_file
       FROM perfume.research_candidates rc LEFT JOIN perfume.contact_companies co ON co.id = rc.company_id
      WHERE ${where}
      ORDER BY rc.score DESC NULLS LAST, rc.found_at DESC, rc.id
      LIMIT $${args.length - 1} OFFSET $${args.length}`, args)).rows;
  return { decision: x.decision, total, rows: rows.map((r) => ({ ...r, can_apply: !!r.company_id && (r.kind in KIND_COLUMN || r.kind in PERSON_FIELD) })) };
}

export const queueDecideBody = z.object({
  decision: z.enum(["applied", "rejected", "queued"]),
  reason: z.string().trim().max(1500).nullish(),
  overwrite: z.boolean().optional(),
  // ROUND 180.3b: the owner looked and says the page IS this company's. Only the owner's card sends it, never the drain.
  page_confirmed: z.boolean().optional(),
  // ROUND 145.2: ledger_only = change the decision and reason of the ledger row and nothing else. With "applied" it is a confirmation
  // (the value, or an equal one, is already on the profile) and no profile field is written; with "queued" it re-words a queued question.
  ledger_only: z.boolean().optional(),
}).strict().refine((b) => !b.ledger_only || !!b.reason?.trim(), { message: "ledger_only needs a reason" })
  .refine((b) => !(b.ledger_only && b.overwrite), { message: "ledger_only never writes: overwrite cannot be sent with it" });
export class QueueDecideError extends Error {
  constructor(public readonly code: "not_found" | "field_not_blank" | "not_applicable" | "bad_state" | "value_not_accepted" | "site_not_proven" | "our_own_value", message: string, public readonly on_file: string | null = null) { super(message); }
}

const isBlank = (v: unknown): boolean => v == null || String(v).trim() === "";
/** THE fill-blank rule: a value is written only into a blank field, unless the owner sent overwrite:true. */
export function mayWriteField(onFile: unknown, overwrite: boolean | undefined): boolean {
  return isBlank(onFile) || overwrite === true;
}

/**
 * The owner's decision on one candidate. "applied" writes the value through updateCompanyDetails — the same code path as
 * PATCH /companies/:id/details (history row included) — into a blank field only; a filled field is refused with the value on
 * file unless overwrite is true, and then the replaced value is written into the reason so nothing is lost. "rejected" sets it
 * aside; "queued" re-opens a rejected one. On the ledger row only decision, reason, decided_at and decided_by change.
 */
/**
 * ROUND 179.6 — a found person name on a company with NO people creates that person through the owner's own path (addPerson, the
 * service behind POST /companies/:id/people), with the title from one matching queued person_title when the drain found one.
 * Re-checked here under the company lock: both candidates still queued, person_name / person_title of THIS company with no person_id,
 * and the company still has no live person — a company that has one is never given a second. Both candidates are marked applied with
 * the new person's id and their evidence url; only decision / reason change on the ledger rows.
 */
export async function createPersonFromQueue(c: pg.PoolClient, uid: string, nameId: string, titleId: string | null, reason: string):
  Promise<{ person_id: string; title: string | null }> {
  type Row = { id: string; company_id: string | null; person_id: string | null; kind: string; value: string; decision: string; source_url: string | null; source_type: string | null };
  const rows = (await c.query<Row>(
    `SELECT id::text, company_id::text, person_id::text, kind, value, decision, source_url, source_type FROM perfume.research_candidates
      WHERE id = ANY($1::uuid[]) FOR UPDATE`, [[nameId, ...(titleId ? [titleId] : [])]])).rows;
  const name = rows.find((r) => r.id === nameId), title = titleId ? rows.find((r) => r.id === titleId) : undefined;
  if (!name || name.kind !== "person_name" || name.person_id || !name.company_id) throw new QueueDecideError("not_applicable", "Not a company-level person name.");
  if (titleId && (!title || title.kind !== "person_title" || title.person_id || title.company_id !== name.company_id))
    throw new QueueDecideError("not_applicable", "The title is not a company-level title of the same company.");
  // ROUND 179.9: "Name — Title" names its person; only that person gets it, and only the title part is written.
  const found = title ? splitTitle(title.value) : null;
  if (found?.title && nameKey(found.name) !== nameKey(name.value)) throw new QueueDecideError("not_applicable", "The title names another person.");
  if (name.decision !== "queued" || (title && title.decision !== "queued")) throw new QueueDecideError("bad_state", "Already decided.");
  for (const r of [name, ...(title ? [title] : [])]) {
    const refused = await ownPageRefusalFor(c, r);
    if (refused) throw new QueueDecideError("site_not_proven", refused);
  }
  const co = (await c.query(`SELECT 1 FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE`, [name.company_id])).rows[0];
  if (!co) throw new QueueDecideError("not_found", "The company of this value is not on file.");
  const n = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM perfume.contact_people WHERE company_id = $1::uuid AND archived_at IS NULL`,
    [name.company_id])).rows[0]!.n;
  if (n > 0) throw new QueueDecideError("field_not_blank", "This company already has a person: never a second one from here.");
  const { person } = await addPerson(c as unknown as Parameters<typeof addPerson>[0], uid, name.company_id,
    { name: name.value.trim().replace(/\s+/g, " "), title: found ? found.title || found.name : null });
  const pid = String(person.id);
  await logEvent(c, uid, { entity: "person", entity_id: pid, company_id: name.company_id, action: "person_created_from_research",
    detail: { name_candidate: name.id, title_candidate: title?.id ?? null, evidence: [name.source_url, title?.source_url ?? null].filter(Boolean) } });
  await decideCandidate(c, name.id, { decision: "applied", reason: `${reason} — created person ${pid}; evidence ${name.source_url}` }, uid);
  if (title) await decideCandidate(c, title.id, { decision: "applied", reason: `${reason} — title of the person ${pid} created from ${name.id}; evidence ${title.source_url}` }, uid);
  return { person_id: pid, title: person.title ?? null };
}

export async function decideQueueCandidate(c: pg.PoolClient, uid: string, id: string, body: z.infer<typeof queueDecideBody>):
  Promise<{ id: string; decision: string; reason: string | null; wrote: boolean; replaced: string | null }> {
  const cand = (await c.query<{ id: string; company_id: string | null; person_id: string | null; kind: string; value: string; decision: string; source_type: string | null; source_url: string | null }>(
    `SELECT id::text, company_id::text, person_id::text, kind, value, decision, source_type, source_url FROM perfume.research_candidates WHERE id = $1::uuid FOR UPDATE`, [id])).rows[0];
  if (!cand) throw new QueueDecideError("not_found", "That research value is not on file.");
  let reason = body.reason?.trim() || null;
  let wrote = false; let replaced: string | null = null;
  // ROUND 180.3b: a value read on a page not proven to be this company's is a question; only the owner's own yes applies it.
  if (body.decision === "applied" && !body.ledger_only && cand.decision !== "applied") {
    // ROUND 180.3c: our own phone / e-mail / domain is never a counterparty's — not even with the owner's yes or overwrite.
    const ours = await ourOwnRefusalFor(c, cand.kind, cand.value);
    if (ours) throw new QueueDecideError("our_own_value", ours);
    const refused = await ownPageRefusalFor(c, cand);
    if (refused && !body.page_confirmed) throw new QueueDecideError("site_not_proven", refused);
    if (refused) reason = `${reason ? `${reason} · ` : ""}the owner confirmed the page is this company's`.slice(0, 2000);
  }
  if (body.ledger_only) {
    // No profile field is read or written: the ledger row alone changes. A row that was already applied is never re-decided here.
    if (cand.decision === "applied" || cand.decision === "superseded") throw new QueueDecideError("bad_state", "This value was already applied.");
    if (body.decision === "queued" && cand.decision !== "queued" && cand.decision !== "rejected") throw new QueueDecideError("bad_state", "Only a queued or rejected value can be queued.");
  } else if (body.decision === "queued") {
    if (cand.decision !== "rejected") throw new QueueDecideError("bad_state", "Only a rejected value can be re-opened.");
  } else if (body.decision === "applied" && cand.kind in PERSON_FIELD) {
    // ROUND 179.5: a found person name / title fills that person's BLANK field — only a person the value names (person_id), live,
    // at this company; never a second person, never over a name or title on file (overwrite included: the owner edits a person).
    if (cand.decision === "applied") throw new QueueDecideError("bad_state", "This value was already applied.");
    const field = PERSON_FIELD[cand.kind as keyof typeof PERSON_FIELD];
    const per = cand.person_id ? (await c.query<{ name: string | null; title: string | null; company_id: string }>(
      `SELECT name, title, company_id::text FROM perfume.contact_people WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE`, [cand.person_id])).rows[0] : undefined;
    if (!per || per.company_id !== cand.company_id) throw new QueueDecideError("not_applicable", "No person on file for this value: the owner decides whether to add one.");
    const split = cand.kind === "person_title" ? splitTitle(cand.value) : null;
    const value = split?.title ? split.title : cand.value.trim();   // ROUND 179.9: "Name — Title" writes the title, not the whole text
    if (split?.title && !isBlank(per.name) && nameKey(split.name) !== nameKey(per.name)) throw new QueueDecideError("not_applicable", "The title names another person.", per.name);
    const onFile = isBlank(per[field]) ? null : String(per[field]);
    if (onFile !== null) {
      if (onFile.trim().toLowerCase() !== value.toLowerCase()) throw new QueueDecideError("field_not_blank", `This person already has a ${field}.`, onFile);
    } else {
      await updatePerson(c as unknown as Parameters<typeof updatePerson>[0], uid, cand.person_id!, { [field]: value });
      wrote = true;
    }
  } else if (body.decision === "applied" && cand.kind in GOOGLE_FIELD_SHAPE) {
    // ROUND 179.5: a Google listing id / maps link — not in the details form: its own shape check, blank only, one holder per listing.
    if (cand.decision === "applied") throw new QueueDecideError("bad_state", "This value was already applied.");
    const column = cand.kind as "google_place_id" | "maps_uri";
    const value = cand.value.trim();
    if (!GOOGLE_FIELD_SHAPE[column]!.test(value)) throw new QueueDecideError("value_not_accepted", `This is not a Google ${column.replace(/_/g, " ")}.`);
    const cur = (await c.query<{ on_file: string | null }>(
      `SELECT ${column} AS on_file FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE`, [cand.company_id])).rows[0];
    if (!cur) throw new QueueDecideError("not_found", "The company of this value is not on file.");
    if (!isBlank(cur.on_file)) {
      if (String(cur.on_file).trim() !== value) throw new QueueDecideError("field_not_blank", "This field already has a value.", String(cur.on_file));
    } else {
      if (column === "google_place_id") {
        const other = (await c.query<{ name: string }>(`SELECT name FROM perfume.contact_companies WHERE google_place_id = $1 AND id <> $2::uuid LIMIT 1`, [value, cand.company_id])).rows[0];
        if (other) throw new QueueDecideError("value_not_accepted", `This Google listing is already on "${other.name}": the owner decides whether they are one company.`);
      }
      const r = await c.query(`UPDATE perfume.contact_companies SET ${column} = $2, updated_at = now()
                                WHERE id = $1::uuid AND archived_at IS NULL AND (${column} IS NULL OR btrim(${column}) = '')`, [cand.company_id, value]);
      if ((r.rowCount ?? 0) !== 1) throw new QueueDecideError("field_not_blank", "The field was not blank any more.");
      await logEvent(c, uid, { entity: "company", entity_id: cand.company_id!, company_id: cand.company_id, action: "company_changed",
        detail: { [column]: { from: null, to: value }, candidate_id: cand.id } });
      wrote = true;
    }
  } else if (body.decision === "applied") {
    if (cand.decision === "applied") throw new QueueDecideError("bad_state", "This value was already applied.");
    // ROUND 180.3: a person's number is that person's; it is never written into the company's phone.
    if (cand.source_type === "numbering_plan" && cand.person_id) throw new QueueDecideError("not_applicable", "This number is on a person: correct it on the person.");
    if (!cand.company_id || !(cand.kind in KIND_COLUMN)) throw new QueueDecideError("not_applicable", "This kind of value is not a company field — it cannot be applied from here.");
    const column = KIND_COLUMN[cand.kind as AppliableKind];
    const cur = (await c.query<{ on_file: string | null }>(
      `SELECT ${ON_FILE_SQL} AS on_file FROM perfume.research_candidates rc JOIN perfume.contact_companies co ON co.id = rc.company_id
        WHERE rc.id = $1::uuid AND co.archived_at IS NULL FOR UPDATE OF co`, [id])).rows[0];
    if (!cur) throw new QueueDecideError("not_found", "The company of this value is not on file.");
    const onFile = isBlank(cur.on_file) ? null : String(cur.on_file);
    const legal = column === "legal_name";
    if (onFile !== null && (onFile.trim() === cand.value.trim() || (legal && sameCompanyName(onFile, cand.value)))) {
      wrote = false; // the same value is already on file: nothing to write, the candidate is simply marked applied
      // ROUND 175.2: the legal name on file confirmed — a company still named after an email takes it as its trade name.
      if (legal) wrote = (await promoteEmailNamedCompany(c, uid, cand.company_id, "owner")).promoted;
    } else {
      // ROUND 175.1: a legal name on file is never replaced, overwrite or not; the trade name (name) is never a target here.
      if (legal && onFile !== null) throw new QueueDecideError("field_not_blank", "A legal name is on file; a legal name is filled once and never replaced.", onFile);
      if (!mayWriteField(onFile, body.overwrite)) throw new QueueDecideError("field_not_blank", "This field already has a value. Send overwrite to replace it.", onFile);
      const details = companyDetailsSchema.safeParse(legal
        ? { legal_name: cand.value, legal_name_source: legalNameSourceOf(cand.source_type) ?? "owner" }
        : { [column]: cand.value });
      if (!details.success) throw new QueueDecideError("value_not_accepted", details.error.issues[0]?.message ?? "This value does not fit the field.");
      await updateCompanyDetails(c, uid, cand.company_id, details.data);
      wrote = true;
      if (onFile !== null) { replaced = onFile; reason = `${reason ? `${reason} · ` : ""}replaced value on file: "${onFile}"`.slice(0, 2000); }
    }
  }
  await decideCandidate(c, id, { decision: body.decision, reason }, uid);
  return { id, decision: body.decision, reason, wrote, replaced };
}

// ------------------------------------------------------------------------------- re-decide the queue (ROUND 140.3)
/**
 * Take the noise out of "Needs your eye". A queued candidate is looked at again against what is on file NOW; only its
 * decision and reason change (decideCandidate) — no company or person field is written here, no row is removed.
 *   a. person title  — same person + same title on file -> applied "confirms the title on file"; person on file with a
 *                      blank title -> queued "title found for <name>, blank on file"; person not on file -> queued.
 *   b. facebook / instagram / linkedin, and
 *   c. any company field — equal to the value on file after sameFieldValue() -> applied (confirms); blank on file ->
 *                      queued "found, not yet written"; different -> queued with both values.
 *   d. a value still not written says why: company archived, company merged, or simply never applied.
 * "applied" is reached only through sameFieldValue(): this function can confirm a value on file, never invent one.
 */
export type Redecision = { decision: "applied" | "queued" | "rejected"; reason: string; rule: "title" | "social" | "field" | "name" | "person" };
type OnFilePerson = { name: string | null; title: string | null };
type RedecideCompany = { archived: boolean; merged_into: string | null };
const SOCIAL_KINDS = new Set(["facebook", "instagram", "linkedin"]);
const sameText = (a: unknown, b: unknown): boolean => sameFieldValue("company_name", a, b);

/** Why a found value is still not on the profile. */
export function notWrittenReason(co: RedecideCompany): string {
  if (co.archived) return "found, not written: the company is archived";
  if (co.merged_into) return `found, not written: the company was merged into "${co.merged_into}" and the field is blank there`;
  return "found, not yet written: never applied";
}

/** a. "Name — Title" against the people on file for the company. */
export function redecideTitle(value: string, people: OnFilePerson[]): Redecision {
  const cut = value.indexOf(" — ");
  const name = (cut < 0 ? value : value.slice(0, cut)).trim(), title = cut < 0 ? "" : value.slice(cut + 3).trim();
  const person = people.find((p) => sameText(p.name, name));
  if (!person) return { decision: "queued", reason: "person not on file", rule: "title" };
  if (isBlank(person.title)) return { decision: "queued", reason: `title found for ${name}, blank on file`, rule: "title" };
  if (title && sameText(person.title, title)) return { decision: "applied", reason: "confirms the title on file", rule: "title" };
  return { decision: "queued", reason: `found title ${title} for ${name}; on file ${person.title}`.slice(0, 1500), rule: "title" };
}

/** b + c + d. One found value against the one value on file for that field. */
export function redecideField(kind: string, value: string, onFile: string | null, co: RedecideCompany): Redecision {
  const rule = SOCIAL_KINDS.has(kind) ? "social" : kind === "company_name" ? "name" : "field";
  if (isBlank(onFile)) return { decision: "queued", reason: SOCIAL_KINDS.has(kind) && !co.archived && !co.merged_into ? "found, not yet written" : notWrittenReason(co), rule };
  if (sameFieldValue(kind as Parameters<typeof sameFieldValue>[0], value, onFile)) return { decision: "applied", reason: "confirms the value on file", rule };
  return { decision: "queued", reason: `found ${value}; on file ${onFile}`.slice(0, 1500), rule };
}

/** ROUND 175.1: a found company name against BOTH names on file. The same as the trade name or the legal name -> applied (confirms);
 *  no legal name on file -> queued, Apply fills the legal name beside the trade name; a different legal name on file -> queued with both. */
export function redecideName(value: string, tradeName: string | null, legalName: string | null, co: RedecideCompany, sourceType: string | null = null): Redecision {
  if (!isBlank(legalName) && sameLegalName(value, legalName)) return { decision: "applied", reason: "confirms the name on file", rule: "name" };
  // ROUND 175.3: the trade name written another way (case, accents, punctuation, spaces, Ltd / LLC / S.A. de C.V.) is not a finding —
  // except from a registry, whose registered form fills legal_name (Gifan, Miniso, Mega Fix).
  if (sourceType !== "registry" && sameLegalName(value, tradeName)) return { decision: "rejected", reason: SAME_NAME_REASON, rule: "name" };
  if (isBlank(legalName)) return { decision: "queued", reason: co.archived || co.merged_into ? notWrittenReason(co)
    : "registered name found; no legal name on file — Apply writes it as the legal name beside the trade name", rule: "name" };
  return { decision: "queued", reason: `found ${value}; legal name on file ${legalName}`.slice(0, 1500), rule: "name" };
}

/** A found person: on file under the company -> applied (confirms); otherwise it says why it is not written. */
export function redecidePerson(value: string, people: OnFilePerson[], co: RedecideCompany): Redecision {
  if (people.some((p) => sameText(p.name, value))) return { decision: "applied", reason: "confirms the person on file", rule: "person" };
  return { decision: "queued", reason: co.archived || co.merged_into ? notWrittenReason(co) : "person not on file: never applied", rule: "person" };
}

export const redecideBody = z.object({ dry_run: z.boolean().default(true) }).strict();
export type RedecideResult = {
  dry_run: boolean; examined: number; changed: number; to_applied: number; to_rejected: number; reason_changed: number; unchanged: number; skipped_no_company: number;
  applied_by_rule: Record<string, number>; queue_after: number; queue_after_by_reason: Record<string, number>;
};
/** The reason of a queued row, with the values taken out, so rows can be counted by reason. */
export const reasonClass = (reason: string | null): string => {
  const r = reason ?? "(no reason)";
  if (/^found title .*; on file /.test(r)) return "found title <x> for <name>; on file <y>";
  if (/^found .*; on file /.test(r)) return "found <value>; on file <value>";
  if (/^title found for .*, blank on file$/.test(r)) return "title found for <name>, blank on file";
  if (/was merged into/.test(r)) return "found, not written: the company was merged";
  return r;
};

export async function redecideQueue(c: Db, uid: string, opts: z.infer<typeof redecideBody>): Promise<RedecideResult> {
  const rows = (await c.query<{ id: string; company_id: string | null; kind: string; value: string; reason: string | null; source_type: string | null; archived: boolean | null;
    merged_into: string | null; target_id: string | null; on_file: string | null; on_file_name: string | null }>(
    `SELECT rc.id::text, rc.company_id::text, rc.kind, rc.value, rc.reason, rc.source_type,
            (co.archived_at IS NOT NULL AND co.merged_into_id IS NULL) AS archived,
            CASE WHEN co.merged_into_id IS NOT NULL THEN t.name END AS merged_into, t.id::text AS target_id,
            CASE rc.kind ${Object.entries(KIND_COLUMN).map(([k, col]) => `WHEN '${k}' THEN t.${col}`).join(" ")} END AS on_file, t.name AS on_file_name
       FROM perfume.research_candidates rc
       LEFT JOIN perfume.contact_companies co ON co.id = rc.company_id
       LEFT JOIN perfume.contact_companies t ON t.id = COALESCE(co.merged_into_id, co.id)
      WHERE rc.decision = 'queued'
      ORDER BY rc.id`)).rows;
  const targets = [...new Set(rows.map((r) => r.target_id).filter((x): x is string => !!x))];
  const people = new Map<string, OnFilePerson[]>();
  if (targets.length) {
    for (const p of (await c.query<{ company_id: string; name: string | null; title: string | null }>(
      `SELECT company_id::text, name, title FROM perfume.contact_people WHERE company_id = ANY($1::uuid[]) AND archived_at IS NULL`, [targets])).rows) {
      people.set(p.company_id, [...(people.get(p.company_id) ?? []), { name: p.name, title: p.title }]);
    }
  }
  const out: RedecideResult = { dry_run: opts.dry_run, examined: rows.length, changed: 0, to_applied: 0, to_rejected: 0, reason_changed: 0, unchanged: 0, skipped_no_company: 0,
    applied_by_rule: {}, queue_after: 0, queue_after_by_reason: {} };
  for (const r of rows) {
    let d: Redecision | null = null;
    if (!r.company_id || !r.target_id) out.skipped_no_company++;
    else {
      const co: RedecideCompany = { archived: !!r.archived, merged_into: r.merged_into }, ppl = people.get(r.target_id) ?? [];
      if (r.kind === "person_title") d = redecideTitle(r.value, ppl);
      else if (r.kind === "person_name") d = redecidePerson(r.value, ppl, co);
      else if (r.kind === "company_name") d = redecideName(r.value, r.on_file_name, r.on_file, co, r.source_type);
      // ROUND 180.3: a country-code question equals a form on file by nature; only a company that is gone closes it.
      else if (r.source_type === "numbering_plan" && !co.archived && !co.merged_into) d = null;
      else if (r.kind in KIND_COLUMN) d = redecideField(r.kind, r.value, r.on_file, co);
    }
    const decision = d?.decision ?? "queued", reason = d?.reason ?? r.reason;
    if (decision === "queued") { out.queue_after++; const k = reasonClass(reason); out.queue_after_by_reason[k] = (out.queue_after_by_reason[k] ?? 0) + 1; }
    if (!d || (d.decision === "queued" && d.reason === (r.reason ?? ""))) { out.unchanged++; continue; }
    out.changed++;
    if (d.decision === "applied") { out.to_applied++; out.applied_by_rule[d.rule] = (out.applied_by_rule[d.rule] ?? 0) + 1; }
    else if (d.decision === "rejected") out.to_rejected++;
    else out.reason_changed++;
    if (!opts.dry_run) await decideCandidate(c, r.id, { decision: d.decision, reason: d.reason }, uid);
  }
  return out;
}
