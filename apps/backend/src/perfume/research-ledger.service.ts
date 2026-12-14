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
  return { candidates: sum(by_decision), by_decision, by_found_by, by_kind, attempts: sum(by_method), by_method,
    companies_with_candidates: Number(tot?.cc ?? 0), companies_with_attempts: Number(tot?.ca ?? 0) };
}
