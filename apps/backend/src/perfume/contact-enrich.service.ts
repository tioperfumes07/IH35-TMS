/**
 * PERFUME — find the contact info a lead is missing (owner 2026-11-28 14:24–14:26 CT: "i click on a and a beauty supply, you have
 * it as a lead, but there is no company email or phone … research in google linkedin etc you will find there … the contacts for
 * all those leads").
 * For each company with no phone and no email: one Google Places text search on its own name + address (or city / state / country).
 * Only a result that IS this company is used — same name key (perfume.name_key: no accents, punctuation or Inc. / LLC tail) and,
 * when we know the city, the same city. Its phone, website, Maps link and address fill BLANKS on this company only (never
 * overwrite, never create a new company). When Google gives a website, the home page and its /contact page are read for an
 * email address on the company's own domain (or a plain info@ / sales@ style address); that email becomes a person on the
 * company, found_in 'website'. Each company that got anything gets a contact_origins row saying where it came from.
 * LinkedIn has no lookup we may call, so it is not searched; a company still missing everything after this stays listed with
 * "No email or phone" for the owner.
 */
import type pg from "pg";
import { z } from "zod";
import { searchText, type ProspectRow } from "./google-prospects.js";
import { isFreeMail } from "./free-mail.js";

type Q = Pick<pg.PoolClient, "query">;

export const findContactInfoSchema = z.object({
  /** The companies to look up; empty = the next `limit` companies with no email or phone that were not looked up in the last 30 days. */
  ids: z.array(z.string().uuid()).max(50).optional(),
  limit: z.number().int().min(1).max(25).default(10),
  /** Look up again every company not looked up since this moment (a run passes its own start, so a fixed matcher can re-check). */
  since: z.string().datetime({ offset: true }).optional(),
  /** Owner 2026-11-28 16:40 CT "or get the addresses for vendors in google": the vendors (and vendor + customer) with no street
   *  address on file, instead of the companies with no email or phone. */
  missing: z.enum(["contact", "vendor_address", "details"]).default("contact"),
});

export type EnrichOutcome = { id: string; name: string; result: "phone" | "website" | "email" | "nothing" | "no_match" | "error";
  phone?: string | null; website?: string | null; email?: string | null; note?: string };

const NO_REACH = `coalesce(co.phone, '') = '' AND coalesce(co.phone_intl, '') = ''
  AND NOT EXISTS (SELECT 1 FROM perfume.contact_people p WHERE p.company_id = co.id AND p.archived_at IS NULL
                   AND (p.email IS NOT NULL OR cardinality(coalesce(p.phones, '{}'::text[])) > 0))`;

/** How many companies still have no email or phone, and how many of them were already looked up. */
export async function unreachableCounts(c: Q) {
  const r = (await c.query<{ total: number; looked_up: number }>(
    `SELECT count(*)::int AS total,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.contact_origins o WHERE o.company_id = co.id AND o.how = 'Contact info lookup'))::int AS looked_up
       FROM perfume.contact_companies co WHERE co.archived_at IS NULL AND co.merged_into_id IS NULL AND ${NO_REACH}`)).rows[0]!;
  return r;
}

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const GENERIC = /^(info|sales|ventas|contact|contacto|hello|hola|office|orders|pedidos|admin|support|customerservice|service|wholesale|mayoreo)@/;
const BAD = /\.(png|jpe?g|gif|webp|svg)$|@(example|sentry|wixpress|domain|email)\.|^(noreply|no-reply|donotreply)@/;

/** The site's host without www. — only a public http(s) name (never an IP or localhost). */
export function siteHost(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    const h = u.hostname.toLowerCase();
    if (h === "localhost" || /^[\d.]+$/.test(h) || h.includes(":") || !h.includes(".")) return null;
    return h.replace(/^www\./, "");
  } catch { return null; }
}

/** The best email on a page: one on the company's own domain first (a generic box before a person's), else a generic box elsewhere. */
export function pickEmail(html: string, host: string): string | null {
  const found = [...new Set((html.match(EMAIL_RE) ?? []).map((e) => e.toLowerCase().replace(/^mailto:/, "")))].filter((e) => !BAD.test(e));
  const root = host.split(".").slice(-2).join(".");
  const own = found.filter((e) => e.split("@")[1]!.endsWith(root));
  return own.find((e) => GENERIC.test(e)) ?? own[0] ?? found.find((e) => GENERIC.test(e)) ?? null;
}

async function readEmail(website: string, fetchImpl: typeof fetch): Promise<string | null> {
  const host = siteHost(website);
  if (!host) return null;
  const origin = new URL(website).origin;
  for (const path of ["", "/contact", "/contact-us", "/pages/contact", "/contacto"]) {
    try {
      const res = await fetchImpl(origin + path, { redirect: "follow", signal: AbortSignal.timeout(8000), headers: { "user-agent": "Mozilla/5.0 (TIO Perfumes contact lookup)" } });
      if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) continue;
      const e = pickEmail((await res.text()).slice(0, 600_000), host);
      if (e) return e;
    } catch { /* site down or slow — try the next page */ }
  }
  return null;
}

/** L.155: is this website on the company's own email domain (sheralven.com ↔ https://www.sheralven.com/contact)? Free mail never counts. */
/** Bulk-mail / sending-service domains — an email sent through them carries THEIR domain, not the company's (live 12-12: French Perfumes
 *  Int'l on ccsend.com = Constant Contact). Never a company website. */
const SENDER_DOMAINS = /(^|\.)(ccsend\.com|constantcontact\.com|mailchimp\.com|mcsv\.net|mcdlv\.net|list-manage\.com|rsgsv\.net|sendgrid\.(net|com)|amazonses\.com|mailgun\.(org|net)|sparkpostmail\.com|exacttarget\.com|hubspot(email)?\.(com|net)|hs-email\.net|klaviyo(mail)?\.com|sendinblue\.com|brevo\.com|mailjet\.com|zohocorp\.com|salesforce\.com|force\.com|cmail\d*\.com|createsend\.com|emarsys\.net|bounce\.[a-z.]+)$/i;
export function senderDomain(domain: string | null): boolean { return SENDER_DOMAINS.test((domain ?? "").toLowerCase()); }
/** The domain plausibly IS this company's (its root shares 4+ letters with the company's name, either way). */
export function domainFitsName(domain: string, name: string): boolean {
  const root = domain.toLowerCase().replace(/^www\./, "").split(".")[0]!.replace(/[^a-z0-9]/g, "");
  const core = coreName(name).replace(/[^a-z0-9]/g, "");
  if (root.length < 4 || core.length < 4) return false;
  for (let i = 0; i + 4 <= root.length; i++) if (core.includes(root.slice(i, i + 4))) return true;
  return false;
}
/** L.162: a website is stored without tracking tags (utm_*, gclid, fbclid …) — "https://x.com/?utm_source=google" → "https://x.com/". */
export function cleanWebsite(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|gclid$|fbclid$|msclkid$|y_source$|ref$)/i.test(k)) u.searchParams.delete(k);
    return u.toString().replace(/\?$/, "");
  } catch { return url; }
}

/** L.162: a "company" named after an email provider (Yahoo, Gmail, Hotmail …) came from a free-mail address — never researched as a business. */
export function nameIsMailProvider(name: string): boolean {
  const k = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return !!k && ["com", "es", "com.mx", "net"].some((t) => isFreeMail(`${k}.${t}`));
}

export function placeOnDomain(website: string | null, domain: string | null): boolean {
  const d = (domain ?? "").toLowerCase().replace(/^www\./, "");
  if (senderDomain(d)) return false;
  const h = siteHost(website);
  return !!d && !!h && !isFreeMail(d) && (h === d || h.endsWith("." + d));
}

/** "United States" / "USA" / "US" → US; "México" / "Mexico" / "MX" → MX; anything else as written. */
export function countryCode(country: string | null): string | null {
  const x = (country ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!x) return null;
  if (["us", "usa", "united states", "united states of america", "estados unidos"].includes(x)) return "US";
  if (["mx", "mexico"].includes(x)) return "MX";
  return country;
}

/**
 * Is this Google result the same company? The name key must be the same, or one must be the other plus words (perfume.name_key
 * already drops Inc. / LLC / punctuation). Then the place must agree, because one name can be a different store in another city:
 *  - our street number + street word is in Google's address, or
 *  - our city is in Google's address / Google's city is in ours, or
 *  - (exact name only) the city we have is not a real city — research files wrote "US", "Newark port", "New York (Hauppauge) /
 *    Newark port" — or there is none, and the country does not disagree.
 */
/**
 * The name reduced to what identifies the business: words in parentheses ("(distributor)"), legal tails anywhere (FZE, S.A., SAC,
 * Ltd, Pte, AG, BV, Srl, GmbH, Co, Corp …) and small words (de, the, of, y, and) taken out, accents folded. "Atralia Perfumes FZE"
 * = "ATRALIA PERFUMES"; "Pernod Ricard de México" = "Pernod Ricard Mexico"; "B&S Group (distributor)" = "B&S Group".
 */
export function coreName(name: string | null): string {
  return (name ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\([^)]*\)/g, " ").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").split(" ")
    .filter((w) => w && !CORE_DROP.has(w)).join(" ");
}
const CORE_DROP = new Set(["the", "de", "del", "la", "las", "los", "el", "of", "y", "and", "e", "inc", "incorporated", "llc", "ltd", "limited",
  "co", "corp", "corporation", "company", "cia", "sa", "sac", "sas", "srl", "sl", "spa", "bv", "nv", "ag", "gmbh", "pte", "pty", "plc",
  "fze", "fzc", "fzco", "fz", "dmcc", "cv", "rl", "s", "c", "v", "lp", "llp", "pc"]);

export function sameCompany(co: { name: string; name_key: string | null; city: string | null; country: string | null; address?: string | null }, r: ProspectRow, key: string | null): boolean {
  if (!key || !co.name_key || key.length < 3) return false;
  const ours = countryCode(co.country), theirs = countryCode(r.country);
  if (ours && theirs && ours !== theirs) return false;
  const core = coreName(co.name), theirCore = coreName(r.name);
  const exact = key === co.name_key || (core.length >= 3 && core === theirCore);
  if (!exact && !(key.startsWith(co.name_key + " ") || co.name_key.startsWith(key + " ")
    || (core.length >= 3 && theirCore.length >= 3 && (theirCore.startsWith(core + " ") || core.startsWith(theirCore + " "))))) return false;
  const gAddr = `${r.address ?? ""} ${r.city ?? ""}`.toLowerCase();
  const street = (co.address ?? "").toLowerCase().match(/^\s*(\d+[a-z]?)\s+([a-z0-9]+)/);
  if (street && gAddr.includes(street[1]!) && gAddr.includes(street[2]!)) return true;
  const city = (co.city ?? "").trim().toLowerCase();
  if (city && r.city && (city.includes(r.city.toLowerCase()) || gAddr.includes(city))) return true;
  const realCity = city.length >= 3 && !/[/()]|\bport\b|\barea\b|^(us|usa|united states|mx|mexico|méxico)$/.test(city);
  return exact && !realCity && !street;
}

type Co = { id: string; name: string; address: string | null; city: string | null; state: string | null; country: string | null; name_key: string | null;
  domain?: string | null };
/** L.155 (owner 12-12-2026 14:51 CT "if you already have the company, the domain … you did not get company info and research, the telephone
 *  numbers, website etc. i had asked you to do this for all"): every real company (not an email-named record, not an individual) still
 *  missing its phone, website or street address — those with a business domain first. */
const MISSING_DETAILS = `co.name NOT LIKE '%@%' AND NOT coalesce(co.is_individual, false)
  AND (coalesce(co.phone, '') = '' OR coalesce(co.website, '') = '' OR co.address IS NULL)`;

/** Looks up the given companies (or the next batch with no email or phone) and fills what Google and their own website give. */
/** `db` runs one short database step — Google and the websites are read BETWEEN steps, never while a transaction is open. */
export type Db = <T>(fn: (c: Q) => Promise<T>) => Promise<T>;

export async function findContactInfo(db: Db, uid: string, input: z.input<typeof findContactInfoSchema>,
  deps: { search?: typeof searchText; fetchImpl?: typeof fetch } = {}) {
  const search = deps.search ?? searchText;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const cos = await db(async (c) => (await c.query<Co>(input.ids?.length
    ? `SELECT co.id::text, co.name, co.address, co.city, co.state, co.country, co.name_key, lower(co.domain) AS domain FROM perfume.contact_companies co
        WHERE co.id = ANY($1::uuid[]) AND co.archived_at IS NULL AND co.merged_into_id IS NULL`
    : `SELECT co.id::text, co.name, co.address, co.city, co.state, co.country, co.name_key, lower(co.domain) AS domain FROM perfume.contact_companies co
        WHERE co.archived_at IS NULL AND co.merged_into_id IS NULL
          AND ${(input.missing ?? "contact") === "vendor_address" ? `co.address IS NULL AND co.role IN ('vendor', 'both') AND co.name NOT LIKE '%@%'`
            : input.missing === "details" ? MISSING_DETAILS : NO_REACH}
          AND NOT EXISTS (SELECT 1 FROM perfume.contact_origins o WHERE o.company_id = co.id AND o.how = 'Contact info lookup'
                           AND o.created_at > coalesce($2::timestamptz, now() - interval '30 days'))
        ORDER BY ${input.missing === "details" ? "(co.domain IS NULL), (co.approved_at IS NULL), " : ""}co.created_at, co.id LIMIT $1`, input.ids?.length ? [input.ids] : [input.limit ?? 10, input.since ?? null])).rows);
  const out: EnrichOutcome[] = [];
  for (const co of cos) {
    try { out.push(await lookupOne(db, uid, co, search, fetchImpl)); }
    catch (e) { out.push({ id: co.id, name: co.name, result: "error", note: String((e as Error).message).slice(0, 200) }); }
  }
  const tally = { looked_up: out.length, phone: 0, website: 0, email: 0, no_match: 0, nothing: 0, error: 0 };
  for (const o of out) {
    if (o.phone) tally.phone++; if (o.website) tally.website++; if (o.email) tally.email++;
    if (o.result === "no_match") tally.no_match++; if (o.result === "nothing") tally.nothing++; if (o.result === "error") tally.error++;
  }
  return { ...tally, remaining: await db((c) => unreachableCounts(c)), rows: out };
}

async function lookupOne(db: Db, uid: string, co: Co, search: typeof searchText, fetchImpl: typeof fetch): Promise<EnrichOutcome> {
  const cc = countryCode(co.country);
  if (nameIsMailProvider(co.name)) {
    return { id: co.id, name: co.name, result: "nothing", note: "name is an email provider, not a company" } as EnrichOutcome;
  }
  const where = co.address ?? [co.city, co.state, cc === "MX" ? "México" : cc === "US" ? "USA" : co.country].filter(Boolean).join(", ");
  const query = where ? `${co.name} ${where}` : co.name;
  const page = await search(query, { maxResults: 5, regionCode: cc === "MX" ? "mx" : cc === "US" ? "us" : undefined });
  // Only this company: the same name key, and the same city when we have one (Google's first hit for a common name can be another store).
  const keys = page.rows.length
    ? await db(async (c) => (await c.query<{ k: string }>(`SELECT perfume.name_key(x) AS k FROM unnest($1::text[]) WITH ORDINALITY AS t(x, n) ORDER BY n`,
        [page.rows.map((r) => r.name)])).rows.map((r) => r.k))
    : [];
  const log = (c: Q, detail: string, url: string | null) => c.query(
    `INSERT INTO perfume.contact_origins (company_id, occurred_on, how, source, source_url, detail, created_by)
     VALUES ($1::uuid, (now() AT TIME ZONE 'America/Chicago')::date, 'Contact info lookup', 'Google Places', $2, $3, $4::uuid)`, [co.id, url, detail, uid]);
  // L.155: the company's own email domain is the strongest sign — a Google place whose website is on that domain is this company.
  const dom0 = (co.domain ?? "").replace(/^www\./, "");
  const dom = dom0 && !isFreeMail(dom0) && !senderDomain(dom0) ? dom0 : "";
  const onDomain = (r: ProspectRow) => placeOnDomain(r.website ?? null, dom);
  let hit = page.rows.find((r, i) => r.business_status !== "CLOSED_PERMANENTLY" && (onDomain(r) || sameCompany(co, r, keys[i] ?? null)));
  if (!hit && dom) {
    const byDomain = await search(dom, { maxResults: 5 });
    hit = byDomain.rows.find((r) => r.business_status !== "CLOSED_PERMANENTLY" && onDomain(r));
  }
  if (!hit && dom && domainFitsName(dom, co.name)) {
    // Google has no place for it: the website is still the company's own domain — written, and said so in its history.
    return db(async (c) => {
      await c.query(`UPDATE perfume.contact_companies SET website = coalesce(nullif(website, ''), $2), updated_at = now() WHERE id = $1::uuid`, [co.id, `https://${dom}`]);
      await log(c, `Google search "${query}" and "${dom}": no place for this company · website set from its email domain: https://${dom}`, null);
      return { id: co.id, name: co.name, result: "website", website: `https://${dom}`, note: "website from the email domain (no Google place)" } as EnrichOutcome;
    });
  }
  if (!hit) {
    await db((c) => log(c, `Google search "${query}": ${page.rows.length} results, none is this company`, null));
    return { id: co.id, name: co.name, result: "no_match", note: page.rows[0]?.name ? `closest: ${page.rows[0].name}` : "no results" };
  }
  const place = { ...hit, website: cleanWebsite(hit.website) };
  const found = place.website ? await readEmail(place.website, fetchImpl) : null;
  return db(async (c) => {
    // The place may already belong to another company in the list (a duplicate) — then fill the contact info but leave place_id.
    const owned = ((await c.query(`SELECT 1 FROM perfume.contact_companies WHERE google_place_id = $1 AND id <> $2::uuid`, [place.place_id, co.id])).rowCount ?? 0) > 0;
    await c.query(
      `UPDATE perfume.contact_companies SET
          google_place_id = CASE WHEN $13 THEN google_place_id ELSE coalesce(google_place_id, $2) END,
          -- The address block comes from one place (owner 2026-11-28 16:40 CT "correctly"): with no street address on file, Google's
          -- street, city, state, ZIP and country go in together; with one on file, nothing of the block is touched.
          address = coalesce(address, $3),
          city = CASE WHEN address IS NULL AND $3::text IS NOT NULL THEN $4 ELSE city END,
          state = CASE WHEN address IS NULL AND $3::text IS NOT NULL THEN $5 ELSE state END,
          zip = CASE WHEN address IS NULL AND $3::text IS NOT NULL THEN $6 ELSE zip END,
          country = CASE WHEN address IS NULL AND $3::text IS NOT NULL THEN coalesce($7, country) ELSE coalesce(country, $7) END, phone = coalesce(nullif(phone, ''), $8), phone_intl = coalesce(nullif(phone_intl, ''), $9),
          website = coalesce(nullif(website, ''), $10), maps_uri = coalesce(maps_uri, $11), google_business_status = $12,
          google_fetched_at = now(), updated_at = now()
        WHERE id = $1::uuid`,
      [co.id, place.place_id, place.address, place.city, place.state, place.zip, place.country, place.phone, place.phone_intl, place.website, place.maps_uri,
        place.business_status, owned]);
    let email = found;
    let emailNote = "";
    if (email) {
      const taken = (await c.query<{ name: string }>(
        `SELECT co.name FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
          WHERE p.email = $1 AND p.archived_at IS NULL LIMIT 1`, [email])).rows[0];
      if (taken) { emailNote = ` · ${email} already on ${taken.name} (same company twice?)`; email = null; }
      else await c.query(
        `INSERT INTO perfume.contact_people (company_id, email, found_in, how_started, created_by) VALUES ($1::uuid, $2, 'website', 'Contact info lookup', $3::uuid)`,
        [co.id, email, uid]);
    }
    const got = [place.phone && `phone ${place.phone}`, place.website && `website ${place.website}`, email && `email ${email}`].filter(Boolean).join(" · ");
    await log(c, `Google "${place.name}" ${place.address ?? ""}: ${got || "found, but no phone, website or email listed"}${owned ? " · same Google place as another company in the list" : ""}${emailNote}`, place.maps_uri);
    return { id: co.id, name: co.name, result: email ? "email" : place.phone ? "phone" : place.website ? "website" : "nothing",
      phone: place.phone, website: place.website, email, note: emailNote || undefined } as EnrichOutcome;
  });
}
