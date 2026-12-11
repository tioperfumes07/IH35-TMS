/**
 * PERFUME — LinkedIn store (ROUND 103.4, CC-3 2026-12-11).
 * LEAD runs a paced LinkedIn reader on the owner's Premium account; this service stores what it finds.
 * Rules:
 * - Writes the four linkedin_* columns on contact_people.
 * - Fills person.title ONLY when blank (never overwrites a value the owner typed).
 * - A mismatch (company_on_linkedin ≠ the company this person is filed under) stores matched=false
 *   and writes no other fields — it is listed for review only.
 * - Each successful write gets one contact_origins row: how="LinkedIn".
 * - Idempotent: re-posting the same url for the same person updates checked_at and nothing else if
 *   values are unchanged.
 */
import type pg from "pg";
import { z } from "zod";

type Q = Pick<pg.PoolClient, "query">;

const url = z.string().url().max(500).nullable().optional().transform((v) => v?.trim() || null);
const text120 = z.string().trim().max(120).nullable().optional().transform((v) => v?.trim() || null);

export const linkedinItemSchema = z.object({
  person_id: z.string().uuid(),
  url: url,
  title: text120,
  location: text120,
  company_on_linkedin: z.string().trim().max(300).nullable().optional().transform((v) => v?.trim() || null),
  matched: z.boolean().default(true),
});
export const linkedinBulkSchema = z.object({
  items: z.array(linkedinItemSchema).min(1).max(500),
});
export type LinkedinItem = z.infer<typeof linkedinItemSchema>;

export interface LinkedinResult {
  written: number;
  mismatched: number;
  no_change: number;
  errors: { person_id: string; reason: string }[];
}

export async function setLinkedin(c: Q, uid: string, items: LinkedinItem[]): Promise<LinkedinResult> {
  const result: LinkedinResult = { written: 0, mismatched: 0, no_change: 0, errors: [] };

  for (const item of items) {
    const row = (await c.query<{
      id: string; company_id: string; title: string | null; name: string | null;
      company_name: string; linkedin_url: string | null; linkedin_title: string | null;
      linkedin_location: string | null;
    }>(
      `SELECT p.id::text, p.company_id::text, p.title, p.name,
              co.name AS company_name,
              p.linkedin_url, p.linkedin_title, p.linkedin_location
         FROM perfume.contact_people p
         JOIN perfume.contact_companies co ON co.id = p.company_id
        WHERE p.id = $1::uuid AND p.archived_at IS NULL`,
      [item.person_id],
    )).rows[0];

    if (!row) {
      result.errors.push({ person_id: item.person_id, reason: "not_found" });
      continue;
    }

    // Mismatch: company_on_linkedin is provided and differs from the person's company (name key)
    if (item.company_on_linkedin && !item.matched) {
      // Log the mismatch in contact_origins but do NOT update any profile fields
      await c.query(
        `INSERT INTO perfume.contact_origins
           (company_id, person_id, occurred_on, how, source, detail, created_by)
         VALUES ($1::uuid, $2::uuid, current_date, 'LinkedIn', $3, $4, $5::uuid)
         ON CONFLICT DO NOTHING`,
        [
          row.company_id, row.id,
          item.url ?? `linkedin search: ${item.company_on_linkedin}`,
          `MISMATCH — LinkedIn says "${item.company_on_linkedin}", filed under "${row.company_name}"`,
          uid,
        ],
      );
      result.mismatched += 1;
      continue;
    }

    // Check for no-change (all values identical to what is on file)
    const noChange =
      (item.url == null || item.url === row.linkedin_url) &&
      (item.title == null || item.title === row.linkedin_title) &&
      (item.location == null || item.location === row.linkedin_location);

    if (noChange && row.linkedin_url != null) {
      // Still bump checked_at
      await c.query(
        `UPDATE perfume.contact_people SET linkedin_checked_at = now() WHERE id = $1::uuid`,
        [row.id],
      );
      result.no_change += 1;
      continue;
    }

    // Fill title only when blank on the person record
    const fillTitle = !row.title && item.title ? item.title : null;

    await c.query(
      `UPDATE perfume.contact_people SET
         linkedin_url       = coalesce($2, linkedin_url),
         linkedin_title     = coalesce($3, linkedin_title),
         linkedin_location  = coalesce($4, linkedin_location),
         linkedin_checked_at = now(),
         title              = CASE WHEN title IS NULL AND $5::text IS NOT NULL THEN $5 ELSE title END,
         updated_at         = now()
       WHERE id = $1::uuid`,
      [row.id, item.url, item.title, item.location, fillTitle],
    );

    const detail = [item.title, item.company_on_linkedin, item.location].filter(Boolean).join(" · ");
    await c.query(
      `INSERT INTO perfume.contact_origins
         (company_id, person_id, occurred_on, how, source, detail, created_by)
       VALUES ($1::uuid, $2::uuid, current_date, 'LinkedIn', $3, $4, $5::uuid)`,
      [row.company_id, row.id, item.url ?? "LinkedIn", detail || null, uid],
    );

    result.written += 1;
  }

  return result;
}
