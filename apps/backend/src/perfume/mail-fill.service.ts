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
import { howStartedSql, personHowStartedSql } from "./how-started.js";
import type pg from "pg";
import { z } from "zod";
import { logEvent } from "./leads.events.js";
import { FREE_MAIL_LIST } from "./free-mail.js";
import { loadOurIdentity, ourOwnRefusal } from "./our-identity.service.js";

const s = (n: number) => z.string().trim().min(1).max(n).nullable().optional();
export const mailFillRecordSchema = z.object({
  emails: z.array(z.string().trim().toLowerCase().max(320).regex(/^[^@\s]+@[^@\s]+$/)).min(1).max(50),
  address: s(300), city: s(120), state: s(60), zip: s(20), country: s(60), phone: s(60), website: s(300),
  how: z.enum(["Email invoice", "Email signature", "Phone contacts", "Google business search"]),
  evidence: z.string().trim().min(1).max(1000),
  occurred_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
}).superRefine((r, ctx) => {
  // ROUND 178.4: a value is written only with its source quoted — the evidence must print every value being written.
  for (const k of MAIL_FILL_FIELDS) {
    const v = r[k];
    if (v && !evidenceQuotes(r.evidence, v)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [k], message: `the evidence does not quote the ${k} being written` });
  }
});
export const MAIL_FILL_FIELDS = ["address", "city", "state", "zip", "country", "phone", "website"] as const;
/** Does the quoted evidence print this value (case aside)? The same test the extractor applies before it sends a record. */
export const evidenceQuotes = (evidence: string, value: string): boolean => !!value.trim() && evidence.toLowerCase().includes(value.trim().toLowerCase());
export const mailFillSchema = z.object({ records: z.array(mailFillRecordSchema).min(1).max(300) });
export type MailFillRecord = z.infer<typeof mailFillRecordSchema>;
export type MailFillTally = { records: number; companies_filled: number; address: number; phone: number; website: number;
  unmatched: number; ambiguous: number; nothing_new: number;
  /** ROUND 180.3c: phones / websites that are ours (our own signature or letterhead read in the thread), never written. */
  ours: number };

export async function fillFromMail(c: pg.PoolClient, uid: string, records: MailFillRecord[]): Promise<MailFillTally> {
  const t: MailFillTally = { records: 0, companies_filled: 0, address: 0, phone: 0, website: 0, unmatched: 0, ambiguous: 0, nothing_new: 0, ours: 0 };
  const ours = await loadOurIdentity(c);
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
    // ROUND 180.3c: our own line / domain read in the thread is ours, never the counterparty's.
    const oursPhone = !!r.phone && !!ourOwnRefusal("phone", r.phone, ours), oursSite = !!r.website && !!ourOwnRefusal("website", r.website, ours);
    t.ours += (oursPhone ? 1 : 0) + (oursSite ? 1 : 0);
    if (!cur.phone && r.phone && !oursPhone) set.phone = r.phone;
    if (!cur.website && r.website && !oursSite) set.website = r.website;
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
 *  name is only an email address — the owner types in a company box: an existing company takes the person (merge), or he names it.
 *  Owner 2026-11-29 16:13 CT: "the emails without a company name, i decide which company name to give it, if they are peoples names i
 *  confirm or create, do not assign automatically, recommend, but not assigned automatically". So the list also holds the companies an
 *  import named after a mail provider ("Bellsouth" held 4 unrelated businesses, "Verizon", "Yahoo", "Gmail" …) — one row PER PERSON there,
 *  because each person goes to their own company — and every row carries a RECOMMENDED company on file (closest name to the person or the
 *  e-mail's name part). The recommendation is only shown / pre-filled; nothing moves until the owner presses Add or Create. */
const NO_NAME_BASE = `
     SELECT co.id::text AS id, co.name, co.role, co.approved_at IS NOT NULL AS approved, co.first_contact_on, co.last_email_on, co.city, co.country,
            p.id::text AS person_id, p.name AS person, p.email, p.phones, p.found_in, false AS shared_provider,
            ${howStartedSql()} AS how_started
       FROM perfume.contact_companies co
       LEFT JOIN LATERAL (SELECT id, name, email, phones, found_in FROM perfume.contact_people x
                           WHERE x.company_id = co.id AND x.archived_at IS NULL ORDER BY x.email_count DESC NULLS LAST, x.created_at LIMIT 1) p ON true
      WHERE co.archived_at IS NULL AND co.name LIKE '%@%'
     UNION ALL
     SELECT co.id::text, co.name, co.role, co.approved_at IS NOT NULL, co.first_contact_on, co.last_email_on, co.city, co.country,
            p.id::text, p.name, p.email, p.phones, p.found_in, true,
            coalesce(CASE WHEN p.how_started IN ('Sends list', 'Email', 'They just email', 'Leaked') THEN ${personHowStartedSql("p", "co")} END, ${howStartedSql()})
       FROM perfume.contact_companies co JOIN perfume.contact_people p ON p.company_id = co.id AND p.archived_at IS NULL
      WHERE co.archived_at IS NULL AND co.name NOT LIKE '%@%' AND lower(regexp_replace(co.name, '[^A-Za-z]', '', 'g')) = ANY ($1::text[])
        -- only when the name IS the provider of this person's own address ("Bellsouth" ↔ @bellsouth.net) — a real "Orange" stays.
        AND lower(regexp_replace(co.name, '[^A-Za-z]', '', 'g')) = split_part(split_part(lower(coalesce(p.email, '')), '@', 2), '.', 1)`;
const noNameProviders = () => [...new Set(FREE_MAIL_LIST.map((d) => d.split(".")[0]!).filter((r) => r.length >= 3))];

export type NoNameRec = { id: string; person_id: string | null; rec_company_id: string | null; rec_company: string | null; rec_score: number | null };

/** Owner 2026-11-30 09:49 CT ("it took about a minute, i need speed"): the list and its recommendations are two reads. The list (which
 *  emails are still pending) is cheap and reloads after every Add; the recommended company per email (a trigram look-up over every
 *  company — ~8 s, RLS keeps it off the index) loads once on its own and is not recomputed when one email is placed. */
export async function listNoCompanyNameRecommendations(c: pg.PoolClient): Promise<{ rows: NoNameRec[] }> {
  // Owner 2026-11-30 10:24 CT ("continue do not pause") — the per-email `%` look-up ran ~11 s: under RLS the non-leakproof `%` cannot use
  // the trigram index, so every pending email scanned every company. The same pg_trgm similarity is computed set-wise instead: each key's
  // and each company's distinct trigrams (show_trgm) are joined on plain text equality, and similarity = shared / (a + b - shared) — exactly
  // pg_trgm's formula, in float4 like similarity(). Prod 2026-11-30: 88 of 88 identical picks, score difference 0, 10.7 s → 1.9 s.
  // The ~513,000 key × company trigram matches are sorted and grouped in memory: at the default work_mem the sort spilled ~21 MB to
  // disk (prod 2026-11-30: 918 ms → 626 ms for the whole transaction at 48 MB, same 88 rows). Transaction-local: it ends at COMMIT.
  await c.query(`SET LOCAL work_mem = '48MB'`);
  const rows = (await c.query<NoNameRec>(
    `WITH base AS (${NO_NAME_BASE}),
     keys AS (SELECT DISTINCT b.id, b.person_id, k.key FROM base b CROSS JOIN LATERAL (VALUES (lower(coalesce(b.person, ''))),
                (lower(regexp_replace(split_part(coalesce(b.email, ''), '@', 1), '[^A-Za-z]+', ' ', 'g')))) k(key)),
     -- 2026-11-30 17:20 CT (L.72.2, 2,672 → 609 ms on prod, 88 = 88 picks, same md5): the 651,754 key × company trigram matches were
     -- grouped on wide text keys (ids, the key, the company name) and spilled ~100 MB to disk. Each key and each company now carries a
     -- small integer, grouping is on those two integers, names are joined back only for the matches that pass. Pairs that cannot reach
     -- 0.5 are dropped first: shared ≤ min(a, b) and shared / (a + b − shared) ≥ 0.5 ⇔ 3·shared ≥ a + b, so max(a, b) ≤ 2·min(a, b).
     kd AS (SELECT k.id, k.person_id, k.key, row_number() OVER () AS ki FROM keys k),
     kt AS (SELECT kd.ki, t, count(*) OVER (PARTITION BY kd.ki) AS nk FROM kd, unnest(show_trgm(kd.key)) t),
     key_trgm_set AS MATERIALIZED (SELECT array_agg(DISTINCT t) AS arr FROM kt),
     cc_candidates AS MATERIALIZED (
       SELECT cc.id, cc.name, cc.name_key, row_number() OVER () AS ci FROM perfume.contact_companies cc, key_trgm_set
       WHERE cc.archived_at IS NULL AND cc.name NOT LIKE '%@%'
         AND lower(regexp_replace(cc.name, '[^A-Za-z]', '', 'g')) <> ALL ($1::text[])
         -- a one-word generic name ("Perfumes", "Parfum", "Dutyfree") matches every perfume mailbox: never recommended.
         AND cc.name_key !~ '^(perfumes?|parfums?|perfumeria|perfumerie|fragrances?|cosmetics?|beauty|dutyfree|trading|wholesale|store|shop)$'
         AND show_trgm(cc.name_key) && key_trgm_set.arr),
     ct AS (SELECT cand.ci, t, count(*) OVER (PARTITION BY cand.ci) AS nc FROM cc_candidates cand, unnest(show_trgm(cand.name_key)) t),
     -- 2026-12-01 01:50 UTC, prod 731 → 478 ms, same 88 rows (md5 a67e97780bacc635cd21c088633b891f): the candidate's id + name are read
     -- by position from one array (ci is row_number 1..n) instead of a join the planner ran as a 1,058,444-comparison nested loop; the
     -- pair key is one bigint (ki · 10⁶ + ci) so 512,958 trigram matches hash-group instead of a 40 MB sort; the 3s ≥ nk + nc test
     -- (= similarity ≥ 0.5) drops non-matches before the join. ci < 10⁶: the candidates are a subset of contact_companies (5,310 rows).
     ca AS MATERIALIZED (SELECT array_agg(id ORDER BY ci) AS ids, array_agg(name ORDER BY ci) AS names FROM cc_candidates),
     g AS MATERIALIZED (SELECT kt.ki::bigint * 1000000 + ct.ci AS k, count(*) AS s, max(kt.nk) AS nk, max(ct.nc) AS nc
             FROM kt JOIN ct ON ct.t = kt.t AND ct.nc <= 2 * kt.nk AND kt.nk <= 2 * ct.nc GROUP BY 1 HAVING 3 * count(*) >= max(kt.nk) + max(ct.nc)),
     m AS (SELECT kd.id, kd.person_id, ca.ids[(g.k % 1000000)::int] AS cid, ca.names[(g.k % 1000000)::int] AS name, (g.s::float4 / (g.nk + g.nc - g.s)::float4) AS sim
             FROM g JOIN kd ON kd.ki = g.k / 1000000, ca
            WHERE ca.ids[(g.k % 1000000)::int]::text <> kd.id)
     SELECT DISTINCT ON (id, person_id) id, person_id, cid::text AS rec_company_id, name AS rec_company, sim::float8 AS rec_score
       FROM m WHERE sim >= 0.5 ORDER BY id, person_id, sim DESC, name`, [noNameProviders()])).rows;
  return { rows };
}

export async function listNoCompanyName(c: pg.PoolClient, opts: { recs?: boolean } = {}) {
  const rows = (await c.query(
    `WITH base AS (${NO_NAME_BASE})
     SELECT b.*, NULL::text AS rec_company_id, NULL::text AS rec_company, NULL::float8 AS rec_score, count(*) OVER () AS total_count
       FROM base b ORDER BY b.last_email_on DESC NULLS LAST, b.name, b.email`, [noNameProviders()])).rows;
  const out = rows.map(({ total_count: _t, ...r }) => r as Record<string, unknown> & { id: string; person_id: string | null });
  if (opts.recs !== false) {
    // Default (exports, tests, older callers): the same rows with their recommendation filled in.
    const recs = new Map((await listNoCompanyNameRecommendations(c)).rows.map((r) => [`${r.id}|${r.person_id ?? ""}`, r]));
    for (const r of out) {
      const x = recs.get(`${r.id}|${r.person_id ?? ""}`);
      if (x) Object.assign(r, { rec_company_id: x.rec_company_id, rec_company: x.rec_company, rec_score: x.rec_score });
    }
  }
  return { total: Number(rows[0]?.total_count ?? 0), rows: out };
}
