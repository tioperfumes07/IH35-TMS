/**
 * ROUND 180.2 — every phone on file read through the region resolver (180.1) with its own place (180.3). The +52 / +1 on a number is the
 * default of the handset it was saved on, so the numbering plan and the contact's place say which country it is.
 *
 *   already_right     the stored text is the resolved E.164                                    -> nothing
 *   applied           certain, and every digit on file is kept: only the country code (or the spelling of the number) changes
 *                                                                                              -> ledger row + profile, existing writers
 *   queued_review     certain, but applying it would lose something on file (an extension, a label, a dialling prefix, a second stored
 *                     form of the same number)                                                 -> ledger row, the owner decides
 *   queued_ambiguous  valid in more than one plan, no place on the record decides              -> ledger row
 *   queued_malformed  valid in no plan                                                         -> ledger row
 *
 * dry_run (the default) sends SELECTs only. A profile changes only in the same savepoint as its NEW ledger row: a fact the ledger already
 * holds is never written again, so a number the owner corrected by hand is not fought over by a second run. Nothing is deleted.
 */
import type pg from "pg";
import { parsePhoneNumberFromString } from "libphonenumber-js/core";
import metadata from "libphonenumber-js/max/metadata";
import { z } from "zod";
import { updateCompanyDetails } from "./company-details.service.js";
import { updatePerson } from "./company-people.service.js";
import { storedCode, type PhoneList } from "./double-country-code.service.js";
import { NOT_A_SOURCE_HOWS } from "./how-started.js";
import { SOURCE_OF } from "./leaked-emails.service.js";
import { placeHintsFor, type PlaceHints } from "./phone-place-hints.service.js";
import { resolvePhoneRegion, type PhoneVerdict } from "./phone-e164.js";
import { BULK_MAX, insertCandidates, type CandidateInput } from "./research-ledger.service.js";

/** full: every row instead of 20 examples (the owner's workbook). */
export const phoneSweepBody = z.object({ dry_run: z.boolean().default(true), full: z.boolean().default(false) }).strict();
export const phoneSweepQuery = z.object({ full: z.enum(["1", "true", "0", "false"]).optional() }).transform((q) => ({ full: q.full === "1" || q.full === "true" }));

export const REASON_AMBIGUOUS = "valid in both plans; no geography on the record";
export const REASON_MALFORMED = "valid in no plan";
export type SweepAction = "already_right" | "applied" | "queued_review" | "queued_ambiguous" | "queued_malformed";
/** What an applied row changes: one country code for another, a code where there was none, or only how the same number is written. */
export type SweepChange = "country_code_changed" | "country_code_added" | "format_only";
/** A record and where its numbers came from: the company's source_kind for a company, the person's sources for a person. */
export type SweepRecord = PhoneList & { contact_code: number | null; sources: string[] };
export type SweepRow = Pick<SweepRecord, "record_type" | "record_id" | "name" | "company_id" | "company" | "contact_code"> & { source: string;
  stored: string; e164: string | null; region: string | null; basis: string; action: SweepAction; change: SweepChange | null; reason: string };

const HOME_CODE: Readonly<Record<string, string>> = { MX: "52", US: "1", CA: "1" };
const digitsOf = (v: string): string => v.replace(/\D/g, "").replace(/^00/, "");

/** Pure: how the resolved number differs from the stored text, or null when a digit or a word on file would be lost. */
export function changeOf(stored: string, v: PhoneVerdict): SweepChange | null {
  if (!v.e164 || /\p{L}/u.test(stored)) return null;
  const have = digitsOf(stored), want = v.e164.slice(1);
  if (have === want) return "format_only";
  const code = HOME_CODE[v.region ?? ""];
  if (!code) return null;
  const nsn = want.slice(code.length);
  if (have === nsn) return "country_code_added";
  return have === `1${nsn}` || have === `52${nsn}` ? "country_code_changed" : null;
}

/**
 * ROUND 180.2 (lead 12-17 22:4x UTC): the +1 plan is more than the US and Canada. A number the resolver calls Mexican may be valid in a +1
 * territory it does not test (345 Cayman, 721 Sint Maarten, 787 Puerto Rico ...). Its country per libphonenumber, else null. Never applied.
 */
export function otherNanpCountry(v: PhoneVerdict): string | null {
  if (v.region !== "MX" || !v.e164) return null;
  const n = parsePhoneNumberFromString(`+1${v.e164.slice(-10)}`, metadata);
  return n?.isValid() && n.country && n.country !== "US" && n.country !== "CA" ? n.country : null;
}

/** Pure: one record's numbers -> one row each. */
export function judgePhones(rec: SweepRecord, place: PlaceHints): SweepRow[] {
  const { phones, sources, ...rest } = rec;
  const who = { ...rest, source: sourceOf(sources) };
  const verdicts = phones.map((p) => resolvePhoneRegion(p, place));
  return phones.map((stored, i) => {
    const v = verdicts[i]!;
    const row = { ...who, stored, e164: v.e164, region: v.region, basis: v.basis, change: null };
    if (v.decision === "ambiguous") return { ...row, action: "queued_ambiguous", reason: REASON_AMBIGUOUS };
    if (v.decision === "malformed" || !v.e164) return { ...row, action: "queued_malformed", reason: REASON_MALFORMED };
    if (stored === v.e164) return { ...row, action: "already_right", reason: "" };
    const nanp = otherNanpCountry(v);
    if (nanp) return { ...row, action: "queued_review", reason: `also a valid +1 number in ${nanp}, a +1 territory the resolver does not test; the owner decides` };
    if (verdicts.some((o, j) => j !== i && o.e164 === v.e164))
      return { ...row, action: "queued_review", reason: "the same number is stored twice on this record; the owner picks the one to keep" };
    const change = changeOf(stored, v);
    if (!change) return { ...row, action: "queued_review", reason: "digits or words on file are not part of the number; writing it would lose them" };
    return { ...row, action: "applied", change, reason: v.basis };
  });
}

/** Pure: the ledger row. With no certain answer the value is the number as stored, so no country is claimed. */
export function toLedger(r: SweepRow): CandidateInput {
  return { company_id: r.company_id, person_id: r.record_type === "person" ? r.record_id : null, kind: "phone", value: r.e164 ?? r.stored,
    source_type: "numbering_plan", source_url: `libphonenumber:${r.region ?? "none"}:${r.basis}`, found_by: "engine",
    decision: r.action === "applied" ? "applied" : "queued", reason: `ROUND 180.2: on file "${r.stored}"; ${r.reason}`.slice(0, 2000) };
}

type Tally = Record<string, number>;
const bump = (t: Tally, k: string): void => { t[k] = (t[k] ?? 0) + 1; };

/** Pure: the counts. applied is the sum of the three changes; scanned is the sum of the five actions. */
export function summarise(rows: ReadonlyArray<SweepRow>) {
  const n = (a: SweepAction): number => rows.filter((r) => r.action === a).length;
  const c = (k: SweepChange): number => rows.filter((r) => r.change === k).length;
  const by_region = { MX: 0, US: 0, CA: 0, OTHER: 0 };
  const by_basis: Tally = {}, stored_prefix = { "+52": 0, "+1": 0, none: 0, other: 0 };
  for (const r of rows) {
    if (r.e164) by_region[r.region === "MX" || r.region === "US" || r.region === "CA" ? r.region : "OTHER"]++;
    bump(by_basis, r.basis.replace(/^(.*? plans); (country|state|website) .*$/, "$1; $2"));
    const code = storedCode(r.stored);
    stored_prefix[code === "52" ? "+52" : code === "1" ? "+1" : code === null && !r.stored.trim().startsWith("+") ? "none" : "other"]++;
  }
  const order: ReadonlyArray<SweepChange | null> = ["country_code_changed", "country_code_added", "format_only", null];
  const examples = rows.filter((r) => r.action !== "already_right").sort((a, b) => order.indexOf(a.change) - order.indexOf(b.change)).slice(0, 20);
  // scanned counts every number on every record; distinct_numbers counts each string of digits once, wherever it is stored.
  return { scanned: rows.length, distinct_numbers: new Set(rows.map((r) => digitsOf(r.stored))).size, already_right: n("already_right"), applied: n("applied"), queued_ambiguous: n("queued_ambiguous"),
    queued_malformed: n("queued_malformed"), queued_review: n("queued_review"), by_region,
    changed_cc_only: c("country_code_changed") + c("country_code_added"),
    applied_by_change: { country_code_changed: c("country_code_changed"), country_code_added: c("country_code_added"), format_only: c("format_only") },
    stored_prefix, by_basis, examples };
}

/**
 * Where a number came from, in the owner's words: his cel phone contacts, the Master Database import, research; any other origin keeps the
 * contacts view's own label (Leaked, TIO email, Excel, LinkedIn). An enrichment step is not an origin. None -> "unknown", never a guess.
 */
const labelSql = (o: string) => `CASE WHEN coalesce(${o}.how, '') IN (${NOT_A_SOURCE_HOWS.map((h) => `'${h}'`).join(", ")}) THEN NULL
       WHEN ${o}.source_kind = 'Phone contact' THEN 'cel phone contacts'
       WHEN ${o}.source_kind = 'Email & phone (Master Database)' THEN 'Master Database import'
       ELSE ${SOURCE_OF.replace(/\bo\./g, `${o}.`)} END`;
export function sourceOf(sources: ReadonlyArray<string | null>): string {
  const s = [...new Set(sources.filter((x): x is string => !!x && !!x.trim()).map((x) => (x === "Research" ? "research" : x)))].sort();
  return s.length ? s.join("; ") : "unknown";
}

/** Every live company's and person's phones, with the company's contact code and where the record came from. */
export async function loadSweepRecords(c: Pick<pg.PoolClient, "query">): Promise<SweepRecord[]> {
  return (await c.query<SweepRecord>(
    `SELECT 'company' AS record_type, co.id::text AS record_id, co.name, co.id::text AS company_id, co.name AS company, co.contact_code,
            array_remove(ARRAY[co.phone] || co.other_phones, NULL) AS phones,
            array_remove(ARRAY[(SELECT ${labelSql("k")} FROM (SELECT co.source_kind, NULL::text AS how) k)], NULL) AS sources
       FROM perfume.contact_companies co WHERE co.archived_at IS NULL
     UNION ALL
     SELECT 'person', p.id::text, p.name, co.id::text, co.name, co.contact_code, p.phones,
            coalesce((SELECT array_agg(DISTINCT x.s) FROM (SELECT ${labelSql("o")} AS s FROM perfume.contact_origins o
                       WHERE o.company_id = co.id AND (o.person_id IS NULL OR o.person_id = p.id)) x WHERE x.s IS NOT NULL), '{}')
       FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL
      WHERE p.archived_at IS NULL AND cardinality(p.phones) > 0`)).rows;
}

/** One record's applied rows: ledger first, then the profile through its own editor. Any refusal leaves the record as it was. */
async function applyRecord(c: pg.PoolClient, uid: string, rows: SweepRow[]): Promise<boolean> {
  const { record_type, record_id } = rows[0]!;
  await c.query("SAVEPOINT phone_sweep_one");
  try {
    const cur = (await c.query<{ phone: string | null; list: string[] | null }>(record_type === "person"
      ? `SELECT NULL AS phone, phones AS list FROM perfume.contact_people WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE`
      : `SELECT phone, other_phones AS list FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL FOR UPDATE`, [record_id])).rows[0];
    const to = new Map(rows.map((r) => [r.stored, r.e164!]));
    const list = cur?.list ?? [];
    const onFile = new Set([...list, ...(cur?.phone ? [cur.phone] : [])]);
    if (!cur || rows.some((r) => !onFile.has(r.stored))) throw new Error("changed since it was read");
    const { inserted } = await insertCandidates(c, rows.map(toLedger), uid);
    if (inserted !== rows.length) throw new Error("already in the ledger");
    const next = list.map((p) => to.get(p) ?? p);
    if (record_type === "person") await updatePerson(c, uid, record_id, { phones: next });
    else await updateCompanyDetails(c, uid, record_id, { ...(cur.phone && to.has(cur.phone) ? { phone: to.get(cur.phone)! } : {}),
      ...(list.some((p) => to.has(p)) ? { other_phones: next } : {}) } as Parameters<typeof updateCompanyDetails>[3]);
    await c.query("RELEASE SAVEPOINT phone_sweep_one");
    return true;
  } catch {
    await c.query("ROLLBACK TO SAVEPOINT phone_sweep_one");
    return false;
  }
}

/** One row of the owner's workbook. */
export const fullRow = (r: SweepRow) => ({ record_type: r.record_type, record_id: r.record_id, contact_code: r.contact_code, company: r.company,
  person: r.record_type === "person" ? r.name : null, stored: r.stored, e164: r.e164, region: r.region, basis: r.basis, change: r.change,
  action: r.action, reason: r.reason, source: r.source });

/** A live run stops taking new records after this long and says how many are left; running it again carries on from there. */
const LIVE_BUDGET_MS = 60_000;

export async function sweepPhoneRegions(c: pg.PoolClient, uid: string, opts: z.infer<typeof phoneSweepBody>) {
  const places = new Map<string, PlaceHints>();
  const records: SweepRow[][] = [];
  for (const rec of await loadSweepRecords(c)) {
    if (!rec.phones.some((p) => p.trim())) continue;
    // A person's place IS the place of the company it is linked to, so one read per company answers for all its people.
    let place = places.get(rec.company_id);
    if (!place) places.set(rec.company_id, place = await placeHintsFor(null, rec.company_id, c));
    records.push(judgePhones({ ...rec, phones: rec.phones.filter((p) => p.trim()) }, place));
  }
  const all = records.flat();
  const sum = summarise(all);
  // full: every row, one per number on a record, in place of the 20 examples (about 1.5 MB for the whole book).
  const out = { dry_run: opts.dry_run, ...sum, ...(opts.full ? { examples: undefined, rows: all.map(fullRow) } : {}) };
  if (opts.dry_run) return { ...out, written: null };

  const until = Date.now() + LIVE_BUDGET_MS;
  const written = { ledger_queued: 0, phones_applied: 0, records_refused: 0, records_left: 0 };
  const queued = records.flat().filter((r) => r.action.startsWith("queued_")).map(toLedger);
  for (let i = 0; i < queued.length; i += BULK_MAX) written.ledger_queued += (await insertCandidates(c, queued.slice(i, i + BULK_MAX), uid)).inserted;
  for (const rows of records.map((r) => r.filter((x) => x.action === "applied")).filter((r) => r.length)) {
    if (Date.now() > until) written.records_left++;
    else if (await applyRecord(c, uid, rows)) written.phones_applied += rows.length;
    else written.records_refused++;
  }
  return { ...out, written };
}
