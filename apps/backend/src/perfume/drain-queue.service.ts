/**
 * ROUND 179.1 — drain the research queue (12-16-2026: 1,333 values found and never applied while complete is 534 of 2,810).
 *
 * Every QUEUED candidate is judged by the round's rules, in this order, and nothing else:
 *   1. GONE        — its company is not on file, archived, or merged away            -> rejected, reason recorded
 *   2. SAME        — the value equals what is on file (the ledger calls it a confirmation) -> rejected, reason recorded
 *   3. DUPLICATE   — another queued candidate for the same company and kind carries the same value -> rejected, reason names the one kept
 *   3b. STOPLIST  — (ROUND 179.5) a person name that is a department / role word, the company's own name, or a word of the company
 *                    name or its domain (the 178.3 rule) -> rejected, reason recorded; never applied
 *   4. AUTO-APPLY  — only when ALL hold: kind phone / address / city / state / country / website / company_name (-> legal_name), and
 *                    (ROUND 179.5) zip / google_place_id / maps_uri / person_name / person_title (a person value only onto the person
 *                    it names, into that person's BLANK name / title);
 *                    the field on the company is BLANK; source_type own_site / own_social / registry / linkedin; evidence_url
 *                    (source_url) present AND its registrable host is the company's own website or domain. Written through the
 *                    owner's one apply path (decideQueueCandidate: fill-blank, 409 on a filled field, history row).
 *   4b. TITLE      — (ROUND 179.9) a person_title with no person_id stays queued, but says WHICH person on file it names, or the
 *                    ambiguity (person-title-match.ts); a real drain writes that reason on the ledger row. Nothing is applied by it.
 *   5. anything else stays QUEUED, untouched, and is counted by the reason it needs the owner's eye.
 * Never applied without evidence_url, never over a non-blank field, never deleted (a rejection is a ledger row with its reason).
 * dry_run (the default) changes nothing and returns the same counts.
 */
import type pg from "pg";
import { z } from "zod";
import { sameFieldValue, hostOf } from "./contact-match.rules.js";
import { sameLegalName } from "./legal-name.rules.js";
import { createPersonFromQueue, decideQueueCandidate, KIND_COLUMN, QueueDecideError } from "./research-ledger.service.js";
import { loadOurIdentity, NO_IDENTITY, ourOwnRefusal, type OurIdentity } from "./our-identity.service.js";
import { loadPageProof, ownPageRefusal, type PageOwner } from "./own-page-gate.service.js";
import { matchTitle, TITLE_BUCKET, type RosterPerson, type TitleMatch } from "./person-title-match.js";
import { splitTitle } from "./research-reconcile.service.js";
import { nameKey } from "./contact-match.rules.js";
import { contactsCompleteness } from "./contacts-export.service.js";
import { DEPARTMENT_STOPLIST, domainLabels, squash } from "./person-name-from-email.rules.js";

export const drainBody = z.object({ dry_run: z.boolean().default(true) }).strict();

export const AUTO_KINDS = new Set(["phone", "address", "city", "state", "country", "website", "company_name",
  // ROUND 179.5 (owner 12-16: 301 answers queued only because of this list; no_named_person 2,163 of 3,603)
  "person_name", "person_title", "zip", "google_place_id", "maps_uri"]);
export const PERSON_KINDS = new Set(["person_name", "person_title"]);
export const AUTO_SOURCES = new Set(["own_site", "own_social", "registry", "linkedin",
  // ROUND 179.6: an accepted Google business listing (owner evidence law). No own-domain host test for it — instead the company must
  // carry that listing: a google_place_id / maps_uri on file, or one this drain applies for it, or the value IS the listing id / link.
  "google_place"]);
/** The sources a person value (and a person created from one) may come from: own evidence on the company's own domain only. */
export const OWN_SOURCES = new Set(["own_site", "own_social", "registry", "linkedin"]);
export const LISTING_KINDS = new Set(["google_place_id", "maps_uri"]);

export const REASON = {
  gone_missing: "rejected (ROUND 179.1): the company of this value is not on file",
  gone_archived: "rejected (ROUND 179.1): the company is archived",
  gone_merged: "rejected (ROUND 179.1): the company was merged away",
  same: "rejected (ROUND 179.1): same as on file — the value is already on the profile (a confirmation, nothing to write)",
  duplicate: (keep: string) => `rejected (ROUND 179.1): duplicate of queued candidate ${keep} (same company, kind and value)`,
  applied: "applied (ROUND 179.1): blank field, own source, evidence on the company's own domain",
  stoplist: (why: string) => `rejected (ROUND 179.5): not a person's name — ${why} (178.3 department stoplist)`,
  applied_listing: "applied (ROUND 179.6): blank field, accepted Google listing of this company (place id / maps link on file)",
  created: "applied (ROUND 179.6): person created — the company had no people; own source, evidence on the company's own domain",
  compete: "two names compete for a company with no people (owner decides)",
} as const;

/** Registrable host: acme.com from https://www.shop.acme.com/x; acme.com.mx from acme.com.mx. */
export function registrable(s: unknown): string | null {
  const h = hostOf(s);
  if (!h) return null;
  const l = h.replace(/^www\./, "").split(".").filter(Boolean);
  if (l.length < 2) return null;
  const n = l.length;
  const twoPart = n >= 3 && ["com", "net", "co", "org", "gob", "gov", "edu", "ac"].includes(l[n - 2]!) && l[n - 1]!.length === 2;
  return (twoPart ? l.slice(n - 3) : l.slice(n - 2)).join(".");
}

export type DrainCand = { id: string; company_id: string | null; person_id?: string | null; kind: string; value: string; source_type: string | null;
  source_url: string | null; score: number | null; found_at: string | null; reason?: string | null };
/** The person a person_name / person_title names (live, at its company), or undefined. */
export type DrainPerson = { id: string; company_id: string; name: string | null; title: string | null };
export type DrainCompany = { id: string; archived: boolean; merged: boolean; name: string | null; legal_name: string | null; website: string | null;
  domain: string | null; fields: Record<string, string | null>;
  /** ROUND 179.6: live people at the company (undefined = not measured: no person is created). */
  people?: number;
  /** ROUND 179.9: those people (undefined = not loaded: a title keeps the plain reason). */
  roster?: RosterPerson[];
  /** ROUND 180.3b: what proves a page is the company's (undefined = not loaded: the write path asks the database itself). */
  proof?: Pick<PageOwner, "emails" | "page_names"> };
export type Verdict =
  | { decision: "rejected"; why: "gone" | "same" | "duplicate" | "stoplist" | "ours"; reason: string }
  | { decision: "apply"; reason: string }
  | { decision: "create"; reason: string; title_id: string | null }
  | { decision: "with_person"; reason: string; name_id: string }
  | { decision: "queued"; why: string; title?: TitleMatch };

const blank = (v: unknown): boolean => v == null || String(v).trim() === "" || String(v).trim().toLowerCase() === "not verified";
const onFileOf = (k: string, co: DrainCompany): string | null => k === "company_name" ? co.legal_name : (co.fields[(KIND_COLUMN as Record<string, string>)[k] ?? k] ?? null);
/** The person a person value names: only through its person_id, live and at the same company. */
const personOf = (c: DrainCand, people: Map<string, DrainPerson>): DrainPerson | undefined => {
  const p = c.person_id ? people.get(c.person_id) : undefined;
  return p && p.company_id === c.company_id ? p : undefined;
};
/** The value a person candidate carries for its field: a title without the "Name — " in front of it. */
const personValue = (c: DrainCand): string => { const t = c.kind === "person_title" ? splitTitle(c.value) : null; return t?.title ? t.title : c.value; };
const personOnFile = (c: DrainCand, p: DrainPerson | undefined): string | null => (!p ? null : c.kind === "person_name" ? p.name : p.title);

const STOP = new Set<string>(DEPARTMENT_STOPLIST);
/** ROUND 179.5 — the 178.3 rule applied to a FOUND name: null when it may be a person's name, else why not. */
export function personNameRefusal(name: string, co: Pick<DrainCompany, "name" | "legal_name" | "website" | "domain">): string | null {
  const words = String(name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (!words.length) return "no letters";
  const dept = words.find((w) => STOP.has(w));
  if (dept) return `"${dept}" is a department / role word`;
  const names = [co.name, co.legal_name].map(squash).filter(Boolean);
  if (names.includes(squash(name))) return "it is the company's own name";
  const labels = [...domainLabels(co.website), ...domainLabels(co.domain)].map(squash).filter(Boolean);
  const hit = words.find((w) => w.length >= 3 && (names.some((n) => n.includes(w)) || labels.some((l) => l.includes(w))));
  if (hit) return `"${hit}" is a word of the company name or its domain`;
  return null;
}

/** Same value as on file. A company name counts against both names (the registry's form of the trade name is a finding). */
export function sameAsOnFile(c: DrainCand, co: DrainCompany, person?: DrainPerson): boolean {
  if (PERSON_KINDS.has(c.kind)) { const f = personOnFile(c, person); return !blank(f) && squash(f) === squash(personValue(c)); }
  if (c.kind === "company_name") return (!blank(co.legal_name) && sameLegalName(c.value, co.legal_name)) || (c.source_type !== "registry" && sameLegalName(c.value, co.name));
  if (!(c.kind in KIND_COLUMN)) return false;
  const f = onFileOf(c.kind, co);
  return !blank(f) && sameFieldValue(c.kind as Parameters<typeof sameFieldValue>[0], c.value, f);
}
const sameValue = (kind: string, a: string, b: string): boolean =>
  PERSON_KINDS.has(kind) ? squash(a) === squash(b) : kind === "company_name" ? sameLegalName(a, b) : kind in KIND_COLUMN ? sameFieldValue(kind as Parameters<typeof sameFieldValue>[0], a, b) : a.trim().toLowerCase() === b.trim().toLowerCase();

export const NO_PERSON = "no person on file for this value (owner decides whether to add one)";
/** The four auto-apply conditions; the first that fails is the reason the value waits for the owner. */
export function applyBlocker(c: DrainCand, co: DrainCompany, person?: DrainPerson, listed = false): string | null {
  if (!AUTO_KINDS.has(c.kind)) return `kind ${c.kind}: not auto-applied (owner decides)`;
  if (PERSON_KINDS.has(c.kind)) {
    if (!person) return NO_PERSON;
    if (!blank(personOnFile(c, person))) return "field already filled with a different value (never overwritten)";
  } else if (!blank(onFileOf(c.kind, co))) return "field already filled with a different value (never overwritten)";
  if (c.source_type === "google_place" && !PERSON_KINDS.has(c.kind)) return listingBlocker(c, co, listed);
  return ownEvidenceBlocker(c, co);
}

export const NOT_OUR_PAGE = "the page is not proven to be this company's (owner decides)";
/** Own evidence: an own source and an evidence_url on the company's own registrable domain. Never relaxed (ROUND 179.1). */
export function ownEvidenceBlocker(c: DrainCand, co: DrainCompany): string | null {
  if (!OWN_SOURCES.has(c.source_type ?? "")) return `source ${c.source_type ?? "none"}: not own site / own social / registry / linkedin`;
  if (blank(c.source_url)) return "no evidence_url";
  const ev = registrable(c.source_url);
  const own = [registrable(co.website), registrable(co.domain)].filter((x): x is string => !!x);
  if (!own.length) return "company has no own website or domain to match the evidence against";
  if (!ev || !own.includes(ev)) return "evidence_url is not on the company's own domain";
  // ROUND 180.3b: "own domain" above is the website field, which can be wrong. The page itself must be proven to be the company's.
  if (co.proof && ownPageRefusal({ source_type: c.source_type, source_url: c.source_url }, { name: co.name, legal_name: co.legal_name, ...co.proof })) return NOT_OUR_PAGE;
  return null;
}

/** ROUND 179.6 — a value from the company's Google listing: evidence_url present AND the company carries that listing — a place id / maps
 *  link on file, one applied in this same drain (listed), or the value is itself the listing id / link. */
export function listingBlocker(c: DrainCand, co: DrainCompany, listed: boolean): string | null {
  if (blank(c.source_url)) return "no evidence_url";
  if (LISTING_KINDS.has(c.kind)) return null;
  if (!blank(co.fields.google_place_id) || !blank(co.fields.maps_uri) || listed) return null;
  return "source google_place: the company has no Google place id or maps link for this listing";
}

/** Rank inside a duplicate group: the one kept is the one that could be applied, then the higher score, then the earlier find. */
const rank = (c: DrainCand, co: DrainCompany, person?: DrainPerson): [number, number, string, string] =>
  [applyBlocker(c, co, person) === null ? 0 : 1, -(c.score ?? -1), c.found_at ?? "9999", c.id];
const before = (a: [number, number, string, string], b: [number, number, string, string]): boolean => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!;
  return false;
};

/** ROUND 180.3: it always equals a form on file, and is never a find of its own — not "same", not a "duplicate", never applied here. */
export const PLAN_QUESTION = "which country code is right for a number on file (owner decides)";

/** Judge every queued candidate at once (pure: no database). */
export function judge(cands: DrainCand[], companies: Map<string, DrainCompany>, people: Map<string, DrainPerson> = new Map(), ours: OurIdentity = NO_IDENTITY): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  const live: DrainCand[] = [];
  for (const c of cands) {
    const co = c.company_id ? companies.get(c.company_id) : undefined;
    if (!co) out.set(c.id, { decision: "rejected", why: "gone", reason: REASON.gone_missing });
    else if (co.merged) out.set(c.id, { decision: "rejected", why: "gone", reason: REASON.gone_merged });
    else if (co.archived) out.set(c.id, { decision: "rejected", why: "gone", reason: REASON.gone_archived });
    else if (ourOwnRefusal(c.kind, c.value, ours)) out.set(c.id, { decision: "rejected", why: "ours", reason: ourOwnRefusal(c.kind, c.value, ours)! });
    else if (c.source_type === "numbering_plan") out.set(c.id, { decision: "queued", why: PLAN_QUESTION });
    else if (sameAsOnFile(c, co, personOf(c, people))) out.set(c.id, { decision: "rejected", why: "same", reason: REASON.same });
    else {
      const refused = c.kind === "person_name" ? personNameRefusal(c.value, co) : null;
      if (refused) out.set(c.id, { decision: "rejected", why: "stoplist", reason: REASON.stoplist(refused) });
      else live.push(c);
    }
  }
  // Duplicates: same company + kind + value among the live queued ones; one is kept, the rest are rejected naming it.
  const groups = new Map<string, DrainCand[]>();
  // A person value belongs to its person: the slot is company + kind + person.
  const slotOf = (c: DrainCand) => `${c.company_id}|${c.kind}${PERSON_KINDS.has(c.kind) ? `|${c.person_id ?? "-"}` : ""}`;
  for (const c of live) { const k = slotOf(c); groups.set(k, [...(groups.get(k) ?? []), c]); }
  const kept: DrainCand[] = [];
  for (const g of groups.values()) {
    const clusters: DrainCand[][] = [];
    for (const c of g) { const cl = clusters.find((x) => sameValue(c.kind, x[0]!.value, c.value)); if (cl) cl.push(c); else clusters.push([c]); }
    for (const cl of clusters) {
      const co = companies.get(cl[0]!.company_id!)!;
      let best = cl[0]!;
      for (const c of cl) if (before(rank(c, co, personOf(c, people)), rank(best, co, personOf(best, people)))) best = c;
      kept.push(best);
      for (const c of cl) if (c !== best) out.set(c.id, { decision: "rejected", why: "duplicate", reason: REASON.duplicate(best.id) });
    }
  }
  // Two different values for one blank field: only the best-ranked may fill it; the other waits (the field is no longer blank).
  const filled = new Set<string>();
  kept.sort((a, b) => (before(rank(a, companies.get(a.company_id!)!, personOf(a, people)), rank(b, companies.get(b.company_id!)!, personOf(b, people))) ? -1 : 1));
  // ROUND 179.6: the listing id / link is judged first, so a company's other Google values may lean on a listing applied in this run.
  const listed = new Set<string>();
  const judgeOne = (c: DrainCand) => {
    const co = companies.get(c.company_id!)!;
    const blocker = applyBlocker(c, co, personOf(c, people), listed.has(c.company_id!));
    const slot = slotOf(c);
    if (blocker) out.set(c.id, { decision: "queued", why: blocker });
    else if (filled.has(slot)) out.set(c.id, { decision: "queued", why: "another value for the same blank field was applied first (owner decides between them)" });
    else {
      filled.add(slot);
      if (LISTING_KINDS.has(c.kind)) listed.add(c.company_id!);
      out.set(c.id, { decision: "apply", reason: c.source_type === "google_place" ? REASON.applied_listing : REASON.applied });
    }
  };
  for (const c of kept) if (LISTING_KINDS.has(c.kind)) judgeOne(c);
  for (const c of kept) if (!LISTING_KINDS.has(c.kind)) judgeOne(c);
  createPeople(kept, companies, people, out);
  // ROUND 179.9: a title still waiting for a person says which person it names, or why that is ambiguous. Still queued, never applied.
  for (const c of kept) {
    const v = out.get(c.id), roster = companies.get(c.company_id!)!.roster;
    if (c.kind !== "person_title" || c.person_id || !roster || v?.decision !== "queued" || v.why !== NO_PERSON) continue;
    const title = matchTitle(c.value, roster);
    out.set(c.id, { decision: "queued", why: TITLE_BUCKET[title.status], title });
  }
  return out;
}

/**
 * ROUND 179.6 — a company with NO people: its one found name becomes a person. The name already passed the 178.3 stoplist (judge rejects a
 * refused one before this). It must also pass the own-evidence rule (own source, evidence on the company's own domain). Two different
 * names for the company -> neither, both wait "two names compete". The title comes from the company's one company-level title with own
 * evidence; two different titles -> no title (they wait). ROUND 179.9: a title that names somebody is taken only when it names THIS person;
 * a bare title only when no title at the company names anybody. A company that has a person, or whose people were not counted, is untouched.
 */
function createPeople(kept: DrainCand[], companies: Map<string, DrainCompany>, people: Map<string, DrainPerson>, out: Map<string, Verdict>): void {
  const byCo = new Map<string, { names: DrainCand[]; titles: DrainCand[] }>();
  for (const c of kept) {
    if (!PERSON_KINDS.has(c.kind) || personOf(c, people) || c.person_id) continue;
    const co = companies.get(c.company_id!)!;
    if (co.people !== 0) continue;
    const v = out.get(c.id);
    if (v?.decision !== "queued") continue;
    const own = ownEvidenceBlocker(c, co);
    if (own) { out.set(c.id, { decision: "queued", why: own }); continue; }
    const g = byCo.get(co.id) ?? { names: [], titles: [] };
    (c.kind === "person_name" ? g.names : g.titles).push(c);
    byCo.set(co.id, g);
  }
  for (const g of byCo.values()) {
    if (!g.names.length) continue;
    if (g.names.length > 1) { for (const n of g.names) out.set(n.id, { decision: "queued", why: REASON.compete }); continue; }
    const name = g.names[0]!;
    const named = g.titles.filter((t) => splitTitle(t.value).title !== "");
    const mine = named.length ? named.filter((t) => nameKey(splitTitle(t.value).name) === nameKey(name.value)) : g.titles;
    const title = mine.length === 1 ? mine[0]! : null;
    out.set(name.id, { decision: "create", reason: REASON.created, title_id: title?.id ?? null });
    if (title) out.set(title.id, { decision: "with_person", reason: REASON.created, name_id: name.id });
  }
}

export type DrainResult = { dry_run: boolean; queued_before: number; queued_after: number;
  applied: number; applied_by_kind: Record<string, number>;
  rejected: number; rejected_same: number; rejected_duplicate: number; rejected_gone: number; rejected_stoplist: number;
  /** ROUND 180.3c: our own phone / e-mail / domain found for a counterparty. */
  rejected_ours: number;
  people_created: number; titles_with_person: number; google_place_applied: number; companies_two_names: number;
  still_queued: number; still_queued_by_reason: Record<string, number>; apply_refused: Record<string, number>;
  /** ROUND 179.9: every queued title without a person, with the person it names or the ambiguity. titles_reworded = ledger reasons written. */
  title_matches: Array<TitleMatch & { candidate_id: string; company_id: string | null; company: string | null }>; titles_reworded: number;
  complete_before: number; complete_after: number; total_live: number };

export async function drainQueue(c: pg.PoolClient, uid: string, opts: z.infer<typeof drainBody>): Promise<DrainResult> {
  const cands = (await c.query<DrainCand>(
    `SELECT id::text, company_id::text, person_id::text, kind, value, source_type, source_url, score, found_at::text, reason
       FROM perfume.research_candidates WHERE decision = 'queued' ORDER BY id`)).rows;
  const ids = [...new Set(cands.map((x) => x.company_id).filter((x): x is string => !!x))];
  const cols = [...new Set(Object.values(KIND_COLUMN))].filter((x) => x !== "legal_name");
  const companies = new Map<string, DrainCompany>();
  if (ids.length) {
    for (const r of (await c.query<Record<string, string | boolean | null>>(
      `SELECT id::text, archived_at IS NOT NULL AS archived, merged_into_id IS NOT NULL AS merged, name, legal_name, domain, ${cols.join(", ")}
         FROM perfume.contact_companies WHERE id = ANY($1::uuid[])`, [ids])).rows) {
      const fields: Record<string, string | null> = {};
      for (const k of cols) fields[k] = (r[k] as string | null) ?? null;
      companies.set(String(r.id), { id: String(r.id), archived: !!r.archived, merged: !!r.merged, name: r.name as string | null, legal_name: r.legal_name as string | null,
        website: (r.website as string | null) ?? null, domain: (r.domain as string | null) ?? null, fields });
    }
  }
  for (const [id, proof] of await loadPageProof(c, ids)) { const co = companies.get(id); if (co) co.proof = proof; }
  // ROUND 179.6: how many live people each company has (a person is created only where it is 0).
  if (ids.length) {
    for (const co of companies.values()) { co.people = 0; co.roster = []; }
    for (const r of (await c.query<RosterPerson & { company_id: string }>(
      `SELECT id::text, company_id::text, name, title FROM perfume.contact_people WHERE company_id = ANY($1::uuid[]) AND archived_at IS NULL ORDER BY company_id, created_at`,
      [ids])).rows) { const co = companies.get(r.company_id); if (co) { co.roster!.push({ id: r.id, name: r.name, title: r.title }); co.people = co.roster!.length; } }
  }
  const personIds = [...new Set(cands.map((x) => x.person_id).filter((x): x is string => !!x))];
  const people = new Map<string, DrainPerson>();
  if (personIds.length) {
    for (const p of (await c.query<DrainPerson>(
      `SELECT id::text, company_id::text, name, title FROM perfume.contact_people WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`, [personIds])).rows) people.set(p.id, p);
  }
  const before0 = await contactsCompleteness(c, {});
  const verdicts = judge(cands, companies, people, await loadOurIdentity(c));
  const res: DrainResult = { dry_run: opts.dry_run, queued_before: cands.length, queued_after: 0, applied: 0, applied_by_kind: {}, rejected: 0,
    rejected_same: 0, rejected_duplicate: 0, rejected_gone: 0, rejected_stoplist: 0, rejected_ours: 0,
    people_created: 0, titles_with_person: 0, google_place_applied: 0,
    companies_two_names: new Set(cands.filter((x) => { const v = verdicts.get(x.id); return v?.decision === "queued" && v.why === REASON.compete; }).map((x) => x.company_id)).size,
    still_queued: 0, still_queued_by_reason: {}, apply_refused: {}, title_matches: [], titles_reworded: 0,
    complete_before: before0.complete, complete_after: before0.complete, total_live: before0.total_live };
  const wait = (why: string) => { res.still_queued++; res.still_queued_by_reason[why] = (res.still_queued_by_reason[why] ?? 0) + 1; };
  // The listing id / link of a company is applied before its other Google values (they lean on it).
  const order = [...cands].sort((a, b) => Number(!LISTING_KINDS.has(a.kind)) - Number(!LISTING_KINDS.has(b.kind)));
  const listingRefused = new Set<string>();
  for (const cand of order) {
    const v = verdicts.get(cand.id)!;
    if (v.decision === "queued") {
      wait(v.why);
      if (v.title) {
        res.title_matches.push({ candidate_id: cand.id, company_id: cand.company_id, company: companies.get(cand.company_id!)?.name ?? null, ...v.title });
        // The owner reads the reason on the review card. ledger_only: the row stays queued and no profile field is written.
        if (!opts.dry_run && cand.reason !== v.title.reason) {
          await decideQueueCandidate(c, uid, cand.id, { decision: "queued", reason: v.title.reason, ledger_only: true });
          res.titles_reworded++;
        }
      }
      continue;
    }
    if (v.decision === "with_person") continue;   // counted with its name below
    if (v.decision === "create") {
      const t = v.title_id ? cands.find((x) => x.id === v.title_id) : undefined;
      if (opts.dry_run) { res.people_created++; res.applied++; if (t) { res.titles_with_person++; res.applied++; } continue; }
      await c.query("SAVEPOINT drain_one");
      try {
        await createPersonFromQueue(c, uid, cand.id, v.title_id, v.reason);
        await c.query("RELEASE SAVEPOINT drain_one");
        res.people_created++; res.applied++; if (t) { res.titles_with_person++; res.applied++; }
      } catch (e) {
        await c.query("ROLLBACK TO SAVEPOINT drain_one");
        if (!(e instanceof QueueDecideError)) throw e;
        const why = `person not created: ${e.code}`;
        res.apply_refused[why] = (res.apply_refused[why] ?? 0) + 1;
        wait(why); if (t) wait(why);
      }
      continue;
    }
    // A Google value whose company leaned on a listing that was refused in this run waits.
    if (v.decision === "apply" && cand.source_type === "google_place" && !LISTING_KINDS.has(cand.kind) && cand.company_id && listingRefused.has(cand.company_id)) {
      const co = companies.get(cand.company_id)!;
      if (blank(co.fields.google_place_id) && blank(co.fields.maps_uri)) { wait("source google_place: the listing id / link of this company was refused"); continue; }
    }
    if (v.decision === "rejected") {
      res.rejected++;
      if (v.why === "same") res.rejected_same++; else if (v.why === "duplicate") res.rejected_duplicate++;
      else if (v.why === "stoplist") res.rejected_stoplist++; else if (v.why === "ours") res.rejected_ours++; else res.rejected_gone++;
      if (!opts.dry_run) await decideQueueCandidate(c, uid, cand.id, { decision: "rejected", reason: v.reason });
      continue;
    }
    // apply: the owner's one apply path, each in its own savepoint — a refusal leaves the value queued and is counted, never forced.
    if (opts.dry_run) {
      res.applied++; res.applied_by_kind[cand.kind] = (res.applied_by_kind[cand.kind] ?? 0) + 1;
      if (cand.source_type === "google_place") res.google_place_applied++;
      continue;
    }
    await c.query("SAVEPOINT drain_one");
    try {
      const r = await decideQueueCandidate(c, uid, cand.id, { decision: "applied", reason: v.reason });
      await c.query("RELEASE SAVEPOINT drain_one");
      res.applied++; res.applied_by_kind[cand.kind] = (res.applied_by_kind[cand.kind] ?? 0) + 1;
      if (cand.source_type === "google_place") res.google_place_applied++;
      if (!r.wrote) res.apply_refused["applied without a write (already equal)"] = (res.apply_refused["applied without a write (already equal)"] ?? 0) + 1;
    } catch (e) {
      await c.query("ROLLBACK TO SAVEPOINT drain_one");
      if (!(e instanceof QueueDecideError)) throw e;
      if (LISTING_KINDS.has(cand.kind) && cand.company_id) listingRefused.add(cand.company_id);
      const why = `apply refused: ${e.code}`;
      res.apply_refused[why] = (res.apply_refused[why] ?? 0) + 1;
      wait(why);
    }
  }
  res.queued_after = res.still_queued;
  if (!opts.dry_run) res.complete_after = (await contactsCompleteness(c, {})).complete;
  return res;
}
