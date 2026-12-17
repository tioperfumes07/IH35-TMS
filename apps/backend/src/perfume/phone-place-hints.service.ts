/**
 * ROUND 180.3 — the geography a phone number is read with. 953 of 3,531 numbers on file are valid in BOTH the Mexican and the US plan:
 * the digits cannot decide, only the contact's own place can. resolvePhoneRegion(raw, place) (ROUND 180.1) takes what this returns.
 *
 *   company -> its own country, state, city, website.
 *   person  -> the hints of the company it is linked to; no company -> all nulls. Never from the person's name.
 * Normalised only: trimmed, spaces collapsed, a two-letter state upper-cased. No state is translated or guessed from a city.
 * READ-ONLY: one SELECT, nothing is written. It runs on the caller's connection (withCurrentUser), so the tables' policies hold.
 */
import type pg from "pg";

type Db = Pick<pg.PoolClient, "query">;
export type PlaceHints = { country: string | null; state: string | null; city: string | null; website: string | null };
export const NO_HINTS: Readonly<PlaceHints> = Object.freeze({ country: null, state: null, city: null, website: null });

const clean = (v: unknown): string | null => String(v ?? "").replace(/\s+/g, " ").trim() || null;

/** Pure: a company row -> its hints. */
export function normalisePlace(row: Partial<Record<keyof PlaceHints, unknown>> | null | undefined): PlaceHints {
  if (!row) return { ...NO_HINTS };
  const state = clean(row.state);
  return { country: clean(row.country), state: state && /^[a-z]{2}$/i.test(state) ? state.toUpperCase() : state, city: clean(row.city), website: clean(row.website) };
}

/** A person id wins over a company id: the person's own link says which company's place counts. */
export async function placeHintsFor(personId: string | null | undefined, companyId: string | null | undefined, c: Db): Promise<PlaceHints> {
  if (!personId && !companyId) return { ...NO_HINTS };
  const sql = personId
    ? `SELECT co.country, co.state, co.city, co.website FROM perfume.contact_people p
         JOIN perfume.contact_companies co ON co.id = p.company_id WHERE p.id = $1::uuid`
    : `SELECT co.country, co.state, co.city, co.website FROM perfume.contact_companies co WHERE co.id = $1::uuid`;
  return normalisePlace((await c.query<PlaceHints>(sql, [personId || companyId])).rows[0]);
}
