/**
 * PERFUME — merge people on one company into one person (owner re-aim 12-14-2026 16:55 CT, ROUND 167.1b).
 *
 * POST /api/v1/perfume/people/merge-one { keep, ids[] }: "Nithin" + "Nithin Muktesh", "Acme Zach" + "Zach Shifflett" are one person.
 * Every person in ids is merged into keep, one at a time, through mergePeoplePair() (phones de-duplicated on the last 10 digits,
 * every email kept as email / other_emails, the mail counts and dates combined, the phone cards moved to keep, a person_merged
 * event written). On top of the pair merge, this keeps:
 *   · every title — distinct titles are joined "A / B", none is dropped;
 *   · the real full name — when the kept name is blank, an email, or its words are all inside the other's longer name, the
 *     longer name is taken ("Nithin" -> "Nithin Muktesh"); the replaced name is written in the event.
 * APPEND-ONLY / NOTHING DELETED: merged people are archived (archived_at), never deleted, so every row that points at them
 * (ledger, tasks, documents, trade-show contacts) still resolves, and the merge is in the event history.
 * Refused: keep in ids, an id not live, people of different companies, more than 20 ids.
 */
import type pg from "pg";
import { z } from "zod";
import { logEvents } from "./leads.events.js";
import { mergePeoplePair } from "./person-duplicates.service.js";

type Q = pg.PoolClient;

export const mergeOneBody = z.object({ keep: z.string().uuid(), ids: z.array(z.string().uuid()).min(1).max(20) }).strict()
  .refine((b) => !b.ids.includes(b.keep), { message: "keep cannot be one of ids" })
  .refine((b) => new Set(b.ids).size === b.ids.length, { message: "ids repeat" });

export class MergeOneError extends Error {
  constructor(public readonly code: "person_not_found" | "different_companies", message: string) { super(message); }
}

const words = (s: string | null | undefined): string[] =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9@.]+/g, " ").split(" ").filter(Boolean);

/** The name the kept person should carry: the longer real name when the kept one is blank, an email, or inside it. Pure. */
export function betterName(kept: string | null, other: string | null): string | null {
  const k = (kept ?? "").trim(), o = (other ?? "").trim();
  if (!o || o.includes("@")) return k || null;
  if (!k || k.includes("@")) return o;
  const kw = words(k), ow = words(o);
  return ow.length > kw.length && kw.every((w) => ow.includes(w)) ? o : k;
}

/** Every distinct title, in order, joined " / ". Pure. */
export function allTitles(titles: ReadonlyArray<string | null | undefined>): string | null {
  const out: string[] = [];
  for (const t of titles) {
    const v = (t ?? "").trim();
    if (v && !out.some((x) => words(x).join(" ") === words(v).join(" "))) out.push(v);
  }
  return out.length ? out.join(" / ").slice(0, 300) : null;
}

export async function mergePeopleOne(c: Q, uid: string, keep: string, ids: string[]):
  Promise<{ kept: string; merged: string[]; name: string | null; title: string | null }> {
  const all = [keep, ...ids];
  const rows = (await c.query<{ id: string; name: string | null; title: string | null; company_id: string }>(
    `SELECT id::text, name, title, company_id::text FROM perfume.contact_people
      WHERE id = ANY($1::uuid[]) AND archived_at IS NULL FOR UPDATE`, [all])).rows;
  const missing = all.filter((id) => !rows.some((r) => r.id === id));
  if (missing.length) throw new MergeOneError("person_not_found", `not a live person: ${missing.join(", ")}`);
  if (new Set(rows.map((r) => r.company_id)).size > 1) throw new MergeOneError("different_companies", "the people are on different companies");
  const k = rows.find((r) => r.id === keep)!;
  const others = ids.map((id) => rows.find((r) => r.id === id)!);
  const name = others.reduce<string | null>((n, o) => betterName(n, o.name), k.name);
  const title = allTitles([k.title, ...others.map((o) => o.title)]);
  for (const id of ids) await mergePeoplePair(c, uid, keep, id);
  // The pair merge keeps the kept name/title when set; write the full name and every title, then say so in the history.
  await c.query(`UPDATE perfume.contact_people SET name = $2, title = $3, updated_at = now() WHERE id = $1::uuid`, [keep, name, title]);
  await logEvents(c, uid, [{ entity: "person", entity_id: keep, company_id: k.company_id, action: "person_merged",
    detail: { merge_one: true, kept: keep, merged_ids: ids, merged_names: others.map((o) => o.name), name_before: k.name, name_after: name,
      titles_before: [k.title, ...others.map((o) => o.title)], title_after: title } }]);
  return { kept: keep, merged: ids, name, title };
}
