/**
 * R108.1: batch route that names unnamed contacts from (1) mail-dump from_name, (2) website schema.org people,
 * (3) "First Last <addr>" display names from mail index. No source → leaves the contact unchanged, lists it.
 */
import type { PoolClient } from "pg";
import { readWebsite } from "./contact-enrich.service.js";

const GENERIC = /^(info|sales|ventas|contact|contacto|hello|hola|office|orders|pedidos|admin|support|customerservice|service|wholesale|mayoreo)@/;
import { isFreeMail } from "./free-mail.js";
import { updatePerson } from "./company-people.service.js";

/** True when the email local-part plausibly matches a person's full name. */
export function localMatchesName(local: string, name: string): boolean {
  const l = local.toLowerCase().replace(/[^a-z]/g, "");
  if (l.length < 2) return false;
  const words = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 2) return false;
  const [first = "", ...rest] = words;
  const last = rest.at(-1) ?? "";
  if (l === first + last) return true;              // amyclegg → Amy Clegg
  if (l === first + last[0]) return true;           // amyc → Amy Clegg
  if (first[0] && l === first[0] + last) return true; // aclegg → Amy Clegg
  if (l.length >= 3 && l === first) return true;   // amy → Amy
  if (last.length >= 4 && l === last) return true; // clegg → Clegg
  if (l.length >= 4 && (first + last).startsWith(l)) return true; // amycle → Amy Clegg
  return false;
}

export interface NamedResult {
  id: string;
  email: string;
  name: string;
  title: string;
  source: "mail_dump" | "website" | "mail_display_name";
}

/**
 * Run up to `limit` nameless contacts through the 3 naming sources; write names via updatePerson.
 * Returns named rows + a list of contacts with no source found.
 */
export async function namePeople(
  c: PoolClient,
  uid: string,
  opts: { limit: number },
  fetchImpl: typeof fetch = fetch,
): Promise<{ checked: number; named: number; no_source: number; rows: NamedResult[]; without_name: Array<{ id: string; email: string }> }> {
  const rows = (
    await c.query<{ id: string; email: string; company_id: string; website: string | null }>(
      `SELECT p.id::text, p.email, p.company_id::text, co.website
         FROM perfume.contact_people p
         JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL
        WHERE p.archived_at IS NULL AND p.name IS NULL AND p.email IS NOT NULL
        ORDER BY p.last_email_on DESC NULLS LAST, p.id
        LIMIT $1`,
      [opts.limit],
    )
  ).rows;

  const named: NamedResult[] = [];
  const noSource: Array<{ id: string; email: string }> = [];

  for (const p of rows) {
    const local = p.email.split("@")[0]!;
    const domain = p.email.split("@")[1]!.toLowerCase();

    // Skip role addresses and free-mail — no personal name possible
    if (GENERIC.test(p.email) || isFreeMail(domain)) {
      noSource.push({ id: p.id, email: p.email });
      continue;
    }

    let found: { name: string; title: string; source: NamedResult["source"] } | null = null;

    // Source 2: website schema.org Person markup
    if (!found && p.website) {
      try {
        const web = await readWebsite(p.website, fetchImpl);
        const match = web.people.find((person: { name: string; title: string }) => localMatchesName(local, person.name));
        if (match) found = { name: match.name, title: match.title, source: "website" };
      } catch { /* site down */ }
    }

    // Source 3: "First Last <addr>" display names from mail-index (contact_origins detail field)
    if (!found) {
      const origin = (
        await c.query<{ detail: string | null }>(
          `SELECT o.detail FROM perfume.contact_origins o
            JOIN perfume.contact_people p2 ON p2.company_id = o.company_id AND p2.email = $1 AND p2.archived_at IS NULL
           WHERE o.how IN ('Mail signature', 'Email')
           ORDER BY o.occurred_on DESC NULLS LAST LIMIT 1`,
          [p.email],
        )
      ).rows[0];
      if (origin?.detail) {
        // Look for "First Last <email>" pattern in the detail text
        const m = origin.detail.match(/^([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\s*[<|]/);
        if (m && m[1] && localMatchesName(local, m[1])) {
          found = { name: m[1].trim(), title: "", source: "mail_display_name" };
        }
      }
    }

    if (found) {
      await updatePerson(c, uid, p.id, { name: found.name, title: found.title || undefined });
      named.push({ id: p.id, email: p.email, name: found.name, title: found.title, source: found.source });
    } else {
      noSource.push({ id: p.id, email: p.email });
    }
  }

  return { checked: rows.length, named: named.length, no_source: noSource.length, rows: named, without_name: noSource };
}
