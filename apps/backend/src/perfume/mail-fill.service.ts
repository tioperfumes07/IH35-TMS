/**
 * Owner 2026-11-28 16:40 CT: "scan email for invoices, address is there … get the most data you can directly from phone contacts and
 * from emails, then from google … extract the data … correctly". The owner's own mail is read on his Mac (read-only); what was read
 * there — the seller's letterhead on its invoice PDFs, the sender's signature — arrives here as one record per company email.
 *
 * Rules (QuickBooks merges, it never overwrites):
 *  - The record's emails find the company: exactly one live company, or nothing is written (no company is ever created here).
 *  - Only blanks are filled. The address block (street, city, state, ZIP, country) is written together, and only when the company
 *    has no street address — a city from research never ends up next to another place's ZIP.
 *  - Every fill writes one history row (from → to, how, the message it came from) and one "how we know" origin row.
 */
import type pg from "pg";
import { z } from "zod";
import { logEvent } from "./leads.events.js";

const s = (n: number) => z.string().trim().min(1).max(n).nullable().optional();
export const mailFillRecordSchema = z.object({
  emails: z.array(z.string().trim().toLowerCase().max(320).regex(/^[^@\s]+@[^@\s]+$/)).min(1).max(50),
  address: s(300), city: s(120), state: s(60), zip: s(20), country: s(60), phone: s(60), website: s(300),
  how: z.enum(["Email invoice", "Email signature", "Phone contacts", "Google business search"]),
  evidence: z.string().trim().min(1).max(1000),
  occurred_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});
export const mailFillSchema = z.object({ records: z.array(mailFillRecordSchema).min(1).max(300) });
export type MailFillRecord = z.infer<typeof mailFillRecordSchema>;
export type MailFillTally = { records: number; companies_filled: number; address: number; phone: number; website: number;
  unmatched: number; ambiguous: number; nothing_new: number };

export async function fillFromMail(c: pg.PoolClient, uid: string, records: MailFillRecord[]): Promise<MailFillTally> {
  const t: MailFillTally = { records: 0, companies_filled: 0, address: 0, phone: 0, website: 0, unmatched: 0, ambiguous: 0, nothing_new: 0 };
  for (const r of records) {
    t.records += 1;
    const cos = (await c.query<{ id: string }>(
      `SELECT DISTINCT p.company_id::text AS id FROM perfume.contact_people p
         JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL
        WHERE p.email = ANY($1::text[]) AND p.archived_at IS NULL`, [r.emails])).rows;
    if (!cos.length) { t.unmatched += 1; continue; }
    if (cos.length > 1) { t.ambiguous += 1; continue; }
    const id = cos[0]!.id;
    const cur = (await c.query<{ address: string | null; city: string | null; state: string | null; zip: string | null; country: string | null; phone: string | null; website: string | null }>(
      `SELECT address, city, state, zip, country, phone, website FROM perfume.contact_companies WHERE id = $1 FOR UPDATE`, [id])).rows[0]!;
    const set: Record<string, string> = {};
    if (!cur.address && r.address) {
      set.address = r.address;
      for (const k of ["city", "state", "zip", "country"] as const) if (r[k]) set[k] = r[k]!;
    }
    if (!cur.phone && r.phone) set.phone = r.phone;
    if (!cur.website && r.website) set.website = r.website;
    const keys = Object.keys(set);
    if (!keys.length) { t.nothing_new += 1; continue; }
    await c.query(`UPDATE perfume.contact_companies SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1`,
      [id, ...keys.map((k) => set[k])]);
    const change = Object.fromEntries(keys.map((k) => [k, { from: (cur as Record<string, string | null>)[k] ?? null, to: set[k] }]));
    await logEvent(c, uid, { entity: "company", entity_id: id, company_id: id, action: "details_filled", detail: { ...change, how: r.how, evidence: r.evidence } });
    await c.query(
      `INSERT INTO perfume.contact_origins (company_id, occurred_on, how, source, detail, created_by) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, r.occurred_on ?? null, r.how, r.emails[0], `${keys.join(", ")} — ${r.evidence}`.slice(0, 2000), uid]);
    t.companies_filled += 1;
    if (set.address) t.address += 1;
    if (set.phone) t.phone += 1;
    if (set.website) t.website += 1;
  }
  return t;
}

/** Owner 16:40 CT: "as leads put only those emails without company name and I will add to profile or create vendors". A company whose
 *  name is only an email address — the owner types in a company box: an existing company takes the person (merge), or he names it. */
export async function listNoCompanyName(c: pg.PoolClient) {
  const rows = (await c.query(
    `SELECT co.id::text, co.name, co.role, co.approved_at IS NOT NULL AS approved, co.first_contact_on, co.last_email_on, co.city, co.country,
            p.name AS person, p.email, p.phones, p.found_in,
            (SELECT o.how FROM perfume.contact_origins o WHERE o.company_id = co.id ORDER BY o.created_at LIMIT 1) AS how_started
       FROM perfume.contact_companies co
       LEFT JOIN LATERAL (SELECT name, email, phones, found_in FROM perfume.contact_people x
                           WHERE x.company_id = co.id AND x.archived_at IS NULL ORDER BY x.email_count DESC NULLS LAST, x.created_at LIMIT 1) p ON true
      WHERE co.archived_at IS NULL AND co.name LIKE '%@%'
      ORDER BY co.last_email_on DESC NULLS LAST, co.name`)).rows;
  return { total: rows.length, rows };
}
