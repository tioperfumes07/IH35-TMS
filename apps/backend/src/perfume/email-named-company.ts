/**
 * ROUND 175.2 — a company NAMED AFTER AN EMAIL takes its verified business name.
 *
 * name_is_email (name LIKE '%@%', the same test the owner's export and every research lane use) means the name column holds a
 * placeholder the import left behind ("_contabilidad.perfumeria@gmail.com"), not a trade name the owner typed. Such a company
 * whose legal name is on file — from its own site, an official registry, the owner's own mail or the owner (legal_name_source) —
 * takes that name as its trade name. A company whose name is NOT an email keeps its trade name forever (ROUND 175.1).
 *
 * The found name is always recorded first in legal_name with its source (fill-blank, 175.1); this step then copies it into name.
 * One function, called after every legal-name write (engine fill-blank, the owner's queue apply, the details editor) and by the
 * engine's sweep for legal names already on file. The database holds the same rule for the engine's login
 * (perfume.engine_company_blank_only, migration 202617890000). Guard: scripts/verify-email-named-company-may-be-renamed.mjs.
 */
import type pg from "pg";
import { LEGAL_NAME_SOURCES } from "./company-display-name.js";
import { logEvent } from "./leads.events.js";

/** The one test for "named after an email" — the SQL twin is `name LIKE '%@%'`. */
export function isEmailName(name: unknown): boolean {
  return String(name ?? "").includes("@");
}

/** May this company take `legalName` as its trade name? Only an email-named company, only a verified, non-email legal name. */
export function mayPromote(name: unknown, legalName: unknown, source: unknown): boolean {
  const to = String(legalName ?? "").trim();
  return isEmailName(name) && !!to && !isEmailName(to) && (LEGAL_NAME_SOURCES as readonly string[]).includes(String(source ?? ""));
}

export type Promotion = { promoted: boolean; from?: string; to?: string; reason: string };

/**
 * Copy the verified legal name into name when name is an email. Idempotent; never touches a company whose name is not an email.
 * `by` names who writes: the engine's login leaves its own history action (the only ones its policy lets it write).
 */
export async function promoteEmailNamedCompany(c: pg.PoolClient, uid: string, companyId: string, by: "engine" | "owner"): Promise<Promotion> {
  const co = (await c.query<{ name: string | null; legal_name: string | null; legal_name_source: string | null }>(
    `SELECT name, legal_name, legal_name_source FROM perfume.contact_companies
      WHERE id = $1::uuid AND archived_at IS NULL AND merged_into_id IS NULL FOR UPDATE`, [companyId])).rows[0];
  if (!co) return { promoted: false, reason: "the company is not live" };
  if (!isEmailName(co.name)) return { promoted: false, reason: "the trade name is the owner's; it is never renamed" };
  if (!mayPromote(co.name, co.legal_name, co.legal_name_source)) return { promoted: false, reason: "no verified business name on file yet" };
  const to = String(co.legal_name).trim();
  // The WHERE repeats the rule; for the engine's login the trigger holds it a third time.
  const res = await c.query(
    `UPDATE perfume.contact_companies SET name = legal_name, updated_at = now()
      WHERE id = $1::uuid AND archived_at IS NULL AND merged_into_id IS NULL AND name LIKE '%@%'
        AND legal_name IS NOT NULL AND btrim(legal_name) <> '' AND legal_name NOT LIKE '%@%'
        AND legal_name_source IN ('own_site', 'registry', 'mail', 'owner')`, [companyId]);
  if ((res.rowCount ?? 0) !== 1) return { promoted: false, reason: "the name is no longer an email" };
  const detail = { field: "name", from: co.name, to, legal_name_source: co.legal_name_source,
    why: "named after an email: takes its verified business name (ROUND 175.2); the email it was named after is kept here" };
  await logEvent(c, uid, { entity: "company", entity_id: companyId, company_id: companyId, action: by === "engine" ? "engine_filled_blank" : "renamed", detail });
  return { promoted: true, from: co.name ?? "", to, reason: `named after an email; now "${to}"` };
}
