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
import { isProviderDomain } from "./contact-match.rules.js";
import { logEvents } from "./leads.events.js";
import { mergePeoplePair } from "./person-duplicates.service.js";

type Q = pg.PoolClient;

export const mergeOneBody = z.object({ keep: z.string().uuid(), ids: z.array(z.string().uuid()).min(1).max(20) }).strict()
  .refine((b) => !b.ids.includes(b.keep), { message: "keep cannot be one of ids" })
  .refine((b) => new Set(b.ids).size === b.ids.length, { message: "ids repeat" });

export class MergeOneError extends Error {
  constructor(public readonly code: "person_not_found" | "different_companies" | "not_merged_into_keep" | "would_add_a_value", message: string) { super(message); }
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
 *   2. a lone first name that starts exactly ONE fuller name on the company ("Nithin" / "Nithin Muktesh"); never when the lone name
 *      carries only a phone of another country than the rest of the group's ("Leo" +52 on a +44 "Leo Ayaoge"), and never when the lone
 *      word is only the company's own name and its number is not the other's ("Vivint" 651 vs "Vivint Miriam" 800);
 *   3. a phone-card alias "<company word> <first name>" against the ONE full name on the company that starts with that first name
 *      ("Acme Zach" / "Zach Shifflett"); with "Zach Smith" and "Zach Jones" on file the alias joins neither.
 * AUDIT 01:35Z (172.1 audit): a join is refused when it would put two different full names, or two different own-domain personal
 * mailboxes of which one does not fit the name (jatorres@ under "Griselda Valle"), into one group — checked against the WHOLE group,
 * so an alias or a lone name can never bridge two people. Names with "@" or blank are never grouped. The keep is the fullest real name.
 */
export type DedupePerson = { id: string; name: string | null; emails?: ReadonlyArray<string | null | undefined>; phones?: ReadonlyArray<string | null | undefined> };
const nameWords = (s: string | null | undefined): string[] =>
  String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter(Boolean);
const ROLE_BOX = /^(info|sales\d*|purchas\w*|shipping|contact\w*|hello|admin|office|orders?|wholesale|buying|buyer|export|import|customer\w*|support|service\w*|account\w*|ventas|compras|gerencia|team|marketing|offers?|ops|operations|hr|billing|invoices?|ar|ap|noreply|no-reply|newsletter|mail|email)$/;
/** An own-domain personal mailbox's local part, or null (free mail, a role box, no email). */
const personalBox = (e: unknown): string | null => {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(String(e ?? "").trim().toLowerCase()); if (!m) return null;
  return isProviderDomain(m[2]) || ROLE_BOX.test(m[1]!.replace(/[._-]?\d+$/, "")) ? null : m[1]!;
};
/** A mailbox fits a name when it holds the first name, the surname, or initial + surname ("jsmith", "j.smith", "smithj"). */
const boxFits = (box: string, w: string[]): boolean => {
  const b = box.replace(/[^a-z]/g, ""); if (!w.length) return true;
  const first = w[0]!, last = w[w.length - 1]!;
  return (first.length >= 3 && b.includes(first)) || (w.length > 1 && last.length >= 3 && b.includes(last))
    || (w.length > 1 && (b.startsWith(first[0]! + last) || b.startsWith(last + first[0]!)));
};
const countryOf = (p: unknown): string | null => {
  const raw = String(p ?? "").trim(); const d = raw.replace(/\D/g, ""); if (d.length < 7) return null;
  if (!raw.startsWith("+")) return d.length === 10 || (d.length === 11 && d.startsWith("1")) ? "1" : null;
  if (d.startsWith("1")) return "1";
  const two = d.slice(0, 2); return ["52", "44", "34", "33", "39", "49", "86", "57", "58", "51", "54", "55", "56", "61", "81", "82", "91", "92", "90", "31", "41", "43", "45", "46", "47", "48", "30", "32", "36", "40", "60", "62", "63", "64", "65", "66", "84", "93", "94", "95", "98", "20", "27"].includes(two) ? two : d.slice(0, 3);
};
export function dedupeGroups(people: ReadonlyArray<DedupePerson>, companyName: string | null): Array<{ keep: string; ids: string[] }> {
  const ok = people.filter((p) => (p.name ?? "").trim() && !(p.name ?? "").includes("@") && nameWords(p.name).length);
  const coWords = new Set(nameWords(companyName).filter((w) => w.length >= 3));
  const W = new Map(ok.map((p) => [p.id, nameWords(p.name)]));
  const isFull = (w: string[]) => w.length >= 2 && !coWords.has(w[0]!);
  const fullNames = [...new Set(ok.map((p) => W.get(p.id)!).filter(isFull).map((w) => w.join(" ")))];
  const fullStarting = (tok: string) => fullNames.filter((n) => n.split(" ")[0] === tok);
  const countries = (p: DedupePerson) => new Set((p.phones ?? []).map(countryOf).filter((c): c is string => !!c));
  const parent = new Map(ok.map((p) => [p.id, p.id]));
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; return r; };
  const members = (root: string) => ok.filter((p) => find(p.id) === root);
  /** The whole joined group must stay ONE person: one distinct full name at most, and every own-domain personal mailbox fits it. */
  const groupOk = (g: DedupePerson[]): boolean => {
    const full = [...new Set(g.map((p) => W.get(p.id)!).filter(isFull).map((w) => w.join(" ")))];
    if (full.length > 1) return false;
    const ref = full[0] ? full[0].split(" ") : W.get(g[0]!.id)!;
    // two members each with an own-domain personal mailbox, and one member's mailboxes all belong to someone else -> two people
    const boxes = g.map((p) => (p.emails ?? []).map(personalBox).filter((b): b is string => !!b)).filter((bs) => bs.length);
    if (boxes.length >= 2 && boxes.some((bs) => !bs.some((b) => boxFits(b, ref)))) return false;
    // a phone-only lone name ("Leo" +52) joins only when its country is a country of the rest of the group
    const named = g.filter((p) => W.get(p.id)!.length >= 2 || (p.emails ?? []).some((e) => !!e));
    const namedC = new Set(named.flatMap((p) => [...countries(p)]));
    for (const p of g) {
      if (W.get(p.id)!.length !== 1 || (p.emails ?? []).some((e) => !!e)) continue;
      const pc = countries(p); if (pc.size && namedC.size && ![...pc].some((c) => namedC.has(c))) return false;
    }
    // two members with phones and not one number in common, where one of them is only the company's own name ("Vivint") -> two lines
    const coOnly = g.filter((p) => W.get(p.id)!.every((w) => coWords.has(w)));
    const keys = (p: DedupePerson) => new Set((p.phones ?? []).map((x) => String(x ?? "").replace(/\D/g, "").slice(-10)).filter((k) => k.length === 10));
    for (const a of coOnly) for (const b of g) if (a !== b && keys(a).size && keys(b).size && ![...keys(a)].some((k) => keys(b).has(k))) return false;
    return true;
  };
  const join = (a: string, b: string): boolean => {
    const x = find(a), y = find(b); if (x === y) return true;
    if (!groupOk([...members(x), ...members(y)])) return false;
    parent.set(y, x); return true;
  };
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) {
    const a = W.get(ok[i]!.id)!, b = W.get(ok[j]!.id)!;
    if (a.join(" ") === b.join(" ")) { join(ok[i]!.id, ok[j]!.id); continue; }
    const [s, l, sid, lid] = a.length <= b.length ? [a, b, ok[i]!.id, ok[j]!.id] : [b, a, ok[j]!.id, ok[i]!.id];
    if (s.length === 1 && l.length >= 2 && l[0] === s[0]) {
      // the lone word starts ONE fuller name ("Nithin" / "Nithin Muktesh"), or it is the company's own word and the fuller name is
      // "<company word> <name>" ("Charlz" / "Charlz Z"); the whole-group check refuses a different line ("Vivint" 651 vs 800)
      const starts = ok.map((p) => W.get(p.id)!).filter((w) => w.length >= 2 && w[0] === s[0]).map((w) => w.join(" "));
      if (new Set(starts).size !== 1) continue;
      join(sid, lid); continue;
    }
    for (const [x, y, xid, yid] of [[a, b, ok[i]!.id, ok[j]!.id], [b, a, ok[j]!.id, ok[i]!.id]] as const) {
      if (x.length === 2 && isFull(y) && coWords.has(x[0]!) && x[1] === y[0] && x[1]!.length >= 3 && fullStarting(x[1]!).length === 1) { join(xid, yid); break; }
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
  const rows = (await c.query<{ id: string; name: string | null; company_id: string; company: string; emails: string[]; phones: string[] }>(
    `SELECT p.id::text, p.name, p.company_id::text, co.name AS company,
            array_remove(array_prepend(p.email, coalesce(p.other_emails, '{}'::text[])), NULL) AS emails, coalesce(p.phones, '{}'::text[]) AS phones
       FROM perfume.contact_people p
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

// ------------------------------------------------------------------ undo one merge (ROUND 172.1 audit)
/**
 * POST /people/unmerge-one {keep, merged_id, keeper}: the merged person comes back as it was (its row was only archived), the keeper's
 * email / other_emails / phones go back to the given pre-merge values (a SUBSET of what it has now: this can only take values off, never
 * add one), the phone cards carrying only the merged person's numbers go back to it, and a person_unmerged event is written.
 * Refused unless a person_merged event shows merged_id was merged into keep. Nothing is deleted.
 */
export const unmergeOneBody = z.object({
  keep: z.string().uuid(), merged_id: z.string().uuid(),
  keeper: z.object({ email: z.string().max(320).nullable(), other_emails: z.array(z.string().max(320)).max(100), phones: z.array(z.string().max(60)).max(100) }).strict(),
}).strict();
const key10 = (p: string) => p.replace(/\D/g, "").slice(-10);
export async function unmergePeopleOne(c: Q, uid: string, b: z.infer<typeof unmergeOneBody>) {
  const rows = (await c.query<{ id: string; company_id: string; name: string | null; email: string | null; other_emails: string[] | null;
    phones: string[] | null; email_count: number | null; archived: boolean }>(
    `SELECT id::text, company_id::text, name, email, other_emails, phones, email_count, archived_at IS NOT NULL AS archived
       FROM perfume.contact_people WHERE id = ANY($1::uuid[]) FOR UPDATE`, [[b.keep, b.merged_id]])).rows;
  const keep = rows.find((r) => r.id === b.keep), gone = rows.find((r) => r.id === b.merged_id);
  if (!keep || !gone || keep.archived || !gone.archived) throw new MergeOneError("person_not_found", "The keeper must be live and the merged person archived.");
  if (keep.company_id !== gone.company_id) throw new MergeOneError("different_companies", "The two people are on different companies.");
  const ev = await c.query(`SELECT 1 FROM perfume.lead_events WHERE entity = 'person' AND entity_id = $1::uuid AND action = 'person_merged'
      AND detail->>'merged_id' = $2 LIMIT 1`, [b.keep, b.merged_id]);
  if (!ev.rowCount) throw new MergeOneError("not_merged_into_keep", "No person_merged event joins these two people.");
  const nowEmails = new Set([keep.email, ...(keep.other_emails ?? [])].filter((e): e is string => !!e).map((e) => e.toLowerCase()));
  const nowPhones = new Set((keep.phones ?? []).map(key10));
  const asked = [b.keeper.email, ...b.keeper.other_emails].filter((e): e is string => !!e);
  if (asked.some((e) => !nowEmails.has(e.toLowerCase())) || b.keeper.phones.some((p) => !nowPhones.has(key10(p))))
    throw new MergeOneError("would_add_a_value", "The keeper's values must be a subset of what it holds now: unmerge only takes values off.");
  await c.query(`UPDATE perfume.contact_people SET archived_at = NULL, updated_at = now() WHERE id = $1::uuid`, [gone.id]);
  await c.query(`UPDATE perfume.contact_people SET email = $2, other_emails = $3::text[], phones = $4::text[],
      email_count = GREATEST(coalesce(email_count, 0) - coalesce($5::int, 0), 0), updated_at = now() WHERE id = $1::uuid`,
    [keep.id, b.keeper.email, b.keeper.other_emails, b.keeper.phones, gone.email_count]);
  const goneKeys = [...new Set((gone.phones ?? []).map(key10).filter((k) => k.length === 10))];
  const keepKeys = [...new Set(b.keeper.phones.map(key10).filter((k) => k.length === 10))];
  const cards = goneKeys.length ? (await c.query(`UPDATE perfume.phone_contacts SET assigned_person_id = $2::uuid
      WHERE assigned_person_id = $1::uuid AND archived_at IS NULL AND phone_keys && $3::text[] AND NOT (phone_keys && $4::text[])`,
    [keep.id, gone.id, goneKeys, keepKeys])).rowCount ?? 0 : 0;
  await logEvents(c, uid, [{ entity: "person", entity_id: keep.id, company_id: keep.company_id, action: "person_unmerged",
    detail: { kept: keep.name, restored: gone.name ?? gone.email, restored_id: gone.id, cards_moved_back: cards, why: "172.1 dedupe audit" } }]);
  return { restored: gone.id, keep: keep.id, cards_moved_back: cards };
}
