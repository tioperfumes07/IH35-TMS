/**
 * ROUND 162.3 — the engine asks Google for ONE business listing of one company (owner 12-14-2026 16:15 CT: "use other search
 * engines, tools, linkedin, google… find a solution"). The app's existing Places search (google-prospects.ts searchText, key
 * GOOGLE_PLACES_API_KEY on the API service) is reused as it is: no new key, no new field mask. One lookup = one Text Search
 * request of at most 5 results (Google's Text Search Enterprise SKU: phone and website are Enterprise fields).
 *
 * The listing is judged HERE by googlePlaceVerdict() (contact-match.rules.ts) and the ledger rows are written HERE with
 * source_type 'google_place' — the generic candidates route refuses that source type, so an accept can come only from the
 * rule. Accepted: score 90 (fill-blank may write it). Not accepted: score 60 (the owner's queue, listing shown). Permanently
 * closed: the rows are stored rejected and one lead event notes it; never contact data. Only fields blank on file are offered.
 * Nothing is written to a company here — fill-blank does that, blank-only, under the engine's trigger.
 */
import type pg from "pg";
import { z } from "zod";
import { googlePlaceVerdict, type PlaceCompany, type PlaceVerdict } from "./contact-match.rules.js";
import { searchText, type ProspectRow } from "./google-prospects.js";
import { insertCandidates, type CandidateInput } from "./research-ledger.service.js";
import { logEvent } from "./leads.events.js";
import { blankOnFile, ENGINE_ACTOR } from "./research-engine.service.js";

/** The round's ceiling, held by the API process per UTC day (the engine cannot read the attempts table). */
export const GOOGLE_PLACE_DAILY_CAP = 1000;
export const ACCEPT_SCORE = 90;
export const SHOW_SCORE = 60;
export const engineGooglePlaceBody = z.object({
  company_id: z.string().uuid(),
  evidence_file: z.string().trim().max(1000).regex(/^[A-Za-z0-9._/-]+$/).optional(),
}).strict();

const counter = { day: "", n: 0 };
/** Take one lookup from today's allowance; false once the cap is reached. */
export function takeLookup(now = new Date(), cap = GOOGLE_PLACE_DAILY_CAP): boolean {
  const day = now.toISOString().slice(0, 10);
  if (counter.day !== day) { counter.day = day; counter.n = 0; }
  if (counter.n >= cap) return false;
  counter.n += 1;
  return true;
}
export const lookupsToday = (): { day: string; used: number; cap: number } => ({ day: counter.day, used: counter.n, cap: GOOGLE_PLACE_DAILY_CAP });

type Co = { id: string; name: string; website: string | null; domain: string | null; phone: string | null; other_phones: string[] | null;
  address: string | null; city: string | null; state: string | null; zip: string | null; country: string | null; google_place_id: string | null;
  maps_uri: string | null };

export class GooglePlaceError extends Error {
  constructor(public readonly code: "not_found" | "not_a_business" | "cap_reached", message: string) { super(message); }
}

/** What Google is asked: "<name> <city or state or country on file>". */
export function queryOf(co: Pick<Co, "name" | "city" | "state" | "country">): string {
  const where = [co.city, co.state, co.country].find((v) => !blankOnFile(v));
  return where ? `${co.name.trim()} ${String(where).trim()}` : co.name.trim();
}
const regionOf = (country: string | null): string | undefined => {
  const k = String(country ?? "").trim().toLowerCase().replace(/\./g, "");
  return ["us", "usa", "united states"].includes(k) ? "us" : ["mx", "mexico", "méxico"].includes(k) ? "mx" : undefined;
};

/** Pick the listing: the first the rule accepts (open or closed), else Google's first, shown to the owner. */
export function pickListing(company: PlaceCompany, rows: ProspectRow[]): { row: ProspectRow; verdict: PlaceVerdict } | null {
  const judged = rows.map((row) => ({ row, verdict: googlePlaceVerdict(company, { ...row, name: row.name }) }));
  // A closed listing that matches keeps its `by`: it is this company, closed — recorded as a note.
  return judged.find((j) => j.verdict.accept || (j.verdict.closed && j.verdict.by !== null))
    ?? judged[0] ?? null;
}

/** The ledger rows of one listing: only fields blank on file. */
export function rowsOf(co: Co, row: ProspectRow, verdict: PlaceVerdict, evidenceFile: string | null): CandidateInput[] {
  const phone = row.country === "US" ? row.phone ?? row.phone_intl : row.phone_intl ?? row.phone;
  const offer: Array<[CandidateInput["kind"], string | null, unknown]> = [
    ["phone", phone, co.phone], ["address", row.address, co.address], ["city", row.city, co.city], ["state", row.state, co.state],
    ["zip", row.zip, co.zip], ["country", row.country, co.country], ["website", row.website, co.website],
    ["google_place_id", row.place_id, co.google_place_id], ["maps_uri", row.maps_uri, co.maps_uri],
  ];
  const decision = verdict.closed ? "rejected" : "queued";
  const score = verdict.accept ? ACCEPT_SCORE : SHOW_SCORE;
  const reason = verdict.closed ? `Google lists this business as permanently closed: a note, not contact data (${verdict.reason})`
    : verdict.accept ? `google_place accepted by ${verdict.by}: ${verdict.reason}` : `google_place not accepted: ${verdict.reason} — for the owner's eye`;
  return offer.filter(([, v, onFile]) => v && String(v).trim() && blankOnFile(onFile)).map(([kind, v]) => ({
    company_id: co.id, kind, value: String(v).trim(), source_type: "google_place", source_url: row.maps_uri ?? `https://www.google.com/maps/place/?q=place_id:${row.place_id}`,
    evidence_file: evidenceFile, found_by: ENGINE_ACTOR, score, decision, reason,
  } as CandidateInput));
}

export type GooglePlaceResult = { company_id: string; query: string; listings: number; verdict: PlaceVerdict | null; listing: ProspectRow | null;
  offered: number; inserted: number; lookups: ReturnType<typeof lookupsToday> };

/** One lookup. `db` runs a statement batch as the engine (withCurrentUser); `search` is searchText unless a test gives one. */
export async function engineGooglePlace(db: <T>(fn: (c: pg.PoolClient) => Promise<T>) => Promise<T>, uid: string, input: z.infer<typeof engineGooglePlaceBody>,
  deps: { search?: typeof searchText; take?: () => boolean } = {}): Promise<GooglePlaceResult> {
  const co = await db(async (c) => (await c.query<Co>(
    `SELECT id::text, name, website, domain, phone, other_phones, address, city, state, zip, country, google_place_id, maps_uri
       FROM perfume.contact_companies WHERE id = $1::uuid AND archived_at IS NULL AND merged_into_id IS NULL`, [input.company_id])).rows[0]);
  if (!co) throw new GooglePlaceError("not_found", "That company is not on file.");
  if (!co.name?.trim() || co.name.includes("@")) throw new GooglePlaceError("not_a_business", "The record has no business name to look up.");
  const people = await db(async (c) => (await c.query<{ email: string | null; phones: string[] | null }>(
    `SELECT email, phones FROM perfume.contact_people WHERE company_id = $1::uuid AND archived_at IS NULL`, [co.id])).rows);
  if (!(deps.take ?? takeLookup)()) throw new GooglePlaceError("cap_reached", `The ${GOOGLE_PLACE_DAILY_CAP} Google lookups of today are used.`);
  const query = queryOf(co);
  const page = await (deps.search ?? searchText)(query, { maxResults: 5, regionCode: regionOf(co.country) });
  const company: PlaceCompany = { name: co.name, website: co.website, domain: co.domain, emails: people.map((p) => p.email),
    phones: [co.phone, ...(co.other_phones ?? []), ...people.flatMap((p) => p.phones ?? [])], city: co.city, state: co.state, country: co.country };
  const pick = pickListing(company, page.rows);
  const base = { company_id: co.id, query, listings: page.rows.length, lookups: lookupsToday() };
  if (!pick) return { ...base, verdict: null, listing: null, offered: 0, inserted: 0 };
  const rows = rowsOf(co, pick.row, pick.verdict, input.evidence_file ?? null);
  const inserted = await db(async (c) => {
    const r = rows.length ? await insertCandidates(c, rows, ENGINE_ACTOR) : { inserted: 0 };
    if (pick.verdict.closed) {
      await logEvent(c, uid, { entity: "company", entity_id: co.id, company_id: co.id, action: "engine_google_place_closed",
        detail: { place_id: pick.row.place_id, name: pick.row.name, address: pick.row.address, maps_uri: pick.row.maps_uri, reason: pick.verdict.reason } });
    }
    return r.inserted;
  });
  return { ...base, verdict: pick.verdict, listing: pick.row, offered: rows.length, inserted };
}
