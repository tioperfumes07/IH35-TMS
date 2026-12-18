/**
 * ROUND 180.7D — undo single phone-sweep writes (ROUND 180.2, the 12-18 01:50Z run) that the 180.7C audit found wrong: each target goes
 * back to the text that was on file before the sweep. Nothing is guessed:
 *   - the BEFORE value is the one the sweep itself recorded, in two places written in the same savepoint: the applied ledger row's reason
 *     ('ROUND 180.2: on file "<before>"; …') and the record's history event (lead_events person_changed / details_edited, phones from → to).
 *     contact_origins holds no phone values; it is not a source here.
 *   - a live run writes only when both records agree, the record still holds the sweep's value, and the before value is not also on file.
 * What a live run does per target: the sweep's value is replaced IN PLACE by the before value through the record's own editor
 * (updatePerson / updateCompanyDetails, which write their own history), and the applied ledger row is set to rejected with the reason. The
 * fact stays in the ledger, so a later sweep refuses to write it again (unique fact key). Nothing is deleted. dry_run is the default.
 */
import type pg from "pg";
import { z } from "zod";
import { updateCompanyDetails } from "./company-details.service.js";
import { updatePerson } from "./company-people.service.js";
import { decideCandidate } from "./research-ledger.service.js";

type Db = pg.PoolClient;
export const reversalBody = z.object({
  dry_run: z.boolean().default(true),
  reason: z.string().trim().min(1).max(300).default("ROUND 180.7D: audit 180.7C found this write wrong"),
  targets: z.array(z.object({ company_id: z.string().uuid(), value: z.string().trim().regex(/^\+\d{8,15}$/) }).strict()).min(1).max(50),
}).strict();
export type ReversalStatus = "would_restore" | "restored" | "no_ledger_row" | "several_ledger_rows" | "history_disagrees" | "history_not_readable"
  | "not_on_record" | "before_also_on_file";
export type ReversalRow = { company_id: string; value: string; candidate_id: string | null; person_id: string | null; before: string | null;
  history: "agrees" | "disagrees" | "not_readable"; status: ReversalStatus };

/** The text the sweep found on file, from its own ledger reason. */
export const beforeFromReason = (reason: string | null): string | null => /^ROUND 180\.2: on file "([^"]*)";/.exec(reason ?? "")?.[1] ?? null;

/** Pure: did one history event replace `before` by `value` (same position, nothing else lost)? */
export function historySays(detail: unknown, before: string, value: string): boolean {
  const d = (detail ?? {}) as Record<string, { from?: unknown; to?: unknown }>;
  for (const k of ["phones", "other_phones", "phone"]) {
    const x = d[k]; if (!x) continue;
    const from = Array.isArray(x.from) ? x.from.map(String) : x.from == null ? [] : [String(x.from)];
    const to = Array.isArray(x.to) ? x.to.map(String) : x.to == null ? [] : [String(x.to)];
    const i = from.indexOf(before);
    if (i >= 0 && to[i] === value && from.length === to.length) return true;
  }
  return false;
}

export async function reverseSweepWrites(c: Db, uid: string, body: z.infer<typeof reversalBody>) {
  const rows: ReversalRow[] = [];
  for (const t of body.targets) {
    const row: ReversalRow = { company_id: t.company_id, value: t.value, candidate_id: null, person_id: null, before: null, history: "not_readable", status: "no_ledger_row" };
    rows.push(row);
    const led = (await c.query<{ id: string; person_id: string | null; reason: string | null }>(
      `SELECT id::text, person_id::text, reason FROM perfume.research_candidates
        WHERE company_id = $1::uuid AND kind = 'phone' AND value = $2 AND source_type = 'numbering_plan' AND found_by = 'engine'
          AND decision = 'applied' AND reason LIKE 'ROUND 180.2: on file %'`, [t.company_id, t.value])).rows;
    if (led.length !== 1) { row.status = led.length ? "several_ledger_rows" : "no_ledger_row"; continue; }
    const l = led[0]!; row.candidate_id = l.id; row.person_id = l.person_id; row.before = beforeFromReason(l.reason);
    if (row.before === null) { row.status = "no_ledger_row"; continue; }
    const events = (await c.query<{ detail: unknown }>(
      `SELECT detail FROM perfume.lead_events WHERE entity = $1 AND entity_id = $2::uuid AND action = ANY($3::text[]) ORDER BY created_at DESC`,
      [l.person_id ? "person" : "company", l.person_id ?? t.company_id, ["person_changed", "details_edited"]])).rows;
    row.history = !events.length ? "not_readable" : events.some((e) => historySays(e.detail, row.before!, t.value)) ? "agrees" : "disagrees";
    const lock = body.dry_run ? "" : " FOR UPDATE";   // a dry run only reads (the engine has no UPDATE grant to lock with)
    const cur = (await c.query<{ phone: string | null; list: string[] | null }>(l.person_id
      ? `SELECT NULL AS phone, phones AS list FROM perfume.contact_people WHERE id = $1::uuid AND archived_at IS NULL${lock}`
      : `SELECT phone, other_phones AS list FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL${lock}`, [l.person_id ?? t.company_id])).rows[0];
    const list = cur?.list ?? [];
    const onFile = [...(cur?.phone ? [cur.phone] : []), ...list];
    if (!onFile.includes(t.value)) { row.status = "not_on_record"; continue; }
    if (onFile.includes(row.before)) { row.status = "before_also_on_file"; continue; }
    if (row.history !== "agrees") { row.status = row.history === "disagrees" ? "history_disagrees" : body.dry_run ? "would_restore" : "history_not_readable"; continue; }
    row.status = "would_restore";
    if (body.dry_run) continue;
    await c.query("SAVEPOINT sweep_reverse_one");
    try {
      const next = list.map((p) => (p === t.value ? row.before! : p));
      if (l.person_id) await updatePerson(c, uid, l.person_id, { phones: next });
      else await updateCompanyDetails(c, uid, t.company_id, { ...(cur?.phone === t.value ? { phone: row.before } : {}),
        ...(list.includes(t.value) ? { other_phones: next } : {}) } as Parameters<typeof updateCompanyDetails>[3]);
      await decideCandidate(c, l.id, { decision: "rejected", reason: `${body.reason} — reversed to "${row.before}" (was ${t.value}); ${l.reason ?? ""}`.slice(0, 2000) }, uid);
      await c.query("RELEASE SAVEPOINT sweep_reverse_one");
      row.status = "restored";
    } catch (e) {
      await c.query("ROLLBACK TO SAVEPOINT sweep_reverse_one");
      throw e;
    }
  }
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return { dry_run: body.dry_run, targets: rows.length, counts, rows };
}
