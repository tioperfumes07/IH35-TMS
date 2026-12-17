/**
 * ROUND 180.3 — the same 10 digits on file under two country codes ("+1 (xxx) xxx-xxxx" and "+52 xxx xxx xxxx"): one of them came from
 * the handset the contact was saved on. Each such number becomes ONE question in the research ledger. No profile is written here, no
 * stored number is changed or removed.
 *
 * Every live person's and company's phone list is read and grouped by the last 10 digits; a group holding two or more different country
 * codes is a finding. A number printed without a code has no code to disagree with. 521 is 52 (the old mobile form), 00 / 01 in front
 * is dialling, and what is left must be a country code of 1 to 3 digits that is not another code plus a trunk 0 ("+44 0 …" is +44).
 *
 * The country is decided by resolvePhoneRegion (ROUND 180.1) with each holder's own place. Holders whose places give two different
 * certain countries -> ambiguous, the owner picks. The question sits on one record: the one whose own list holds both forms, else one
 * whose stored code differs from the answer, else a company before a person.
 */
import type pg from "pg";
import { z } from "zod";
import { placeHintsFor, type PlaceHints } from "./phone-place-hints.service.js";
import { resolvePhoneRegion } from "./phone-region.service.js";
import { insertCandidates, type CandidateInput } from "./research-ledger.service.js";

type Db = Pick<pg.PoolClient, "query">;
export const doubleCodeBody = z.object({ dry_run: z.boolean().default(true) }).strict();

export type PhoneList = { record_type: "person" | "company"; record_id: string; name: string | null; company_id: string; company: string | null; phones: string[] };
export type Holder = Omit<PhoneList, "phones"> & { stored: string[]; codes: string[] };
export type DoubleCode = { digits: string; codes: string[]; holders: Holder[] };
type Answer = { e164: string | null; region: string | null; decision: "certain" | "ambiguous" | "malformed"; basis: string };
export type DoubleCodeRow = { record_type: "person" | "company"; record_id: string; name: string | null; company: string | null; digits: string; stored: string[];
  verdict: Answer["decision"]; basis: string; candidate_id: string | null; also_on: Array<{ record_type: string; record_id: string }> };

const digitsOf = (v: string): string => String(v ?? "").replace(/\D/g, "");
/** The country code a stored number carries: null when it has none or fewer than 10 digits, undefined when what is in front is no code. */
export function storedCode(v: string): string | null | undefined {
  const d = digitsOf(v).replace(/^0+/, "");
  if (d.length <= 10) return null;
  const code = d.slice(0, -10);
  return code === "521" ? "52" : /^[1-9]\d{0,2}$/.test(code) ? code : undefined;
}
/** "44" and "440": the second is the first with a trunk 0 left in. */
const distinctCodes = (codes: string[]): string[] => [...new Set(codes)].filter((a, _i, all) => !all.some((b) => b !== a && a === `${b}0`)).sort();

/** Pure: the phone lists -> every number held under two or more country codes, in digit order. */
export function findDoubleCodes(lists: ReadonlyArray<PhoneList>): DoubleCode[] {
  const groups = new Map<string, Holder[]>();
  for (const { phones, ...rec } of lists) {
    const mine = new Map<string, Holder>();
    for (const raw of phones) {
      const d = digitsOf(raw);
      const code = storedCode(raw);
      if (d.length < 10 || code === undefined) continue;
      const key = d.slice(-10);
      const h = mine.get(key) ?? { ...rec, stored: [], codes: [] };
      if (!h.stored.includes(raw)) h.stored.push(raw);
      if (code && !h.codes.includes(code)) h.codes.push(code);
      mine.set(key, h);
    }
    for (const [k, h] of mine) groups.set(k, [...(groups.get(k) ?? []), h]);
  }
  return [...groups].map(([digits, holders]) => ({ digits, holders, codes: distinctCodes(holders.flatMap((h) => h.codes)) }))
    .filter((g) => g.codes.length > 1).sort((a, b) => a.digits.localeCompare(b.digits));
}

/** Pure: each holder's answer -> one answer for the number. */
export function oneAnswer(answers: ReadonlyArray<Answer>): Answer {
  const certain = answers.filter((a) => a.decision === "certain");
  if (new Set(certain.map((a) => a.region)).size > 1)
    return { e164: null, region: null, decision: "ambiguous", basis: "the records holding this number are in different countries" };
  return certain[0] ?? answers[0]!;
}

const REGION_CODE: Readonly<Record<string, string>> = { MX: "52", US: "1", CA: "1" };
/** Pure: the record the question sits on. */
export function homeOf(g: DoubleCode, a: Answer): Holder {
  const right = a.region ? REGION_CODE[a.region] : undefined;
  const rank = (h: Holder): string => [distinctCodes(h.codes).length > 1 ? 0 : 1, right && h.codes.some((x) => x !== right) ? 0 : 1, h.record_type === "company" ? 0 : 1, h.record_id].join("|");
  return [...g.holders].sort((x, y) => rank(x).localeCompare(rank(y)))[0]!;
}

/** Pure: the ledger row. The value is the resolved number; with no certain answer it is the bare digits, so no country is claimed. */
export function toCandidate(g: DoubleCode, a: Answer, home: Holder, foundBy: CandidateInput["found_by"]): CandidateInput {
  const forms = [...new Set(g.holders.flatMap((h) => h.stored))].map((s) => `"${s}"`).join(" and ");
  const says = a.decision === "certain" ? `the numbering plan says ${a.region} (${a.basis})`
    : `${a.decision} (${a.basis}): the owner must pick`;
  return { company_id: home.company_id, person_id: home.record_type === "person" ? home.record_id : null, kind: "phone", value: a.e164 ?? g.digits,
    source_type: "numbering_plan", source_url: `libphonenumber:${a.region ?? "none"}:${a.basis}`, found_by: foundBy, decision: "queued",
    reason: `ROUND 180.3: the same digits are stored with two country codes, ${forms}; ${says}`.slice(0, 2000) };
}

export async function loadPhoneLists(c: Db): Promise<PhoneList[]> {
  return (await c.query<PhoneList>(
    `SELECT 'company' AS record_type, co.id::text AS record_id, co.name, co.id::text AS company_id, co.name AS company,
            array_remove(ARRAY[co.phone] || co.other_phones, NULL) AS phones
       FROM perfume.contact_companies co WHERE co.archived_at IS NULL
     UNION ALL
     SELECT 'person', p.id::text, p.name, co.id::text, co.name, p.phones
       FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL
      WHERE p.archived_at IS NULL AND cardinality(p.phones) > 0`)).rows;
}

/** dry_run (the default) writes nothing and returns the same rows with no candidate_id. A second real run stores nothing new. */
export async function queueDoubleCountryCodes(c: pg.PoolClient, uid: string, foundBy: CandidateInput["found_by"], opts: { dry_run: boolean }) {
  const rows: DoubleCodeRow[] = [];
  const cands: CandidateInput[] = [];
  for (const g of findDoubleCodes(await loadPhoneLists(c))) {
    const answers: Answer[] = [];
    for (const h of g.holders) {
      const hints: PlaceHints = await placeHintsFor(h.record_type === "person" ? h.record_id : null, h.company_id, c);
      answers.push(resolvePhoneRegion(g.digits, hints));
    }
    const a = oneAnswer(answers);
    const home = homeOf(g, a);
    cands.push(toCandidate(g, a, home, foundBy));
    rows.push({ record_type: home.record_type, record_id: home.record_id, name: home.name, company: home.company, digits: g.digits,
      stored: [...new Set(g.holders.flatMap((h) => h.stored))], verdict: a.decision, basis: a.basis, candidate_id: null,
      also_on: g.holders.filter((h) => h !== home).map((h) => ({ record_type: h.record_type, record_id: h.record_id })) });
  }
  let inserted = 0;
  if (!opts.dry_run && cands.length) {
    inserted = (await insertCandidates(c, cands, uid)).inserted;
    for (const [i, k] of cands.entries()) {
      rows[i]!.candidate_id = (await c.query<{ id: string }>(
        `SELECT id::text FROM perfume.research_candidates
          WHERE company_id = $1::uuid AND person_id IS NOT DISTINCT FROM $2::uuid AND kind = 'phone' AND value = $3 AND source_url = $4`,
        [k.company_id, k.person_id ?? null, k.value, k.source_url])).rows[0]?.id ?? null;
    }
  }
  const n = (d: Answer["decision"]): number => rows.filter((r) => r.verdict === d).length;
  return { dry_run: opts.dry_run, found: rows.length, inserted, certain: n("certain"), ambiguous: n("ambiguous"), malformed: n("malformed"), rows };
}
