/**
 * PERFUME duplicate companies → one company (migration 202617170100). Owner 2026-11-27 16:32 CT: "in vendors, leads, you have the same
 * vendor multiple times, instead of having a vendor and multiple contacts within a vendor … as vendor it is one company and contacts
 * there are multiple".
 *
 * A duplicate group = live contact companies with the same match key (perfume.name_key — the one shared definition: no accents,
 * punctuation or LLC / S.A. de C.V. tail). The company that stays is the one with the most attached (ScentsX link, customer account,
 * people, documents), then the oldest. Merge, in one transaction per group:
 *   * every row that points at a duplicate (people, quotes, sales orders, customer-account events, credit applications, trade buyers,
 *     trade-show contacts, contact origins, lead events, purchase history, price-list vendors; ScentsX customer links, KYC, cash payers,
 *     pagarés, resale certificates, screenings) moves to the company that stays — except where the company that stays already has the
 *     one-per-company row (customer account, live ScentsX customer link, live KYC, the same trade / show): that row stays on the
 *     duplicate, which keeps it as a location, and the preview says so;
 *   * blank fields of the company that stays are filled from the duplicates (phone, website, domain, address, owner, LinkedIn); its role
 *     becomes "both" when one was a vendor and another a customer;
 *   * each duplicate is kept as a LOCATION of the company: archived_at + merged_into_id, its own address / city / phone untouched;
 *   * one history row per merged company (perfume.lead_events 'merged_into' on the duplicate, 'merged_from' on the company that stays).
 * Never deleted.
 */
import type pg from "pg";
import { z } from "zod";
import { logEvents } from "./leads.events.js";
import { goneMerged, reconcileCompanyOnWrite, rejectCandidatesOfGone } from "./research-reconcile.service.js";

type Q = Pick<pg.PoolClient, "query">;

type Member = { id: string; name: string; role: string | null; city: string | null; state: string | null; people: number; docs: number; sx_link: boolean;
  account: boolean; created_at: string };
export type DupGroup = { key: string; name: string; keep: Member; merge: Member[]; companies: number };

const SCORE = (m: Member) => (m.sx_link ? 1_000_000 : 0) + (m.account ? 100_000 : 0) + m.people * 100 + m.docs;

/** Every name with more than one live company, with the company that stays first. */
export async function duplicateGroups(c: Q, opts: { key?: string } = {}): Promise<DupGroup[]> {
  const rows = (await c.query<Member & { key: string }>(
    `SELECT cc.name_key AS key, cc.id::text, cc.name, cc.role, cc.city, cc.state, cc.created_at::text,
            (SELECT count(*)::int FROM perfume.contact_people p WHERE p.company_id = cc.id AND p.archived_at IS NULL) AS people,
            ((SELECT count(*) FROM perfume.quotes q WHERE q.company_id = cc.id) + (SELECT count(*) FROM perfume.sales_orders o WHERE o.company_id = cc.id)
              + (SELECT count(*) FROM perfume.vendors v WHERE v.company_id = cc.id))::int AS docs,
            EXISTS (SELECT 1 FROM scentsx.customer_links l WHERE l.contact_company_id = cc.id AND l.voided_at IS NULL) AS sx_link,
            EXISTS (SELECT 1 FROM perfume.customer_accounts a WHERE a.company_id = cc.id) AS account
       FROM perfume.contact_companies cc
      WHERE cc.archived_at IS NULL AND coalesce(cc.name_key, '') <> '' AND ($1::text IS NULL OR cc.name_key = $1)
        AND cc.name_key IN (SELECT name_key FROM perfume.contact_companies WHERE archived_at IS NULL AND coalesce(name_key, '') <> '' GROUP BY 1 HAVING count(*) > 1)
      ORDER BY cc.name_key`, [opts.key ?? null])).rows;
  const groups = new Map<string, Member[]>();
  for (const r of rows) groups.set(r.key, [...(groups.get(r.key) ?? []), r]);
  return [...groups.entries()].map(([key, ms]) => {
    const sorted = [...ms].sort((a, b) => SCORE(b) - SCORE(a) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
    return { key, name: sorted[0]!.name, keep: sorted[0]!, merge: sorted.slice(1), companies: sorted.length };
  }).sort((a, b) => b.companies - a.companies || a.key.localeCompare(b.key));
}

/** Tables whose company column simply moves to the company that stays. Append-only event logs (perfume.customer_account_events,
 *  perfume.lead_events — SELECT/INSERT only, never UPDATE) are NOT rewritten: they stay on the merged duplicate and the readers include
 *  the companies merged into this one (owner 2026-11-28 14:05 CT: merge failed "permission denied for table customer_account_events"). */
const MOVE: Array<[string, string]> = [
  ["perfume.contact_people", "company_id"], ["perfume.quotes", "company_id"], ["perfume.sales_orders", "company_id"],
  ["perfume.credit_applications", "company_id"], ["perfume.contact_origins", "company_id"],
  ["perfume.customer_purchase_history", "company_id"], ["perfume.vendors", "company_id"],
  ["scentsx.cash_payers", "contact_company_id"], ["scentsx.pagares", "contact_company_id"], ["scentsx.resale_certificates", "contact_company_id"],
  ["scentsx.sanctions_screenings", "contact_company_id"],
];

export const mergeSchema = z.object({ keys: z.array(z.string().min(1).max(300)).min(1).max(500) });
export const mergeOneSchema = z.object({ keep: z.string().uuid(), ids: z.array(z.string().uuid()).min(1).max(500) });

/** Merges the given companies into `keep` (one transaction on the caller's client): see the header. Used by the group merge and by a
 *  confirmed duplicate recommendation. */
/** L10 (owner 12-14: "sister companies are not merged into one, they are sister companies"): a pair LINKED in
 *  perfume.company_relations is never merged — not by the pop-up, a batch, a recommendation or a move. */
export class SisterLinkedError extends Error {
  constructor(public readonly pairs: string[]) { super("sister_companies_linked"); }
}
export async function linkedSisters(c: Q, keep: string, ids: string[]): Promise<string[]> {
  return (await c.query<{ other: string }>(
    `SELECT CASE WHEN r.company_id = $1::uuid THEN r.related_company_id ELSE r.company_id END::text AS other
       FROM perfume.company_relations r
      WHERE r.status = 'linked' AND r.voided_at IS NULL
        AND ((r.company_id = $1::uuid AND r.related_company_id = ANY($2::uuid[])) OR (r.related_company_id = $1::uuid AND r.company_id = ANY($2::uuid[])))`,
    [keep, ids])).rows.map((r) => r.other);
}
export async function mergeCompanies(c: pg.PoolClient, uid: string, keep: string, dupIdsIn: string[], reason?: string) {
  const dupIds = dupIdsIn.filter((d) => d !== keep);
  if (!dupIds.length) return 0;
  const live = (await c.query<{ id: string; name: string; city: string | null; archived: boolean }>(
    `SELECT id::text, name, city, archived_at IS NOT NULL AS archived FROM perfume.contact_companies WHERE id = ANY($1::uuid[])`, [[keep, ...dupIds]])).rows;
  const k = live.find((x) => x.id === keep);
  if (!k || k.archived) throw new Error("company_to_keep_not_live");
  const dups = live.filter((x) => x.id !== keep && !x.archived);
  if (!dups.length) return 0;
  const sisters = await linkedSisters(c, keep, dups.map((d) => d.id));
  if (sisters.length) throw new SisterLinkedError(sisters);
  const keepName = k.name;
  const dupIds2 = dups.map((d) => d.id);
    await c.query(`SELECT id FROM perfume.contact_companies WHERE id = ANY($1::uuid[]) FOR UPDATE`, [[keep, ...dupIds2]]);
    // Capture which people are on each dup company BEFORE they move, so the merged_into event stores them for future undo.
    const dupPeopleRows = (await c.query<{ company_id: string; person_id: string }>(
      `SELECT company_id::text, id::text AS person_id FROM perfume.contact_people WHERE company_id = ANY($1::uuid[]) AND archived_at IS NULL`, [dupIds2])).rows;
    const peopleByCompany = new Map<string, string[]>();
    for (const r of dupPeopleRows) { const list = peopleByCompany.get(r.company_id) ?? []; list.push(r.person_id); peopleByCompany.set(r.company_id, list); }
    for (const [t, col] of MOVE) {
      await c.query(`UPDATE ${t} SET ${col} = $1::uuid WHERE ${col} = ANY($2::uuid[])`, [keep, dupIds2]);
    }
    // One-per-company rows move only when the company that stays has none (else they stay on the duplicate = its location).
    await c.query(`UPDATE perfume.customer_accounts a SET company_id = $1::uuid WHERE a.company_id = ANY($2::uuid[])
                     AND NOT EXISTS (SELECT 1 FROM perfume.customer_accounts b WHERE b.company_id = $1::uuid)
                     AND a.company_id = (SELECT x.company_id FROM perfume.customer_accounts x WHERE x.company_id = ANY($2::uuid[]) ORDER BY x.company_id LIMIT 1)`, [keep, dupIds2]);
    await c.query(`UPDATE scentsx.customer_links l SET contact_company_id = $1::uuid WHERE l.contact_company_id = ANY($2::uuid[]) AND l.voided_at IS NULL
                     AND NOT EXISTS (SELECT 1 FROM scentsx.customer_links k WHERE k.contact_company_id = $1::uuid AND k.voided_at IS NULL)
                     AND l.id = (SELECT y.id FROM scentsx.customer_links y WHERE y.contact_company_id = ANY($2::uuid[]) AND y.voided_at IS NULL ORDER BY y.created_at LIMIT 1)`, [keep, dupIds2]);
    await c.query(`UPDATE scentsx.party_kyc k SET contact_company_id = $1::uuid WHERE k.contact_company_id = ANY($2::uuid[]) AND k.voided_at IS NULL
                     AND NOT EXISTS (SELECT 1 FROM scentsx.party_kyc j WHERE j.contact_company_id = $1::uuid AND j.voided_at IS NULL)
                     AND k.id = (SELECT z.id FROM scentsx.party_kyc z WHERE z.contact_company_id = ANY($2::uuid[]) AND z.voided_at IS NULL ORDER BY z.created_at LIMIT 1)`, [keep, dupIds2]);
    await c.query(`UPDATE perfume.trade_buyers t SET company_id = $1::uuid WHERE t.company_id = ANY($2::uuid[]) AND t.archived_at IS NULL
                     AND NOT EXISTS (SELECT 1 FROM perfume.trade_buyers u WHERE u.trade_id = t.trade_id AND u.company_id = $1::uuid AND u.archived_at IS NULL)`, [keep, dupIds2]);
    await c.query(`UPDATE perfume.trade_show_contacts t SET company_id = $1::uuid WHERE t.company_id = ANY($2::uuid[]) AND t.archived_at IS NULL
                     AND NOT EXISTS (SELECT 1 FROM perfume.trade_show_contacts u WHERE u.show_id = t.show_id AND u.company_id = $1::uuid
                       AND coalesce(u.person_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(t.person_id, '00000000-0000-0000-0000-000000000000'::uuid) AND u.archived_at IS NULL)`, [keep, dupIds2]);
    // Owner 2026-11-28 16:47 CT: "you keep all telephone numbers right? all the data, you do not replace, you merge".
    // Nothing of a duplicate is overwritten or dropped from the company that stays:
    //   * blank fields are filled (phone, website, domain, owner, LinkedIn, Google data, region …); the address block (street, city,
    //     state, ZIP, country) moves as ONE block only when the company that stays has none — never a street from one and a city
    //     from the other;
    //   * every other company phone lands in other_phones (distinct by the last 10 digits; migration 202617350100);
    //   * the lists are unioned (categories, brands, review tags, relationships, business types);
    //   * notes are appended with the merged company's name; a website / address that differs is written into the notes too;
    //   * first contact = earliest, last email = latest; approved stays approved; vendor + customer → both.
    // The duplicate itself is kept untouched as a location (archived + merged_into_id).
    // A Google place id is unique across companies: when it moves to the company that stays, the duplicate gives it up first
    // (2026-11-28 owner 16:58 CT merge run: Kalli Trade → 23505 contact_companies_place_uq). It is written in the history row.
    const place = (await c.query<{ k: string | null; d: string | null; from_id: string | null }>(
      `SELECT (SELECT google_place_id FROM perfume.contact_companies WHERE id = $1::uuid) AS k,
              x.google_place_id AS d, x.id::text AS from_id
         FROM (SELECT 1) one LEFT JOIN LATERAL (SELECT id, google_place_id FROM perfume.contact_companies
               WHERE id = ANY($2::uuid[]) AND google_place_id IS NOT NULL ORDER BY created_at LIMIT 1) x ON true`, [keep, dupIds2])).rows[0]!;
    const movedPlace = !place.k && place.d ? place.d : null;
    if (movedPlace) await c.query(`UPDATE perfume.contact_companies SET google_place_id = NULL, updated_at = now() WHERE google_place_id = $1 AND id = ANY($2::uuid[])`, [movedPlace, dupIds2]);
    await c.query(
      `WITH d AS (SELECT * FROM perfume.contact_companies WHERE id = ANY($2::uuid[])),
            k0 AS (SELECT * FROM perfume.contact_companies WHERE id = $1::uuid),
            ph AS (
              SELECT array_agg(p ORDER BY p) AS phones FROM (
                SELECT DISTINCT ON (right(regexp_replace(p, '\\D', '', 'g'), 10)) p FROM (
                  SELECT unnest(array_remove(ARRAY[d.phone], NULL) || d.other_phones) AS p FROM d
                  UNION ALL SELECT unnest(k0.other_phones) FROM k0) a
                 WHERE length(regexp_replace(coalesce(p, ''), '\\D', '', 'g')) >= 7
                 ORDER BY right(regexp_replace(p, '\\D', '', 'g'), 10), p) x),
            addr AS (SELECT d.address, d.city, d.state, d.zip, d.country FROM d
                      WHERE coalesce(d.address, '') <> '' OR coalesce(d.city, '') <> '' ORDER BY (coalesce(d.address, '') = ''), d.created_at LIMIT 1),
            nt AS (SELECT string_agg(
                     concat_ws(E'\\n', '— Merged from ' || d.name || ':', nullif(btrim(d.notes), ''),
                       CASE WHEN coalesce(d.website, '') <> '' AND d.website IS DISTINCT FROM k0.website AND coalesce(k0.website, '') <> '' THEN 'Website: ' || d.website END,
                       CASE WHEN coalesce(d.address, '') <> '' AND coalesce(k0.address, '') <> '' AND lower(d.address) IS DISTINCT FROM lower(k0.address)
                            THEN 'Address: ' || concat_ws(', ', d.address, d.city, d.state, d.zip, d.country) END),
                     E'\\n' ORDER BY d.created_at) AS txt
                   FROM d, k0
                  WHERE coalesce(btrim(d.notes), '') <> ''
                     OR (coalesce(d.website, '') <> '' AND d.website IS DISTINCT FROM k0.website AND coalesce(k0.website, '') <> '')
                     OR (coalesce(d.address, '') <> '' AND coalesce(k0.address, '') <> '' AND lower(d.address) IS DISTINCT FROM lower(k0.address)))
       UPDATE perfume.contact_companies k SET
         phone = coalesce(nullif(k.phone, ''), (SELECT d.phone FROM d WHERE coalesce(d.phone, '') <> '' ORDER BY d.created_at LIMIT 1)),
         other_phones = coalesce((SELECT array_agg(p ORDER BY p) FROM unnest(coalesce((SELECT phones FROM ph), '{}'::text[])) p
                                   WHERE right(regexp_replace(p, '\\D', '', 'g'), 10) <> right(regexp_replace(coalesce(nullif(k.phone, ''),
                                     (SELECT d.phone FROM d WHERE coalesce(d.phone, '') <> '' ORDER BY d.created_at LIMIT 1), ''), '\\D', '', 'g'), 10)), '{}'::text[]),
         website = coalesce(nullif(k.website, ''), (SELECT d.website FROM d WHERE coalesce(d.website, '') <> '' ORDER BY d.created_at LIMIT 1)),
         domain = coalesce(nullif(k.domain, ''), (SELECT d.domain FROM d WHERE coalesce(d.domain, '') <> '' ORDER BY d.created_at LIMIT 1)),
         owner_name = coalesce(nullif(k.owner_name, ''), (SELECT d.owner_name FROM d WHERE coalesce(d.owner_name, '') <> '' ORDER BY d.created_at LIMIT 1)),
         linkedin = coalesce(nullif(k.linkedin, ''), (SELECT d.linkedin FROM d WHERE coalesce(d.linkedin, '') <> '' ORDER BY d.created_at LIMIT 1)),
         facebook = coalesce(nullif(k.facebook, ''), (SELECT d.facebook FROM d WHERE coalesce(d.facebook, '') <> '' ORDER BY d.created_at LIMIT 1)),
         instagram = coalesce(nullif(k.instagram, ''), (SELECT d.instagram FROM d WHERE coalesce(d.instagram, '') <> '' ORDER BY d.created_at LIMIT 1)),
         tiktok = coalesce(nullif(k.tiktok, ''), (SELECT d.tiktok FROM d WHERE coalesce(d.tiktok, '') <> '' ORDER BY d.created_at LIMIT 1)),
         x_handle = coalesce(nullif(k.x_handle, ''), (SELECT d.x_handle FROM d WHERE coalesce(d.x_handle, '') <> '' ORDER BY d.created_at LIMIT 1)),
         whatsapp = coalesce(nullif(k.whatsapp, ''), (SELECT d.whatsapp FROM d WHERE coalesce(d.whatsapp, '') <> '' ORDER BY d.created_at LIMIT 1)),
         youtube = coalesce(nullif(k.youtube, ''), (SELECT d.youtube FROM d WHERE coalesce(d.youtube, '') <> '' ORDER BY d.created_at LIMIT 1)),
         phone_intl = coalesce(nullif(k.phone_intl, ''), (SELECT d.phone_intl FROM d WHERE coalesce(d.phone_intl, '') <> '' ORDER BY d.created_at LIMIT 1)),
         maps_uri = coalesce(k.maps_uri, (SELECT d.maps_uri FROM d WHERE d.maps_uri IS NOT NULL ORDER BY d.created_at LIMIT 1)),
         google_place_id = coalesce(k.google_place_id, $4::text),
         region = coalesce(nullif(k.region, ''), (SELECT d.region FROM d WHERE coalesce(d.region, '') <> '' ORDER BY d.created_at LIMIT 1)),
         vendor_type = coalesce(nullif(k.vendor_type, ''), (SELECT d.vendor_type FROM d WHERE coalesce(d.vendor_type, '') <> '' ORDER BY d.created_at LIMIT 1)),
         customer_type = coalesce(nullif(k.customer_type, ''), (SELECT d.customer_type FROM d WHERE coalesce(d.customer_type, '') <> '' ORDER BY d.created_at LIMIT 1)),
         address = CASE WHEN coalesce(k.address, '') = '' AND coalesce(k.city, '') = '' THEN (SELECT address FROM addr) ELSE k.address END,
         city    = CASE WHEN coalesce(k.address, '') = '' AND coalesce(k.city, '') = '' THEN (SELECT city FROM addr) ELSE k.city END,
         state   = CASE WHEN coalesce(k.address, '') = '' AND coalesce(k.city, '') = '' THEN (SELECT state FROM addr) ELSE k.state END,
         zip     = CASE WHEN coalesce(k.address, '') = '' AND coalesce(k.city, '') = '' THEN (SELECT zip FROM addr) ELSE k.zip END,
         country = CASE WHEN coalesce(k.address, '') = '' AND coalesce(k.city, '') = '' THEN coalesce((SELECT country FROM addr), k.country) ELSE k.country END,
         categories = ARRAY(SELECT DISTINCT x FROM unnest(coalesce(k.categories, '{}') || coalesce((SELECT array_agg(y) FROM d, unnest(d.categories) y), '{}')) x WHERE x IS NOT NULL ORDER BY 1),
         brands = ARRAY(SELECT DISTINCT x FROM unnest(coalesce(k.brands, '{}') || coalesce((SELECT array_agg(y) FROM d, unnest(d.brands) y), '{}')) x WHERE x IS NOT NULL ORDER BY 1),
         review_tags = ARRAY(SELECT DISTINCT x FROM unnest(coalesce(k.review_tags, '{}') || coalesce((SELECT array_agg(y) FROM d, unnest(d.review_tags) y), '{}')) x WHERE x IS NOT NULL ORDER BY 1),
         relationships = coalesce(k.relationships, '{}') || ARRAY(SELECT DISTINCT y FROM d, unnest(d.relationships) y WHERE y IS NOT NULL AND NOT (y = ANY(coalesce(k.relationships, '{}')))),
         business_types = coalesce(k.business_types, '{}') || ARRAY(SELECT DISTINCT y FROM d, unnest(d.business_types) y WHERE y IS NOT NULL AND NOT (y = ANY(coalesce(k.business_types, '{}')))),
         notes = CASE WHEN (SELECT txt FROM nt) IS NULL THEN k.notes ELSE concat_ws(E'\\n', nullif(btrim(k.notes), ''), (SELECT txt FROM nt)) END,
         first_contact_on = LEAST(k.first_contact_on, (SELECT min(d.first_contact_on) FROM d)),
         last_email_on = GREATEST(k.last_email_on, (SELECT max(d.last_email_on) FROM d)),
         approved_at = coalesce(k.approved_at, (SELECT min(d.approved_at) FROM d)),
         approved_by = CASE WHEN k.approved_at IS NULL THEN (SELECT d.approved_by FROM d WHERE d.approved_at IS NOT NULL ORDER BY d.approved_at LIMIT 1) ELSE k.approved_by END,
         role = CASE
           WHEN (SELECT bool_or(x.role IN ('vendor', 'both')) FROM perfume.contact_companies x WHERE x.id = ANY($3::uuid[]))
            AND (SELECT bool_or(x.role IN ('customer', 'both')) FROM perfume.contact_companies x WHERE x.id = ANY($3::uuid[])) THEN 'both'
           ELSE coalesce(k.role, (SELECT d.role FROM d WHERE d.role IS NOT NULL ORDER BY d.created_at LIMIT 1)) END,
         updated_at = now()
       WHERE k.id = $1::uuid`, [keep, dupIds2, [keep, ...dupIds2], movedPlace]);
    // The same person on both companies (a shared phone number, no conflicting email) becomes ONE person: every phone, every email,
    // name / title filled, email counts added; the other person row is archived with a history row — never deleted.
    await mergeSamePeople(c, uid, keep);
    await c.query(`UPDATE perfume.contact_companies SET archived_at = now(), merged_into_id = $1::uuid, merged_at = now(), updated_at = now() WHERE id = ANY($2::uuid[])`, [keep, dupIds2]);
    // ROUND 148.1: the merged records are asked nothing more; the survivor's own queued rows are checked against what the merge gave it.
    await rejectCandidatesOfGone(c, uid, dupIds2, goneMerged(keep));
    await reconcileCompanyOnWrite(c, uid, keep);
    await logEvents(c, uid, [
      ...dups.map((m) => ({ entity: "company" as const, entity_id: m.id, company_id: keep, action: "merged_into",
        detail: { into: keep, name: keepName, city: m.city, people: peopleByCompany.get(m.id) ?? [], ...(reason ? { reason } : {}) } })),
      { entity: "company" as const, entity_id: keep, company_id: keep, action: "merged_from", detail: { companies: dupIds2.length, ids: dupIds2,
        ...(movedPlace ? { google_place_id: { from_company: place.from_id, value: movedPlace } } : {}) } },
    ]);
  return dupIds2.length;
}

export async function mergeDuplicateGroups(c: pg.PoolClient, uid: string, keys: string[]) {
  let merged = 0, groupsDone = 0;
  const kept: string[] = [];
  for (const key of keys) {
    const [g] = await duplicateGroups(c, { key });
    if (!g || !g.merge.length) continue;
    const sisters = new Set(await linkedSisters(c, g.keep.id, g.merge.map((m) => m.id)));
    const ids = g.merge.map((m) => m.id).filter((id) => !sisters.has(id)); // L10: a linked sister is skipped, never merged
    if (!ids.length) continue;
    merged += await mergeCompanies(c, uid, g.keep.id, ids);
    groupsDone += 1; kept.push(g.keep.id);
  }
  return { groups: groupsDone, merged, kept };
}

/** The locations of a company: the records merged into it (each keeps its own address / city / phone). */
export async function companyLocations(c: Q, companyId: string) {
  return (await c.query(
    `SELECT id::text, name, address, city, state, zip, country, phone, merged_at::text FROM perfume.contact_companies
      WHERE merged_into_id = $1::uuid ORDER BY state NULLS LAST, city NULLS LAST, name`, [companyId])).rows;
}

/** One person per human on a company: people of `companyId` sharing a phone (last 10 digits) whose emails do not conflict (one has
 *  none, or both equal) merge into the oldest. Phones, main + other emails unioned; name / title / role filled when blank. */
/** Two spellings of one mailbox: same name before the @, domains a typo apart (bsfragances.com / bsfragrances.com). */
function levenshtein(a: string, b: string) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}
export function sameMailbox(x: string | null, y: string | null) {
  if (!x || !y) return false;
  const [lx, dx] = x.toLowerCase().split("@"); const [ly, dy] = y.toLowerCase().split("@");
  if (!lx || !dx || !ly || !dy) return false;
  if (lx === ly && dx === dy) return true;
  if (lx !== ly) return false;
  const tx = dx.slice(dx.lastIndexOf(".")), ty = dy.slice(dy.lastIndexOf("."));
  return tx === ty && dx.length >= 6 && levenshtein(dx, dy) <= 2;
}
const key10 = (p: string) => p.replace(/\D/g, "").slice(-10);
const nameKey = (n: string | null) => (n ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
/** Owner 2026-11-28 17:53 CT ("BS Fragrances … Mayra is 2 times, Rajya is there two times … duplicates are in the system and the
 *  engine is not working correctly"). Two person rows on one company are ONE person when:
 *   - they share a phone that is not the company's shared line (a number on 2+ people with different emails is a switchboard), or
 *   - their emails are one mailbox spelled two ways (same name before the @, the domain a typo apart), or
 *   - they carry the same name (3+ letters) and their emails do not conflict;
 *  and never when both have different real mailboxes. The person kept takes every phone (one per number, the formatted one kept),
 *  every email (the company's own spelling as the main one, the typo in other emails), the name / title it lacked and the email
 *  counts; the other row is archived with a history row — never deleted. Each kept person's phones are cleaned of repeats. */
export async function mergeSamePeople(c: pg.PoolClient, uid: string, companyId: string) {
  const ppl = (await c.query<{ id: string; name: string | null; title: string | null; email: string | null; other_emails: string[]; phones: string[];
    role: string | null; email_count: number | null; first_contact_on: string | null; last_email_on: string | null }>(
    `SELECT id::text, name, title, email, coalesce(other_emails, '{}') AS other_emails, coalesce(phones, '{}') AS phones,
            role, email_count, first_contact_on::text, last_email_on::text
       FROM perfume.contact_people WHERE company_id = $1::uuid AND archived_at IS NULL ORDER BY coalesce(email_count, 0) DESC, created_at, id`, [companyId])).rows;
  const co = (await c.query<{ phone: string | null; domain: string | null }>(`SELECT phone, domain FROM perfume.contact_companies WHERE id = $1::uuid`, [companyId])).rows[0];
  // A switchboard: the company's own phone, or a number held by two people with different mailboxes.
  const shared = new Set<string>(co?.phone ? [key10(co.phone)] : []);
  const byKey = new Map<string, Set<string>>();
  for (const p of ppl) for (const k of new Set(p.phones.map(key10))) if (k.length === 10) { const s0 = byKey.get(k) ?? new Set<string>(); s0.add((p.email ?? `#${p.id}`).toLowerCase()); byKey.set(k, s0); }
  for (const [k, who] of byKey) if ([...who].filter((w) => !w.startsWith("#")).length >= 2) shared.add(k);
  const domainVotes = new Map<string, number>();
  for (const p of ppl) { const d = p.email?.split("@")[1]?.toLowerCase(); if (d) domainVotes.set(d, (domainVotes.get(d) ?? 0) + 1 + (p.email_count ?? 0)); }
  const ownDomain = (co?.domain ?? "").toLowerCase();
  const better = (x: string, y: string) => { // the mailbox spelling to keep as the main email
    const dx = x.split("@")[1]!.toLowerCase(), dy = y.split("@")[1]!.toLowerCase();
    if (dx === ownDomain) return x; if (dy === ownDomain) return y;
    return (domainVotes.get(dx) ?? 0) >= (domainVotes.get(dy) ?? 0) ? x : y;
  };
  const tidy = (phones: string[]) => { const out: string[] = []; for (const p of phones) { const k = key10(p); const i = out.findIndex((q) => key10(q) === k && k.length === 10);
    if (i < 0) out.push(p); else if (/^\+\d/.test(p) && /\(/.test(p) && !(/^\+\d/.test(out[i]!) && /\(/.test(out[i]!))) out[i] = p; } return out; };
  const gone = new Set<string>();
  let merged = 0;
  for (let i = 0; i < ppl.length; i++) {
    const a = ppl[i]!;
    if (gone.has(a.id)) continue;
    for (let j = i + 1; j < ppl.length; j++) {
      const b = ppl[j]!;
      if (gone.has(b.id)) continue;
      const aMail = [a.email, ...a.other_emails].filter(Boolean) as string[], bMail = [b.email, ...b.other_emails].filter(Boolean) as string[];
      const oneMailbox = aMail.some((x) => bMail.some((y) => sameMailbox(x, y)));
      const conflict = Boolean(a.email && b.email) && !oneMailbox;
      if (conflict) continue;
      const sharePhone = a.phones.some((p) => { const k = key10(p); return k.length === 10 && !shared.has(k) && b.phones.some((q) => key10(q) === k); });
      const sameName = nameKey(a.name).length >= 3 && nameKey(a.name) === nameKey(b.name);
      if (!oneMailbox && !sharePhone && !sameName) continue;
      const email = a.email && b.email ? better(a.email, b.email) : (a.email ?? b.email);
      const others = [...new Set([...aMail, ...bMail].map((e) => e.toLowerCase()))].filter((e) => e !== email?.toLowerCase());
      const phones = tidy([...a.phones, ...b.phones]);
      // Archive b first: a person's live email is unique, so b must leave before a takes its email.
      await c.query(`UPDATE perfume.contact_people SET archived_at = now(), updated_at = now() WHERE id = $1::uuid`, [b.id]);
      await c.query(
        `UPDATE perfume.contact_people SET name = coalesce(nullif(name, ''), $2), title = coalesce(nullif(title, ''), $3), email = $4, other_emails = $5::text[],
                phones = $6::text[], role = coalesce(role, $7), email_count = coalesce(email_count, 0) + coalesce($8::int, 0),
                first_contact_on = LEAST(first_contact_on, $9::date), last_email_on = GREATEST(last_email_on, $10::date), updated_at = now()
          WHERE id = $1::uuid`,
        [a.id, b.name, b.title, email, others, phones, b.role, b.email_count, b.first_contact_on, b.last_email_on]);
      await logEvents(c, uid, [{ entity: "person" as const, entity_id: a.id, company_id: companyId, action: "person_merged",
        detail: { kept: a.name ?? a.email, merged: b.name ?? b.email, merged_id: b.id, why: oneMailbox ? "same mailbox" : sharePhone ? "same phone" : "same name",
          phones, emails: [email, ...others].filter(Boolean) } }]);
      a.phones = phones; a.other_emails = others; a.email = email; a.name = a.name || b.name; a.title = a.title || b.title;
      gone.add(b.id); merged++;
    }
  }
  // Repeated numbers on one person (+1 (917) 361-7220 and +19173617220) are one number.
  for (const p of ppl) {
    if (gone.has(p.id)) continue;
    const t = tidy(p.phones);
    if (t.length !== p.phones.length || t.some((x, i) => x !== p.phones[i])) {
      await c.query(`UPDATE perfume.contact_people SET phones = $2::text[], updated_at = now() WHERE id = $1::uuid`, [p.id, t]);
      await logEvents(c, uid, [{ entity: "person" as const, entity_id: p.id, company_id: companyId, action: "person_changed", detail: { phones: { from: p.phones, to: t }, why: "the same number twice" } }]);
    }
  }
  return merged;
}

/** One pass over every live company (owner 17:53 CT "for all customers and vendors"). */
export async function mergeSamePeopleAll(c: pg.PoolClient, uid: string) {
  const ids = (await c.query<{ id: string }>(
    `SELECT DISTINCT company_id::text AS id FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id AND co.archived_at IS NULL
      WHERE p.archived_at IS NULL GROUP BY company_id HAVING count(*) > 1`)).rows;
  let merged = 0;
  for (const r of ids) merged += await mergeSamePeople(c, uid, r.id);
  return { companies: ids.length, merged };
}
