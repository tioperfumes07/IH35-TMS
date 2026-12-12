/**
 * "How it started" — ONE definition for every Leads screen (list, filter box, Excel export, no-company-name list, profile people).
 * Owner 2026-12-11 11:42 CT: "in all the screens you created in the how it started, if it was directly from my emails, communication
 * between us then it is email and if they send lists put sends list, if we just have the contact from email they just email. those that
 * are from leaked emails, in how it started put leaked and from whom, the company and person and email."
 *
 * Each person carries one of the labels below in contact_people.how_started (set from the owner's mailbox read: "Sent you lists",
 * "You asked them (# emails)" = mail the owner sent them, "# Emails" = mail received from them). A company shows its strongest person
 * label, in this order: Sends list › Email › They just email. When no person has one of those and the company came only from a vendor's
 * exposed To/CC list, it shows "Leaked — <who leaked it: company · person · email>". Anything else (research, phone contacts, Google …)
 * keeps the first origin, as before.
 */
import { z } from "zod";

export const HOW_STARTED_LABELS = ["Sends list", "Email", "They just email", "Leaked"] as const;
export type HowStartedLabel = (typeof HOW_STARTED_LABELS)[number];

/** Bulk set of person labels (by person id). */
export const howStartedBulkSchema = z.object({
  items: z.array(z.object({ person_id: z.string().uuid(), how_started: z.enum(HOW_STARTED_LABELS) })).min(1).max(2000),
});

/** "Leaked — Coswell · Ludovica Gualtieri · ludovica.gualtieri@coswell.biz": the first exposed-list origin of the company (or of one
 *  person when `person` is given). Who leaked it = the sender's company on file (else the "Copied by" name), the sender's name, email. */
export function leakedLabelSql(co: string, person?: string): string {
  return `(SELECT 'Leaked — ' || concat_ws(' · ',
              coalesce(sc.name, nullif(btrim(split_part(substr(o.source, 11), ',', 1)), '')),
              sp.name, o.sender_email)
     FROM perfume.contact_origins o
     LEFT JOIN LATERAL (SELECT x.name, x.company_id FROM perfume.contact_people x
                         WHERE o.sender_email IS NOT NULL AND x.email = lower(o.sender_email) AND x.archived_at IS NULL LIMIT 1) sp ON true
     LEFT JOIN perfume.contact_companies sc ON sc.id = sp.company_id
    WHERE o.company_id = ${co}.id AND o.source_kind = 'Leaked email' AND o.source ILIKE 'Copied by %'
      ${person ? `AND (o.person_id IS NULL OR o.person_id = ${person}.id)` : ""}
    ORDER BY (o.person_id IS NULL), o.occurred_on NULLS LAST, o.created_at, o.id LIMIT 1)`;
}

/** Enrichment steps, not a way a contact started: never shown as "How it started" (12-11 live: 641 companies read
 *  "Phone E.164 repair", 264 "Contact info lookup"). */
export const ENRICHMENT_HOWS = ["Phone E.164 repair", "Contact info lookup", "Email domain", "Email signature", "e3-verdict"] as const;
/** L.160: steps that only filled data on a contact already on file — never where it came from. ("Email signature" is NOT here: a
 *  signature read from his own mailboxes is a TIO email source.) */
export const NOT_A_SOURCE_HOWS = ["Phone E.164 repair", "Contact info lookup", "Email domain", "e3-verdict"] as const;

/** The first real origin, in the owner's words: phone cards → "Phone contacts"; an email we only have on file → "They just email";
 *  research / Google / trade show / Kumar keep their kind. */
export function firstOriginSql(co = "co"): string {
  return `(SELECT CASE o.source_kind WHEN 'Phone contact' THEN 'Phone contacts' WHEN 'Email' THEN 'They just email'
                  WHEN 'Email & phone (Master Database)' THEN 'They just email' WHEN 'Leaked email' THEN 'Leaked' ELSE coalesce(o.source_kind, o.how) END
      FROM perfume.contact_origins o
     WHERE o.company_id = ${co}.id AND coalesce(o.how, '') NOT IN (${ENRICHMENT_HOWS.map((h) => `'${h}'`).join(", ")})
     ORDER BY o.occurred_on NULLS LAST, o.created_at, o.id LIMIT 1)`;
}

/** The company's "How it started" (alias of perfume.contact_companies given as `co`). */
export function howStartedSql(co = "co"): string {
  return `coalesce(
    (SELECT CASE WHEN bool_or(p.how_started = 'Sends list') THEN 'Sends list'
                 WHEN bool_or(p.how_started = 'Email') THEN 'Email'
                 WHEN bool_or(p.how_started = 'They just email') THEN 'They just email' END
       FROM perfume.contact_people p WHERE p.company_id = ${co}.id AND p.archived_at IS NULL),
    CASE WHEN NOT EXISTS (SELECT 1 FROM perfume.contact_origins e WHERE e.company_id = ${co}.id AND e.source_kind = 'Email')
         THEN ${leakedLabelSql(co)} END,
    ${firstOriginSql(co)})`;
}

/** The same answer as howStartedSql, with every leak shown as plain "Leaked" — for the filter box and its counts. One label per
 *  bucket (not one per leaker) and no per-row sender lookup, so filtering 3,000 companies stays under a second (12-11: the full
 *  label in the WHERE clause took 16 s). */
export function howStartedKindSql(co = "co"): string {
  return `coalesce(
    (SELECT CASE WHEN bool_or(p.how_started = 'Sends list') THEN 'Sends list'
                 WHEN bool_or(p.how_started = 'Email') THEN 'Email'
                 WHEN bool_or(p.how_started = 'They just email') THEN 'They just email' END
       FROM perfume.contact_people p WHERE p.company_id = ${co}.id AND p.archived_at IS NULL),
    CASE WHEN NOT EXISTS (SELECT 1 FROM perfume.contact_origins e WHERE e.company_id = ${co}.id AND e.source_kind = 'Email')
          AND EXISTS (SELECT 1 FROM perfume.contact_origins l WHERE l.company_id = ${co}.id AND l.source_kind = 'Leaked email'
                         AND l.source ILIKE 'Copied by %') THEN 'Leaked' END,
    ${firstOriginSql(co)})`;
}

/** One person's "How it started" (person alias `p`, company alias `co`): their label, "Leaked" expanded to who leaked it. */
export function personHowStartedSql(p = "p", co = "co"): string {
  return `CASE WHEN ${p}.how_started = 'Leaked' THEN coalesce(${leakedLabelSql(co, p)}, 'Leaked') ELSE ${p}.how_started END`;
}
