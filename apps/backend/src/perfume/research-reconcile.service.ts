/**
 * Contact Match Engine — the ledger follows the profile (ROUND 148.1).
 *
 * Owner question behind it: after a found value is written on a profile by hand, its "queued" research candidate stayed
 * in "Needs your eye" and the owner was asked a question that was already answered (measured 12-14: 16 Texas registry
 * people written from the Owner tab, all 16 still queued).
 *
 * These functions run INSIDE the transaction of the write itself — the details PATCH, add person, edit person, company
 * merge, company delete — so the profile and the ledger change together or not at all.
 *
 *   reconcileCompanyOnWrite  a queued candidate whose value now equals what is on the profile -> applied
 *                            "written on the profile <date>". Company field: sameFieldValue() of the one rules module
 *                            (a phone also against other_phones). person_name: a person on the company with the same
 *                            name key. person_title ("Name — Title"): that person with that title.
 *   rejectCandidatesOfGone   a merged or deleted company's queued candidates -> rejected, with the reason.
 *   reopenCandidatesOfBack   a restored company's candidates rejected that way -> queued again.
 *
 * APPEND-ONLY: only decision, reason, decided_at, decided_by are ever set (tools/guards/research-ledger-append-only.mjs
 * and the table's trigger). No value, source or row is changed or removed, and no profile field is written here.
 */
import type pg from "pg";
import { nameKey, sameAsOnFile, sameFieldValue } from "./contact-match.rules.js";

type Db = Pick<pg.PoolClient, "query">;
type Kind = Parameters<typeof sameFieldValue>[0];

/** The company columns a candidate kind is compared with. */
const FIELD_COLUMN = { phone: "phone", address: "address", city: "city", state: "state", zip: "zip", country: "country", website: "website",
  facebook: "facebook", instagram: "instagram", linkedin: "linkedin", company_name: "name" } as const;
export const GONE_ARCHIVED = "company archived";
export const goneMerged = (into: string): string => `company merged into ${into}`;

const today = (): string => new Date().toISOString().slice(0, 10);
const blank = (v: unknown): boolean => v == null || String(v).trim() === "" || String(v).trim().toLowerCase() === "not verified";
const sameText = (a: unknown, b: unknown): boolean => sameFieldValue("company_name", a, b);

export type QueuedRow = { id: string; kind: string; value: string; source_type?: string | null };
export type OnProfile = { fields: Record<string, unknown>; other_phones: string[]; people: Array<{ name: string | null; title: string | null }> };

/** "Name — Title" as the ledger stores a person's title. */
export function splitTitle(value: string): { name: string; title: string } {
  const cut = value.indexOf(" — ");
  return cut < 0 ? { name: value.trim(), title: "" } : { name: value.slice(0, cut).trim(), title: value.slice(cut + 3).trim() };
}

/** Is this queued value on the profile now? Pure: the one decision of this file, no database. */
export function isWritten(row: QueuedRow, on: OnProfile): boolean {
  // ROUND 180.3: which country code is right for a number ALREADY on file. It always equals a stored form; it is a question all the same.
  if (row.source_type === "numbering_plan") return false;
  if (row.kind in FIELD_COLUMN) {
    const column = FIELD_COLUMN[row.kind as keyof typeof FIELD_COLUMN];
    // ROUND 175.1: a found company name is on the profile when it is the trade name OR the legal name.
    const values = [on.fields[column], ...(row.kind === "phone" ? on.other_phones : []), ...(row.kind === "company_name" ? [on.fields.legal_name] : [])]
      .filter((v) => !blank(v));
    return sameAsOnFile(row.kind as Kind, row.value, values);
  }
  if (row.kind !== "person_name" && row.kind !== "person_title") return false;
  const { name, title } = row.kind === "person_title" ? splitTitle(row.value) : { name: row.value.trim(), title: "" };
  const key = nameKey(name);
  if (!key) return false;
  return on.people.some((p) => nameKey(p.name) === key && (row.kind === "person_name" || (title !== "" && sameText(p.title, title))));
}

/**
 * After a write on one company: mark its queued candidates that the profile now holds. One SELECT when the company has no
 * queued candidate; nothing else is read or written then.
 */
/** ROUND 167.1: what is on the profile of each company, for isWritten(). Archived companies are left out. */
export async function loadOnProfiles(c: Db, companyIds: ReadonlyArray<string>): Promise<Map<string, OnProfile & { name: string | null }>> {
  const ids = [...new Set(companyIds)];
  const out = new Map<string, OnProfile & { name: string | null }>();
  if (!ids.length) return out;
  const cos = (await c.query<Record<string, unknown> & { id: string }>(
    `SELECT id::text, name, phone, other_phones, address, city, state, zip, country, website, facebook, instagram, linkedin, legal_name
       FROM perfume.contact_companies WHERE id = ANY($1::uuid[]) AND archived_at IS NULL`, [ids])).rows;
  const people = (await c.query<{ company_id: string; name: string | null; title: string | null }>(
    `SELECT company_id::text, name, title FROM perfume.contact_people WHERE company_id = ANY($1::uuid[]) AND archived_at IS NULL`, [ids])).rows;
  for (const co of cos) out.set(co.id, { name: (co.name as string | null) ?? null, fields: co, other_phones: Array.isArray(co.other_phones) ? (co.other_phones as string[]) : [], people: [] });
  for (const p of people) out.get(p.company_id)?.people.push({ name: p.name, title: p.title });
  return out;
}

export async function reconcileCompanyOnWrite(c: Db, uid: string, companyId: string): Promise<{ applied: number }> {
  const queued = (await c.query<QueuedRow>(
    `SELECT id::text, kind, value, source_type FROM perfume.research_candidates WHERE company_id = $1::uuid AND decision = 'queued' ORDER BY id FOR UPDATE`, [companyId])).rows;
  if (!queued.length) return { applied: 0 };
  const co = (await c.query<Record<string, unknown>>(
    `SELECT name, phone, other_phones, address, city, state, country, website, facebook, instagram, linkedin
       FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL`, [companyId])).rows[0];
  if (!co) return { applied: 0 };
  const people = (await c.query<{ name: string | null; title: string | null }>(
    `SELECT name, title FROM perfume.contact_people WHERE company_id = $1::uuid AND archived_at IS NULL`, [companyId])).rows;
  const on: OnProfile = { fields: co, other_phones: Array.isArray(co.other_phones) ? (co.other_phones as string[]) : [], people };
  const ids = queued.filter((r) => isWritten(r, on)).map((r) => r.id);
  if (!ids.length) return { applied: 0 };
  const res = await c.query(
    `UPDATE perfume.research_candidates SET decision = 'applied', reason = $2, decided_at = now(), decided_by = $3 WHERE id = ANY($1::uuid[]) AND decision = 'queued'`,
    [ids, `written on the profile ${today()}`, uid]);
  return { applied: res.rowCount ?? 0 };
}

/** A merged or deleted company is asked nothing more: its queued candidates are rejected with the reason (rows kept). */
export async function rejectCandidatesOfGone(c: Db, uid: string, companyIds: string[], reason: string): Promise<{ rejected: number }> {
  if (!companyIds.length) return { rejected: 0 };
  const res = await c.query(
    `UPDATE perfume.research_candidates SET decision = 'rejected', reason = $2, decided_at = now(), decided_by = $3 WHERE company_id = ANY($1::uuid[]) AND decision = 'queued'`,
    [companyIds, reason, uid]);
  return { rejected: res.rowCount ?? 0 };
}

/** A company put back gets its questions back: only the candidates this file rejected when it went. */
export async function reopenCandidatesOfBack(c: Db, uid: string, companyIds: string[]): Promise<{ reopened: number }> {
  if (!companyIds.length) return { reopened: 0 };
  const res = await c.query(
    `UPDATE perfume.research_candidates SET decision = 'queued', reason = $4, decided_at = now(), decided_by = $2
      WHERE company_id = ANY($1::uuid[]) AND decision = 'rejected' AND (reason = $3 OR reason LIKE 'company merged into %')`,
    [companyIds, uid, GONE_ARCHIVED, "found, not yet written: company restored"]);
  return { reopened: res.rowCount ?? 0 };
}
