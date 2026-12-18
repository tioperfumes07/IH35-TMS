/**
 * PERFUME — one business type per company, and the contacts a list goes to (ROUND 182.1). Owner 12-18: "we select vendor and then the
 * type, distributor, retailer, for example, and we can also select to send to customers, and we select the customer types".
 *  - The side is the company's role; "both" is a company we buy from and sell to. Vendors and Customers include it, as every contacts list does.
 *  - business_type and never_offer are kept in step with vendor_type / customer_type by migration 202617950900.
 *  - never_offer (every brand except Perfumes Plus) is left out whenever the list goes to someone who buys from us: side customer or both.
 * Read only.
 */
import type pg from "pg";
import { z } from "zod";
import type { TypeSource } from "./company-type-source.service.js";
import { contactWhere } from "./contacts.service.js";
import { isHkgEmail } from "./hkg-confidential.js";

export const BUSINESS_TYPES = ["brand", "distributor", "trader", "duty_free", "comercializadora", "retailer_department_store", "wholesale"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];
export const LIST_SIDES = ["vendor", "customer", "both"] as const;

export const forListQuery = z.object({
  side: z.enum(LIST_SIDES),
  types: z.string().max(400).optional()
    .transform((s) => [...new Set((s ?? "").split(",").map((t) => t.trim()).filter(Boolean))])
    .pipe(z.array(z.enum(BUSINESS_TYPES))),
  country: z.string().trim().min(1).max(120).optional(),
});
export type ForListQuery = z.infer<typeof forListQuery>;

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]+/g, " ").trim();
/** Every ISO country by its English and Spanish name, plus the short forms on file that are neither. */
const ISO_BY_NAME: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const lang of ["en", "es"]) {
    const names = new Intl.DisplayNames([lang], { type: "region", fallback: "none" });
    for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
      const iso = String.fromCharCode(a, b);
      if (new Intl.Locale(`und-${iso}`).region !== iso) continue; // a retired code (DD, AN ...) that carries a live country's name
      const name = names.of(iso);
      if (name && !m.has(plain(name))) m.set(plain(name), iso);
    }
  }
  for (const [name, iso] of [["usa", "US"], ["united states of america", "US"], ["uk", "GB"], ["uae", "AE"], ["mex", "MX"], ["hong kong", "HK"], ["hong kong sar", "HK"], ["czech republic", "CZ"], ["turkey", "TR"]] as const)
    m.set(name, iso);
  return m;
})();
/** "MX", "Mexico" and "México" are one country; a value that is no country (Not verified, Europe) is only equal to itself. */
export function countryKey(v: string | null | undefined): string | null {
  const s = plain(v ?? "");
  if (!s) return null;
  return ISO_BY_NAME.get(s) ?? (s.length === 2 ? s.toUpperCase() : s);
}

type Row = {
  company_id: string; contact_code: number | null; company: string; business_type: BusinessType | null; type_source: TypeSource | null; never_offer: boolean;
  country: string | null; status: string | null; person_id: string; person: string | null; email: string | null; opted_out: boolean; bounced: boolean;
};

export async function contactsForList(c: pg.PoolClient, q: ForListQuery) {
  // The same live rows as every contacts list (contactWhere): no deleted company, no hidden research lead.
  const { where, args } = contactWhere({ role: q.side });
  const rows = (await c.query<Row>(
    `SELECT co.id::text AS company_id, co.contact_code, co.name AS company, co.business_type, co.never_offer, co.country, co.status,
            CASE WHEN co.business_type IS NULL THEN NULL WHEN nullif(btrim(co.vendor_type), '') IS NOT NULL THEN co.vendor_type_source ELSE co.customer_type_source END AS type_source,
            p.id::text AS person_id, p.name AS person, nullif(lower(btrim(p.email)), '') AS email, p.bounced_at IS NOT NULL AS bounced,
            (p.opted_out_at IS NOT NULL OR EXISTS (SELECT 1 FROM perfume.mail_optouts o WHERE o.removed_at IS NULL AND lower(o.email) = lower(btrim(p.email)))) AS opted_out
       FROM perfume.contact_companies co JOIN perfume.contact_people p ON p.company_id = co.id AND p.archived_at IS NULL
      WHERE ${where.join(" AND ")}
      ORDER BY lower(co.name), co.id, lower(p.name), p.id`, args)).rows;

  const wanted = q.country ? countryKey(q.country) : null;
  const types = new Set<string>(q.types);
  const buysFromUs = q.side !== "vendor";
  const onSide = new Map<BusinessType, number>();
  let neverOffer = 0, notMailable = 0, noType = 0;
  const contacts = [];
  for (const r of rows) {
    if (wanted && countryKey(r.country) !== wanted) continue;
    const picked = !types.size || (r.business_type !== null && types.has(r.business_type));
    if (buysFromUs && r.never_offer) { if (picked) neverOffer++; continue; }
    // The campaign sender's own rules: opted out, bounced and HKG people never get a list; nor does a do-not-email company.
    if (r.opted_out || r.bounced || r.status === "do_not_email" || isHkgEmail(r.email)) { if (picked) notMailable++; continue; }
    if (r.business_type) onSide.set(r.business_type, (onSide.get(r.business_type) ?? 0) + 1); else noType++;
    if (!picked) continue;
    contacts.push({ company_id: r.company_id, contact_code: r.contact_code, company: r.company, person_id: r.person_id, person: r.person, email: r.email,
      business_type: r.business_type, type_source: r.type_source, country: r.country });
  }
  return {
    side: q.side, types: q.types, country: q.country ?? null,
    count: contacts.length, companies: new Set(contacts.map((r) => r.company_id)).size, with_email: contacts.filter((r) => r.email).length,
    never_offer_excluded: neverOffer, not_mailable_excluded: notMailable,
    /** The types this side has, whatever types are picked: what the screen offers. */
    types_on_side: BUSINESS_TYPES.filter((t) => onSide.has(t)).map((t) => ({ business_type: t, contacts: onSide.get(t)! })), no_type: noType,
    contacts,
  };
}

/** Live companies by business type, and the old labels behind each one: counts only, no names. */
export async function businessTypeSummary(c: pg.PoolClient) {
  const rows = (await c.query<{ role: string | null; vendor_type: string | null; customer_type: string | null; business_type: BusinessType | null; never_offer: boolean;
    disagree: boolean; excepted: boolean; n: number }>(
    `SELECT role, vendor_type, customer_type, business_type, never_offer, name ILIKE '%perfumes plus%' AS excepted,
            (nullif(btrim(vendor_type), '') IS NOT NULL AND nullif(btrim(customer_type), '') IS NOT NULL
             AND perfume.business_type_of_label(vendor_type) IS DISTINCT FROM perfume.business_type_of_label(customer_type)) AS disagree, count(*)::int AS n
       FROM perfume.contact_companies WHERE archived_at IS NULL GROUP BY 1, 2, 3, 4, 5, 6, 7 ORDER BY n DESC`)).rows;
  const sum = (keep: (r: (typeof rows)[number]) => boolean) => rows.filter(keep).reduce((n, r) => n + r.n, 0);
  return {
    companies: sum(() => true),
    by_business_type: Object.fromEntries(BUSINESS_TYPES.map((t) => [t, sum((r) => r.business_type === t)])),
    no_business_type: { no_old_type: sum((r) => !r.business_type && !r.vendor_type && !r.customer_type), old_type_not_in_the_set: sum((r) => !r.business_type && Boolean(r.vendor_type || r.customer_type)) },
    old_types_disagree: sum((r) => r.disagree),
    never_offer: sum((r) => r.never_offer), brands_not_flagged: sum((r) => r.business_type === "brand" && !r.never_offer && !r.excepted),
    by_old_type: rows.filter((r) => r.vendor_type || r.customer_type).map(({ role, vendor_type, customer_type, business_type, n }) => ({ role, vendor_type, customer_type, business_type, n })),
  };
}
