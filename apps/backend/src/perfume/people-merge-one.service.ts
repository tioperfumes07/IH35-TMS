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

// ------------------------------------------------------------------ person dedupe across every company (ROUND 172.1b)
/**
 * Two people of ONE company are the same person when (owner/lead 12-14):
 *   1. the same name, accent / case / punctuation blind;
 *   2. one name is a single word that is the first word of the other ("Nithin" / "Nithin Muktesh") — only when that word starts ONE
 *      fuller name on the company (with "Nithin Muktesh" and "Nithin Rao" on file, "Nithin" is left alone);
 *   3. a phone-card name "<company word> <first name>" against "<first name> <surname>" ("Acme Zach" / "Zach Shifflett"): the first word
 *      is a word of the company's name and the last word is the other's first word.
 * Names with "@" or blank are never grouped. The keep is the fullest real name; mergePeopleOne() does the merge.
 */
export type DedupePerson = { id: string; name: string | null };
const nameWords = (s: string | null | undefined): string[] =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
export function dedupeGroups(people: ReadonlyArray<DedupePerson>, companyName: string | null): Array<{ keep: string; ids: string[] }> {
  const ok = people.filter((p) => (p.name ?? "").trim() && !(p.name ?? "").includes("@") && nameWords(p.name).length);
  const coWords = new Set(nameWords(companyName).filter((w) => w.length >= 3));
  const parent = new Map(ok.map((p) => [p.id, p.id]));
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; return r; };
  const join = (a: string, b: string) => { const x = find(a), y = find(b); if (x !== y) parent.set(y, x); };
  const W = new Map(ok.map((p) => [p.id, nameWords(p.name)]));
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) {
    const a = W.get(ok[i]!.id)!, b = W.get(ok[j]!.id)!;
    if (a.join(" ") === b.join(" ")) { join(ok[i]!.id, ok[j]!.id); continue; }
    const [s, l, sid, lid] = a.length <= b.length ? [a, b, ok[i]!.id, ok[j]!.id] : [b, a, ok[j]!.id, ok[i]!.id];
    if (s.length === 1 && l.length >= 2 && l[0] === s[0]) {
      const fuller = ok.filter((p) => { const w = W.get(p.id)!; return w.length >= 2 && w[0] === s[0]; });
      const distinct = new Set(fuller.map((p) => W.get(p.id)!.join(" ")));
      if (distinct.size === 1) join(sid, lid);
      continue;
    }
    for (const [x, y, xid, yid] of [[a, b, ok[i]!.id, ok[j]!.id], [b, a, ok[j]!.id, ok[i]!.id]] as const) {
      if (x.length === 2 && y.length >= 2 && coWords.has(x[0]!) && !coWords.has(y[0]!) && x[1] === y[0] && x[1]!.length >= 3) { join(xid, yid); break; }
    }
  }
  const groups = new Map<string, DedupePerson[]>();
  for (const p of ok) groups.set(find(p.id), [...(groups.get(find(p.id)) ?? []), p]);
  const score = (p: DedupePerson) => { const w = W.get(p.id)!; return (coWords.has(w[0]!) ? 0 : 100) + w.length * 10 + (p.name ?? "").length / 100; };
  return [...groups.values()].filter((g) => g.length > 1).map((g) => {
    const keep = [...g].sort((x, y) => score(y) - score(x) || x.id.localeCompare(y.id))[0]!;
    return { keep: keep.id, ids: g.filter((p) => p.id !== keep.id).map((p) => p.id) };
  });
}

export const dedupeBody = z.object({ dry_run: z.boolean().default(true) }).strict();
export type DedupeResult = { dry_run: boolean; companies_with_2_or_more: number; groups: number; people_in_groups: number; merged: number;
  people_live_before: number; people_live_after: number; sample: Array<{ company: string; keep: string; merged: string[] }> };

export async function dedupeAllPeople(c: Q, uid: string, opts: { dry_run: boolean }): Promise<DedupeResult> {
  const count = async () => Number((await c.query<{ n: string }>(
    `SELECT count(*)::text AS n FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND co.archived_at IS NULL AND co.merged_into_id IS NULL`)).rows[0]?.n ?? 0);
  const before = await count();
  const rows = (await c.query<{ id: string; name: string | null; company_id: string; company: string }>(
    `SELECT p.id::text, p.name, p.company_id::text, co.name AS company FROM perfume.contact_people p
       JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND co.archived_at IS NULL AND co.merged_into_id IS NULL
        AND p.company_id IN (SELECT company_id FROM perfume.contact_people WHERE archived_at IS NULL GROUP BY company_id HAVING count(*) >= 2)
      ORDER BY p.company_id, p.id`)).rows;
  const byCo = new Map<string, typeof rows>();
  for (const r of rows) byCo.set(r.company_id, [...(byCo.get(r.company_id) ?? []), r]);
  const names = new Map(rows.map((r) => [r.id, r.name ?? ""]));
  const all: Array<{ company: string; keep: string; ids: string[] }> = [];
  for (const ps of byCo.values()) for (const g of dedupeGroups(ps, ps[0]!.company)) all.push({ company: ps[0]!.company, ...g });
  let merged = 0;
  if (!opts.dry_run) for (const g of all) { await mergePeopleOne(c, uid, g.keep, g.ids); merged += g.ids.length; }
  return { dry_run: opts.dry_run, companies_with_2_or_more: byCo.size, groups: all.length, people_in_groups: all.reduce((n, g) => n + g.ids.length + 1, 0),
    merged, people_live_before: before, people_live_after: opts.dry_run ? before : await count(),
    sample: all.slice(0, 50).map((g) => ({ company: g.company, keep: names.get(g.keep) ?? "", merged: g.ids.map((i) => names.get(i) ?? "") })) };
}
