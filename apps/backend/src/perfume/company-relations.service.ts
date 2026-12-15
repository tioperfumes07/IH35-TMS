/**
 * ROUND 168.3 — sister companies are NOT duplicates. Owner 12-14-2026 16:38 CT: "sister companies are not merged into one, they are
 * sister companies." Two companies that share an owner, a group, an address or a phone are LINKED here; both stay live with their
 * own people, documents and history. A merge (company-merge.service.ts) is only for the SAME company recorded twice.
 *
 * One row per pair (company_id < related_company_id: both sides read the same row). Nothing is deleted — a link is voided.
 * The owner links, decides and voids; the research engine may only propose (status 'proposed'), never link.
 * Guard: scripts/verify-sister-not-merge.mjs.
 */
import type pg from "pg";
import { z } from "zod";
import { logEvents } from "./leads.events.js";
import { nameTokens, isProviderDomain } from "./contact-match.rules.js";

type Q = Pick<pg.PoolClient, "query">;

export const RELATION_KINDS = ["sister", "same_owner", "same_group", "parent", "subsidiary"] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];
export const relationBody = z.object({
  related_company_id: z.string().uuid(),
  kind: z.enum(RELATION_KINDS).default("sister"),
  note: z.string().trim().max(1000).optional(),
}).strict();
export const proposalBody = z.object({
  company_id: z.string().uuid(),
  related_company_id: z.string().uuid(),
  kind: z.enum(RELATION_KINDS).default("sister"),
  note: z.string().trim().max(1000).optional(),
  evidence: z.string().trim().min(1).max(4000),
}).strict();
export const decideRelationBody = z.object({ decision: z.enum(["link", "decline"]) }).strict();
export const voidRelationBody = z.object({ reason: z.string().trim().max(500).optional() }).strict();

export class RelationError extends Error {
  constructor(public readonly code: "same_company" | "not_found" | "already_linked" | "not_proposed", message: string) { super(message); }
}
export const RELATION_ERROR_STATUS: Record<RelationError["code"], number> = { same_company: 400, not_found: 404, already_linked: 409, not_proposed: 409 };

/** parent / subsidiary read from the other side. */
const INVERSE: Record<RelationKind, RelationKind> = { sister: "sister", same_owner: "same_owner", same_group: "same_group", parent: "subsidiary", subsidiary: "parent" };
const ordered = (a: string, b: string): [string, string] => (a < b ? [a, b] : [b, a]);

export type RelationRow = { id: string; other_id: string; other_name: string; other_city: string | null; other_country: string | null;
  kind: RelationKind; status: "linked" | "proposed" | "declined"; note: string | null; evidence: string | null; proposed_by: string; created_at: string };

/** The company's live relations (linked and proposed), the kind read from this company's side. Voided ones never show. */
export async function listRelations(c: Q, companyId: string): Promise<RelationRow[]> {
  const rows = (await c.query<RelationRow & { company_id: string }>(
    `SELECT r.id::text, r.company_id::text, o.id::text AS other_id, o.name AS other_name, o.city AS other_city, o.country AS other_country,
            r.kind, r.status, r.note, r.evidence, r.proposed_by, r.created_at::text
       FROM perfume.company_relations r
       JOIN perfume.contact_companies o ON o.id = CASE WHEN r.company_id = $1::uuid THEN r.related_company_id ELSE r.company_id END
      WHERE (r.company_id = $1::uuid OR r.related_company_id = $1::uuid) AND r.voided_at IS NULL AND r.status <> 'declined'
      ORDER BY r.status, o.name`, [companyId])).rows;
  return rows.map(({ company_id, ...r }) => ({ ...r, kind: company_id === companyId ? r.kind : INVERSE[r.kind] }));
}

async function bothLive(c: Q, a: string, b: string): Promise<{ a: string; b: string }> {
  if (a === b) throw new RelationError("same_company", "A company cannot be its own sister company.");
  const rows = (await c.query<{ id: string; name: string }>(
    `SELECT id::text, name FROM perfume.contact_companies WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`, [[a, b]])).rows;
  if (rows.length !== 2) throw new RelationError("not_found", "Both companies must be live (not merged, not archived).");
  const n = Object.fromEntries(rows.map((r) => [r.id, r.name]));
  return { a: n[a]!, b: n[b]! };
}

/** The owner links two companies. Both stay live; nothing moves between them. */
export async function linkCompanies(c: pg.PoolClient, uid: string, companyId: string, input: z.infer<typeof relationBody>, how = "owner linked") {
  const names = await bothLive(c, companyId, input.related_company_id);
  const [lo, hi] = ordered(companyId, input.related_company_id);
  // parent / subsidiary are stored from the lower id's side.
  const kind = lo === companyId ? input.kind : INVERSE[input.kind];
  const live = (await c.query<{ id: string; status: string }>(
    `SELECT id::text, status FROM perfume.company_relations WHERE company_id = $1::uuid AND related_company_id = $2::uuid AND voided_at IS NULL FOR UPDATE`, [lo, hi])).rows[0];
  let id: string;
  if (live?.status === "linked") throw new RelationError("already_linked", `${names.a} and ${names.b} are already linked.`);
  if (live) {
    // A proposal (or a declined one) becomes the owner's link.
    await c.query(`UPDATE perfume.company_relations SET status = 'linked', kind = $2, note = coalesce($3, note), decided_by = $4::uuid, decided_at = now() WHERE id = $1::uuid`,
      [live.id, kind, input.note ?? null, uid]);
    id = live.id;
  } else {
    id = (await c.query<{ id: string }>(
      `INSERT INTO perfume.company_relations (company_id, related_company_id, kind, status, note, proposed_by, created_by, decided_by, decided_at)
       VALUES ($1::uuid, $2::uuid, $3, 'linked', $4, 'owner', $5::uuid, $5::uuid, now()) RETURNING id::text`,
      [lo, hi, kind, input.note ?? null, uid])).rows[0]!.id;
  }
  // The pair never comes back as a duplicate suggestion.
  await c.query(`UPDATE perfume.duplicate_candidates SET status = 'dismissed', decided_by = $2::uuid, decided_at = now()
                  WHERE entity = 'company' AND status = 'open' AND a_id = ANY($1::uuid[]) AND b_id = ANY($1::uuid[]) AND a_id <> b_id`,
    [[lo, hi], uid]);
  await logEvents(c, uid, [
    { entity: "company", entity_id: companyId, company_id: companyId, action: "related_company_linked", detail: { relation_id: id, other: input.related_company_id, other_name: names.b, kind: input.kind, how } },
    { entity: "company", entity_id: input.related_company_id, company_id: input.related_company_id, action: "related_company_linked", detail: { relation_id: id, other: companyId, other_name: names.a, kind: INVERSE[input.kind], how } },
  ]);
  return { id, linked: true };
}

/** The engine proposes; the owner decides. A pair already linked or proposed is left as it is. */
export async function proposeRelation(c: Q, input: z.infer<typeof proposalBody>) {
  await bothLive(c, input.company_id, input.related_company_id);
  const [lo, hi] = ordered(input.company_id, input.related_company_id);
  const kind = lo === input.company_id ? input.kind : INVERSE[input.kind];
  const r = await c.query<{ id: string }>(
    `INSERT INTO perfume.company_relations (company_id, related_company_id, kind, status, note, evidence, proposed_by)
     SELECT $1::uuid, $2::uuid, $3, 'proposed', $4, $5, 'engine'
      WHERE NOT EXISTS (SELECT 1 FROM perfume.company_relations WHERE company_id = $1::uuid AND related_company_id = $2::uuid AND voided_at IS NULL)
     RETURNING id::text`, [lo, hi, kind, input.note ?? null, input.evidence]);
  return { proposed: (r.rowCount ?? 0) === 1, id: r.rows[0]?.id ?? null };
}

/** ROUND 174.3 (L10): every open proposal, both names and the engine's evidence — the owner links or declines them in one list. */
export async function listProposals(c: Q) {
  return (await c.query(
    `SELECT r.id::text, r.kind, r.evidence, r.created_at::text, a.id::text AS a_id, a.name AS a_name, a.city AS a_city, a.country AS a_country,
            b.id::text AS b_id, b.name AS b_name, b.city AS b_city, b.country AS b_country
       FROM perfume.company_relations r
       JOIN perfume.contact_companies a ON a.id = r.company_id AND a.archived_at IS NULL
       JOIN perfume.contact_companies b ON b.id = r.related_company_id AND b.archived_at IS NULL
      WHERE r.status = 'proposed' AND r.voided_at IS NULL
      ORDER BY r.created_at, a.name`)).rows;
}
export const decideManyBody = z.object({ ids: z.array(z.string().uuid()).min(1).max(200), decision: z.enum(["link", "decline"]) }).strict();
/** Link (or decline) several proposals at once. Each one on its own: one already decided is counted, never fails the rest. */
export async function decideMany(c: pg.PoolClient, uid: string, ids: string[], decision: "link" | "decline") {
  let done = 0, skipped = 0;
  for (const id of [...new Set(ids)]) {
    try { await decideRelation(c, uid, id, decision); done += 1; }
    catch (e) { if (e instanceof RelationError) skipped += 1; else throw e; }
  }
  return { decided: done, skipped, decision };
}

/** The owner decides a proposal. */
export async function decideRelation(c: pg.PoolClient, uid: string, id: string, decision: "link" | "decline") {
  const r = (await c.query<{ company_id: string; related_company_id: string; kind: RelationKind; status: string }>(
    `SELECT company_id::text, related_company_id::text, kind, status FROM perfume.company_relations WHERE id = $1::uuid AND voided_at IS NULL FOR UPDATE`, [id])).rows[0];
  if (!r) throw new RelationError("not_found", "That relation is not on file.");
  if (r.status !== "proposed") throw new RelationError("not_proposed", `This relation is already ${r.status}.`);
  if (decision === "link") return linkCompanies(c, uid, r.company_id, { related_company_id: r.related_company_id, kind: r.kind }, "owner accepted the engine's proposal");
  await c.query(`UPDATE perfume.company_relations SET status = 'declined', decided_by = $2::uuid, decided_at = now() WHERE id = $1::uuid`, [id, uid]);
  return { id, linked: false };
}

/** Void: the link disappears from both cards; the row stays. */
export async function voidRelation(c: pg.PoolClient, uid: string, id: string, reason?: string) {
  const r = (await c.query<{ company_id: string; related_company_id: string }>(
    `UPDATE perfume.company_relations SET voided_at = now(), voided_by = $2::uuid, void_reason = $3 WHERE id = $1::uuid AND voided_at IS NULL
     RETURNING company_id::text, related_company_id::text`, [id, uid, reason ?? null])).rows[0];
  if (!r) throw new RelationError("not_found", "That relation is not on file (or already removed).");
  await logEvents(c, uid, [r.company_id, r.related_company_id].map((cid) => ({ entity: "company" as const, entity_id: cid, company_id: cid,
    action: "related_company_unlinked", detail: { relation_id: id, ...(reason ? { reason } : {}) } })));
  return { id, voided: true };
}

/**
 * The merge rule of the duplicate finder (ROUND 168.3 item 4): two records with DIFFERENT legal names or DIFFERENT own mail domains
 * are offered "Link as sister companies" first, never Merge first. Same name and no conflicting own domain → Merge first.
 */
export function firstAction(a: { name: string; domain?: string | null }, b: { name: string; domain?: string | null }): "merge" | "sister" {
  const own = (d: string | null | undefined) => { const h = String(d ?? "").trim().toLowerCase().replace(/^www\./, ""); return h && !isProviderDomain(h) ? h : null; };
  const da = own(a.domain), db = own(b.domain);
  if (da && db && da !== db) return "sister";
  return nameTokens(a.name).join(" ") === nameTokens(b.name).join(" ") ? "merge" : "sister";
}

/** Link the pairs of the Similar names screen as sister companies (ids = duplicate_candidates ids). */
export async function linkCandidatesAsSisters(c: pg.PoolClient, uid: string, ids: string[]) {
  const pairs = (await c.query<{ id: string; a_id: string; b_id: string }>(
    `SELECT id::text, a_id::text, b_id::text FROM perfume.duplicate_candidates WHERE id = ANY($1::uuid[]) AND status = 'open'`, [ids])).rows;
  let linked = 0, skipped = 0;
  for (const p of pairs) {
    try { await linkCompanies(c, uid, p.a_id, { related_company_id: p.b_id, kind: "sister" }, "owner: sister companies — link, do not merge"); linked += 1; }
    catch (e) { if (e instanceof RelationError) skipped += 1; else throw e; }
    await c.query(`UPDATE perfume.duplicate_candidates SET status = 'dismissed', decided_by = $2::uuid, decided_at = now() WHERE id = $1::uuid AND status = 'open'`, [p.id, uid]);
  }
  return { linked, skipped };
}

export const mergesQuery = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
export type MergeRow = { event_id: string; merged_at: string; merged_id: string; merged_name: string; merged_city: string | null; into_id: string;
  into_name: string | null; people: number; reason: string | null; by: string | null; can_put_back: boolean };

/** ROUND 168.3 item 6: every company merge of one day (Chicago date), both names, so the owner can say which were sisters. */
export async function mergesOfDay(c: Q, day?: string): Promise<{ day: string; rows: MergeRow[] }> {
  const d = day ?? (await c.query<{ d: string }>(`SELECT ((now() AT TIME ZONE 'America/Chicago')::date)::text AS d`)).rows[0]!.d;
  const rows = (await c.query<MergeRow>(
    `SELECT e.id::text AS event_id, to_char(e.created_at AT TIME ZONE 'America/Chicago', 'YYYY-MM-DD HH24:MI') AS merged_at,
            m.id::text AS merged_id, m.name AS merged_name, m.city AS merged_city, (e.detail->>'into') AS into_id, k.name AS into_name,
            jsonb_array_length(coalesce(e.detail->'people', '[]'::jsonb))::int AS people, e.detail->>'reason' AS reason, u.email AS by,
            (jsonb_array_length(coalesce(e.detail->'people', '[]'::jsonb)) > 0 AND m.merged_into_id IS NOT NULL) AS can_put_back
       FROM perfume.lead_events e
       JOIN perfume.contact_companies m ON m.id = e.entity_id
       LEFT JOIN perfume.contact_companies k ON k.id = (e.detail->>'into')::uuid
       LEFT JOIN identity.users u ON u.id = e.created_by
      WHERE e.action = 'merged_into' AND (e.created_at AT TIME ZONE 'America/Chicago')::date = $1::date
      ORDER BY e.created_at`, [d])).rows;
  return { day: d, rows };
}
