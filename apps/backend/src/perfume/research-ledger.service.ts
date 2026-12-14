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
import type pg from "pg";
import { z } from "zod";
import { companyDetailsSchema, updateCompanyDetails } from "./company-details.service.js";
import { METHODS } from "./contact-match.rules.js";

type Db = Pick<pg.PoolClient, "query">;

export const CANDIDATE_KINDS = ["phone", "address", "city", "state", "country", "website", "facebook", "instagram", "linkedin",
  "person_name", "person_title", "company_name", "belongs_to_company"] as const;
import type { SourceType } from "./contact-match.rules.js";

/** The same 13 values as SourceType in contact-match.rules.ts and the table's CHECK (guard: research-ledger-append-only). */
export const SOURCE_TYPES = ["own_site", "own_social", "tenant_page", "registry", "linkedin", "owner_mail", "owner_phone_card",
  "owner_ruling", "search_summary", "directory", "people_search", "press", "import"] as const satisfies readonly SourceType[];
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
export type InsertResult = { received: number; inserted: number; duplicates: number; unknown_company: string[]; unknown_person: string[] };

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
  let inserted = 0;
  if (ok.length) {
    const payload = ok.map((r) => ({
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
  return { received: rows.length, inserted, duplicates: ok.length - inserted, unknown_company: [...noCompany], unknown_person: [...noPerson] };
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
  const companies = await companyStatusCounts(c);
  return { candidates: sum(by_decision), by_decision, by_found_by, by_kind, attempts: sum(by_method), by_method,
    companies_with_candidates: Number(tot?.cc ?? 0), companies_with_attempts: Number(tot?.ca ?? 0), companies };
}

/**
 * Companies in the ledger by research status (contact-match.rules researchStatus, design §3): "found" has at least one applied
 * value; "not_public" has none and every method has an attempt row; "not_finished" has none and a method still owed.
 */
export async function companyStatusCounts(c: Db): Promise<{ found: number; not_public: number; not_finished: number }> {
  const r = (await c.query<{ found: string; not_public: string; not_finished: string }>(
    `WITH co AS (
       SELECT company_id FROM perfume.research_candidates WHERE company_id IS NOT NULL
       UNION SELECT company_id FROM perfume.research_attempts),
     st AS (
       SELECT co.company_id,
              EXISTS (SELECT 1 FROM perfume.research_candidates rc WHERE rc.company_id = co.company_id AND rc.decision = 'applied') AS found,
              (SELECT count(DISTINCT ra.method) FROM perfume.research_attempts ra WHERE ra.company_id = co.company_id AND ra.method = ANY($1::text[])) AS methods_done
         FROM co)
     SELECT count(*) FILTER (WHERE found)::text AS found,
            count(*) FILTER (WHERE NOT found AND methods_done >= $2)::text AS not_public,
            count(*) FILTER (WHERE NOT found AND methods_done < $2)::text AS not_finished
       FROM st`, [[...METHODS], METHODS.length])).rows[0];
  return { found: Number(r?.found ?? 0), not_public: Number(r?.not_public ?? 0), not_finished: Number(r?.not_finished ?? 0) };
}

// ------------------------------------------------------------------------------------------------ the review queue (PR-D)
/** The company-profile column a candidate kind fills. Kinds not listed (people, names, "belongs to") have no column here. */
export const KIND_COLUMN = { phone: "phone", address: "address", city: "city", state: "state", country: "country", website: "website",
  facebook: "facebook", instagram: "instagram", linkedin: "linkedin" } as const;
type AppliableKind = keyof typeof KIND_COLUMN;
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
  return { decision: x.decision, total, rows: rows.map((r) => ({ ...r, can_apply: !!r.company_id && r.kind in KIND_COLUMN })) };
}

export const queueDecideBody = z.object({
  decision: z.enum(["applied", "rejected", "queued"]),
  reason: z.string().trim().max(1500).nullish(),
  overwrite: z.boolean().optional(),
}).strict();
export class QueueDecideError extends Error {
  constructor(public readonly code: "not_found" | "field_not_blank" | "not_applicable" | "bad_state" | "value_not_accepted", message: string, public readonly on_file: string | null = null) { super(message); }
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
export async function decideQueueCandidate(c: pg.PoolClient, uid: string, id: string, body: z.infer<typeof queueDecideBody>):
  Promise<{ id: string; decision: string; reason: string | null; wrote: boolean; replaced: string | null }> {
  const cand = (await c.query<{ id: string; company_id: string | null; kind: string; value: string; decision: string }>(
    `SELECT id::text, company_id::text, kind, value, decision FROM perfume.research_candidates WHERE id = $1::uuid FOR UPDATE`, [id])).rows[0];
  if (!cand) throw new QueueDecideError("not_found", "That research value is not on file.");
  let reason = body.reason?.trim() || null;
  let wrote = false; let replaced: string | null = null;
  if (body.decision === "queued") {
    if (cand.decision !== "rejected") throw new QueueDecideError("bad_state", "Only a rejected value can be re-opened.");
  } else if (body.decision === "applied") {
    if (cand.decision === "applied") throw new QueueDecideError("bad_state", "This value was already applied.");
    if (!cand.company_id || !(cand.kind in KIND_COLUMN)) throw new QueueDecideError("not_applicable", "This kind of value is not a company field — it cannot be applied from here.");
    const column = KIND_COLUMN[cand.kind as AppliableKind];
    const cur = (await c.query<{ on_file: string | null }>(
      `SELECT ${ON_FILE_SQL} AS on_file FROM perfume.research_candidates rc JOIN perfume.contact_companies co ON co.id = rc.company_id
        WHERE rc.id = $1::uuid AND co.archived_at IS NULL FOR UPDATE OF co`, [id])).rows[0];
    if (!cur) throw new QueueDecideError("not_found", "The company of this value is not on file.");
    const onFile = isBlank(cur.on_file) ? null : String(cur.on_file);
    if (onFile !== null && onFile.trim() === cand.value.trim()) {
      wrote = false; // the same value is already on file: nothing to write, the candidate is simply marked applied
    } else {
      if (!mayWriteField(onFile, body.overwrite)) throw new QueueDecideError("field_not_blank", "This field already has a value. Send overwrite to replace it.", onFile);
      const details = companyDetailsSchema.safeParse({ [column]: cand.value });
      if (!details.success) throw new QueueDecideError("value_not_accepted", details.error.issues[0]?.message ?? "This value does not fit the field.");
      await updateCompanyDetails(c, uid, cand.company_id, details.data);
      wrote = true;
      if (onFile !== null) { replaced = onFile; reason = `${reason ? `${reason} · ` : ""}replaced value on file: "${onFile}"`.slice(0, 2000); }
    }
  }
  await decideCandidate(c, id, { decision: body.decision, reason }, uid);
  return { id, decision: body.decision, reason, wrote, replaced };
}
