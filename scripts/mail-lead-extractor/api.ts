/**
 * Thin API client for the perfume desk.
 * Writes only through the app API at ≤ 1 write/s (enforced by the caller in run.ts).
 * Never reads prod credentials — PERFUME_API_BASE + PERFUME_API_TOKEN from env.
 */

export const BASE = (process.env["PERFUME_API_BASE"] ?? "http://localhost:3001").replace(/\/$/, "");
export const TOKEN = process.env["PERFUME_API_TOKEN"] ?? "";

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status}: ${await r.text().catch(() => "")}`);
  return r.json() as Promise<T>;
}

/** POST /api/v1/perfume/contacts/fill-from-mail */
export interface FillRecord {
  emails: string[];
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip?: string | null;
  country?: string | null;
  website?: string | null;
  how: "Email invoice" | "Email signature" | "Phone contacts" | "Google business search";
  evidence: string;
  occurred_on?: string | null;
}
export function fillFromMail(records: FillRecord[]): Promise<{ records: number; companies_filled: number; unmatched: number; ambiguous: number }> {
  return req("POST", "/api/v1/perfume/contacts/fill-from-mail", { records });
}

/** PATCH /api/v1/perfume/people/:id — fill blank title on a person. */
export interface PersonPatch { title?: string | null; linkedin_url?: string | null; linkedin_title?: string | null; linkedin_location?: string | null }
export function patchPerson(id: string, patch: PersonPatch): Promise<unknown> {
  return req("PATCH", `/api/v1/perfume/people/${id}`, patch);
}

/** POST /api/v1/perfume/people/how-started — set how_started labels in bulk. */
export function setHowStarted(items: { person_id: string; how_started: "Sends list" | "Email" | "They just email" | "Leaked" }[]): Promise<unknown> {
  return req("POST", "/api/v1/perfume/people/how-started", { items });
}

/** POST /api/v1/perfume/people/linkedin — store LinkedIn data. */
export interface LinkedInItem {
  person_id: string;
  url?: string | null;
  title?: string | null;
  location?: string | null;
  company_on_linkedin?: string | null;
  matched: boolean;
}
export function setLinkedIn(items: LinkedInItem[]): Promise<unknown> {
  return req("POST", "/api/v1/perfume/people/linkedin", { items });
}

/** POST /api/v1/perfume/trade-shows — upsert a trade show. */
export interface ShowIn {
  name: string;
  starts_on?: string | null;
  ends_on?: string | null;
  city?: string | null;
  country?: string | null;
  kind?: string | null;
  notes?: string | null;
  source?: string | null;
}
export function upsertShow(show: ShowIn): Promise<{ id: string; created: boolean }> {
  return req("POST", "/api/v1/perfume/trade-shows", show);
}

/** POST /api/v1/perfume/trade-shows/:id/contacts */
export interface ShowContact {
  company_id: string;
  person_id?: string | null;
  status?: string;
  meeting_at?: string | null;
  booth?: string | null;
  note?: string | null;
}
export function addShowContact(showId: string, contact: ShowContact): Promise<unknown> {
  return req("POST", `/api/v1/perfume/trade-shows/${showId}/contacts`, contact);
}

/** GET /api/v1/perfume/companies?q=... — search companies by name or email. */
export function searchCompanies(q: string): Promise<{ companies: Array<{ id: string; name: string; email?: string | null }> }> {
  return req("GET", `/api/v1/perfume/companies?q=${encodeURIComponent(q)}&limit=5`);
}

/** GET /api/v1/perfume/people?email=... — look up a person by exact email. */
export function lookupPerson(email: string): Promise<{ people: Array<{ id: string; name: string; company_id: string; title?: string | null; how_started?: string | null }> }> {
  return req("GET", `/api/v1/perfume/people?email=${encodeURIComponent(email)}&limit=1`);
}
