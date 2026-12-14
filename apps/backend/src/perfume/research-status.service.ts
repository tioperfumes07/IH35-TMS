/** Research status per company (ROUND 143.3): the list behind GET /api/v1/perfume/research/status and the three company counts. */
import type pg from "pg";
import { z } from "zod";
import { METHODS, type Method } from "./contact-match.rules.js";
import { HIDDEN_RESEARCH_SQL } from "./contacts.service.js";
import { BLANK_FIELDS, researchStatusCte, type BlankField, type CompanyResearchStatus } from "./research-status.sql.js";

type Db = Pick<pg.PoolClient, "query">;
/** The companies the owner works with: not archived (a merged company is archived) and not a hidden research lead (L.177). */
export const STATUS_SCOPE_SQL = `co.archived_at IS NULL AND NOT ${HIDDEN_RESEARCH_SQL}`;

export const statusQuery = z.object({
  status: z.enum(["found", "not_public", "not_finished"]).optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(200),
  cursor: z.string().max(600).optional(),
}).strict();

export type StatusRow = {
  company_id: string; name: string; status: CompanyResearchStatus; methods_tried: Method[]; methods_pending: Method[]; unmapped_methods: string[];
  attempts: number; applied: number; queued: number; rejected: number; blank: BlankField[];
};
type Raw = { id: string; name: string; status: CompanyResearchStatus; tried: string[]; unmapped: string[]; attempts: number; applied: number; queued: number; rejected: number;
  blank_phone: boolean; blank_address: boolean; blank_website: boolean; blank_person: boolean };

const encode = (name: string, id: string): string => Buffer.from(JSON.stringify([name, id])).toString("base64url");
function decode(cursor: string | undefined): [string, string] | null {
  if (!cursor) return null;
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as unknown;
    return Array.isArray(v) && typeof v[0] === "string" && typeof v[1] === "string" && /^[0-9a-f-]{36}$/i.test(v[1]) ? [v[0], v[1]] : null;
  } catch { return null; }
}

/** One statement for the page: no per-company read. Ordered by name, then id; `next_cursor` continues after the last row. */
export async function listResearchStatus(c: Db, q: z.infer<typeof statusQuery>): Promise<{ total: number; rows: StatusRow[]; next_cursor: string | null }> {
  const after = decode(q.cursor);
  const rows = (await c.query<Raw & { total: number }>(
    `${researchStatusCte(STATUS_SCOPE_SQL)}
     SELECT res.id::text, res.name, res.status, res.tried, res.unmapped, res.attempts, res.applied, res.queued, res.rejected,
            res.blank_phone, res.blank_address, res.blank_website, res.blank_person,
            (SELECT count(*)::int FROM res r2 WHERE $1::text IS NULL OR r2.status = $1) AS total
       FROM res
      WHERE ($1::text IS NULL OR res.status = $1) AND ($2::text IS NULL OR (lower(res.name), res.id) > ($2, $3::uuid))
      ORDER BY lower(res.name), res.id LIMIT $4`,
    [q.status ?? null, after?.[0] ?? null, after?.[1] ?? null, q.limit])).rows;
  const out: StatusRow[] = rows.map((r) => ({
    company_id: r.id, name: r.name, status: r.status,
    methods_tried: METHODS.filter((m) => r.tried.includes(m)), methods_pending: METHODS.filter((m) => !r.tried.includes(m)), unmapped_methods: r.unmapped,
    attempts: r.attempts, applied: r.applied, queued: r.queued, rejected: r.rejected,
    blank: BLANK_FIELDS.filter((f) => ({ phone: r.blank_phone, address: r.blank_address, website: r.blank_website, "named person": r.blank_person })[f]),
  }));
  const last = rows.length === q.limit ? rows[rows.length - 1] : undefined;
  return { total: rows[0]?.total ?? 0, rows: out, next_cursor: last ? encode(last.name.toLowerCase(), last.id) : null };
}

/** The three numbers on the Contacts research strip. */
export async function researchStatusCounts(c: Db): Promise<{ found: number; not_public: number; not_finished: number }> {
  const r = (await c.query<{ found: number; not_public: number; not_finished: number }>(
    `${researchStatusCte(STATUS_SCOPE_SQL)}
     SELECT count(*) FILTER (WHERE status = 'found')::int AS found, count(*) FILTER (WHERE status = 'not_public')::int AS not_public,
            count(*) FILTER (WHERE status = 'not_finished')::int AS not_finished FROM res`)).rows[0];
  return { found: r?.found ?? 0, not_public: r?.not_public ?? 0, not_finished: r?.not_finished ?? 0 };
}
