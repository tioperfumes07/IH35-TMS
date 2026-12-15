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
 *
 * L.106.2 (CC-2 12-12-2026): (a) country from TLD when company has none; (b) coreName collapses dotted abbreviations "L.L.C." →
 * "LLC", "S.A. de C.V." → stripped; (c) chain match: any city OK when place is on the company domain; (d) website deep-read:
 * phone + address + named people from contact/about pages; (e) mail-dump signature enrichment: phone + title from the person's
 * own messages.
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
  phone?: string | null; website?: string | null; email?: string | null; note?: string; ms?: number };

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

/** L.106.2 (d): result of reading a company website — email, phone, street address, and named people. */
export interface WebsiteData {
  email: string | null;
  phone: string | null;
  address: string | null;
  people: Array<{ name: string; title: string }>;
}

const PHONE_RE = /(?:\+[\d\s\-.()]{7,18}|\(?\d{3}\)?[\s\-.]?\d{3}[\s\-.]?\d{4})/g;
// L.167: bounded — the open-ended [a-zA-Z\s]+ before the street word backtracked over a whole web page and blocked the server's event
// loop (live 12-12 23:12 UTC: health check timed out, instance restarted, every research batch answered 502 after 120–180 s).
const ADDR_RE = /\b\d{1,5}\s+[A-Z][a-zA-Z]{0,20}(?:\s[A-Za-z]{1,20}){0,4}\s(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Pl|Place|Ct|Court)\b[.,]?/;
/** L.167: the visible text of a page — no scripts, styles or tags — so phone/address patterns never read code, and stay small. */
export function pageText(html: string): string {
  return html.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]{0,2000}>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").slice(0, 100_000);
}
// schema.org Person markup: { "@type": "Person", "name": "...", "jobTitle": "..." }
const PERSON_JSON_RE = /"@type"\s*:\s*"Person"[^}]{0,300}"name"\s*:\s*"([^"]{2,60})"(?:[^}]{0,200}"jobTitle"\s*:\s*"([^"]{2,80})")?/gs;

export function pickPhone(html: string): string | null {
  const tels = [...html.matchAll(/href="tel:([^"]+)"/gi)].map((m) => m[1]!);
  if (tels.length) return tels[0]!.trim();
  const raw = pageText(html).match(PHONE_RE);
  return raw ? raw[0]!.trim() : null;
}

export function pickAddress(html: string): string | null {
  const m = pageText(html).match(ADDR_RE);
  if (m) return m[0].trim().replace(/\s+/g, " ");
  const itemprop = html.match(/itemprop="streetAddress"[^>]*>([^<]{5,80})</);
  if (itemprop) return itemprop[1]!.trim();
  return null;
}

export function pickPeople(html: string): Array<{ name: string; title: string }> {
  const out: Array<{ name: string; title: string }> = [];
  for (const m of html.matchAll(PERSON_JSON_RE)) {
    const name = m[1]?.trim(), title = m[2]?.trim() ?? "";
    if (name && name.split(" ").length >= 2) out.push({ name, title });
  }
  return out.slice(0, 5);
}

export async function readWebsite(website: string, fetchImpl: typeof fetch): Promise<WebsiteData> {
  const host = siteHost(website);
  const result: WebsiteData = { email: null, phone: null, address: null, people: [] };
  if (!host) return result;
  const origin = new URL(website).origin;
  const pages = ["", "/contact", "/contact-us", "/pages/contact", "/contacto", "/about", "/about-us"];
  // L.166: every page at once under ONE 10 s deadline (was one after another, 8 s each = up to 56 s per company → a batch of 5 ran past the
  // proxy timeout and the browser got "Failed to fetch"; live 12-12: 21 batches in a row, 0 written).
  const signal = AbortSignal.timeout(10_000);
  const htmls = await Promise.all(pages.map(async (path) => {
    try {
      const res = await fetchImpl(origin + path, { redirect: "follow", signal, headers: { "user-agent": "Mozilla/5.0 (TIO Perfumes contact lookup)" } });
      if (!res.ok || !(res.headers.get("content-type") ?? "").includes("html")) return null;
      return (await res.text()).slice(0, 600_000);
    } catch { return null; /* site down or slow */ }
  }));
  for (const html of htmls) {
    if (!html) continue;
    result.email ??= pickEmail(html, host);
    result.phone ??= pickPhone(html);
    result.address ??= pickAddress(html);
    if (!result.people.length) result.people = pickPeople(html);
  }
  return result;
}

async function readEmail(website: string, fetchImpl: typeof fetch): Promise<string | null> {
  return (await readWebsite(website, fetchImpl)).email;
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
    // (b) L.106.2: collapse dotted abbreviations before stripping punctuation \u2014 "L.L.C." \u2192 "llc", "S.A." \u2192 "sa"
    .replace(/(?<=[a-z])\.(?=[a-z])/g, "")
    .replace(/\([^)]*\)/g, " ").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").split(" ")
    .filter((w) => w && !CORE_DROP.has(w)).join(" ");
}

// (a) L.106.2: derive country + Google regionCode from a company's email/website domain TLD.
const TLD_COUNTRY: Record<string, { country: string; cc: string }> = {
  "co.uk": { country: "United Kingdom", cc: "gb" }, "uk": { country: "United Kingdom", cc: "gb" },
  "ae": { country: "United Arab Emirates", cc: "ae" },
  "mx": { country: "Mexico", cc: "mx" },
  "es": { country: "Spain", cc: "es" }, "fr": { country: "France", cc: "fr" },
  "it": { country: "Italy", cc: "it" }, "nl": { country: "Netherlands", cc: "nl" },
  "de": { country: "Germany", cc: "de" }, "hk": { country: "Hong Kong", cc: "hk" },
  "cn": { country: "China", cc: "cn" }, "pa": { country: "Panama", cc: "pa" },
  "ca": { country: "Canada", cc: "ca" }, "au": { country: "Australia", cc: "au" },
  "in": { country: "India", cc: "in" }, "br": { country: "Brazil", cc: "br" },
};
export function countryFromTld(domain: string): { country: string; cc: string } | null {
  const d = domain.toLowerCase().replace(/^www\./, "");
  const parts = d.split(".");
  // Try two-part TLD first (co.uk, com.mx\u2026)
  if (parts.length >= 3) {
    const two = parts.slice(-2).join(".");
    if (TLD_COUNTRY[two]) return TLD_COUNTRY[two]!;
  }
  const one = parts.at(-1) ?? "";
  return TLD_COUNTRY[one] ?? null;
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

/** L.106.2 (e): mail-dump record — one signature encounter from the owner's email archive. */
export interface MailDumpRec { emails: string[]; phone?: string | null; website?: string | null; evidence?: string | null; occurred_on?: string | null }

/**
 * L.106.2 (e): For each company, look up persons whose email matches a record in the mail dump. When found, write the person's
 * phone (from the signature) and evidence (message subject + date) as a contact_origins row.  Call OUTSIDE any transaction.
 */
export async function enrichFromMailDump(
  db: Db, uid: string, companyIds: string[],
  recs: MailDumpRec[],
): Promise<Array<{ email: string; phone: string | null; evidence: string }>> {
  if (!recs.length || !companyIds.length) return [];
  // Build lookup: email → first matching rec
  const byEmail = new Map<string, MailDumpRec>();
  for (const r of recs) for (const e of (r.emails ?? [])) if (e && !byEmail.has(e.toLowerCase())) byEmail.set(e.toLowerCase(), r);

  const out: Array<{ email: string; phone: string | null; evidence: string }> = [];
  const people = await db(async (c) => (await c.query<{ id: string; company_id: string; email: string; phones: string[] | null }>(
    `SELECT p.id::text, p.company_id::text, p.email, p.phones FROM perfume.contact_people p
      WHERE p.company_id = ANY($1::uuid[]) AND p.email IS NOT NULL AND p.archived_at IS NULL`, [companyIds])).rows);

  for (const person of people) {
    const rec = byEmail.get(person.email.toLowerCase());
    if (!rec) continue;
    const phone = rec.phone?.trim() || null;
    const evidence = rec.evidence ?? (rec.occurred_on ? `${rec.occurred_on} (signature)` : "signature");
    out.push({ email: person.email, phone, evidence });
    await db(async (c) => {
      // Write phone only when the person has none
      if (phone && !person.phones?.length) {
        // ROUND 171.3: a signature number is the person's DIRECT line — unless it is the company's own number (then the trigger
        // labels it 'company main'; a company number is never this person's).
        await c.query(
          `UPDATE perfume.contact_people SET phones = $2, updated_at = now(),
                  phone_labels = CASE WHEN perfume.phone_key10($3) = ANY (perfume.company_phone_keys(company_id)) OR length(coalesce(perfume.phone_key10($3), '')) < 10
                                      THEN phone_labels
                                      ELSE coalesce(phone_labels, '{}'::jsonb) || jsonb_build_object(perfume.phone_key10($3), jsonb_build_object('label', 'direct', 'source', 'signature', 'at', now())) END
            WHERE id = $1::uuid`, [person.id, [phone], phone]);
      }
      // Always write the contact_origins row (this is an authoritative signature source)
      await c.query(
        `INSERT INTO perfume.contact_origins (company_id, occurred_on, how, source, source_url, detail, created_by)
         VALUES ($1::uuid, $2::date, 'Mail signature', 'Mail dump', NULL, $3, $4::uuid)`,
        [person.company_id, rec.occurred_on ?? "today", `${evidence} · ${person.email}${phone ? ` · phone ${phone}` : ""}`, uid]);
    });
  }
  return out;
}

/** Looks up the given companies (or the next batch with no email or phone) and fills what Google and their own website give. */
/** `db` runs one short database step — Google and the websites are read BETWEEN steps, never while a transaction is open. */
export type Db = <T>(fn: (c: Q) => Promise<T>) => Promise<T>;

export const ENRICH_BUDGET_MS = 40_000;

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
  // L.166: 5 companies at a time, and no new lookup starts after 40 s — the request always answers before the proxy timeout.
  // A company not reached this time has no "Contact info lookup" origin yet, so the next batch picks it up.
  const out: EnrichOutcome[] = [];
  const started = Date.now();
  let next = 0;
  const worker = async () => {
    while (next < cos.length && Date.now() - started < ENRICH_BUDGET_MS) {
      const co = cos[next++]!;
      const t = Date.now();
      try { out.push(await lookupOne(db, uid, co, search, fetchImpl)); }
      catch (e) { out.push({ id: co.id, name: co.name, result: "error", note: String((e as Error).message).slice(0, 200) }); }
      const last = out[out.length - 1]; if (last) last.ms = Date.now() - t;
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, cos.length) }, worker));
  const tally = { looked_up: out.length, phone: 0, website: 0, email: 0, no_match: 0, nothing: 0, error: 0 };
  for (const o of out) {
    if (o.phone) tally.phone++; if (o.website) tally.website++; if (o.email) tally.email++;
    if (o.result === "no_match") tally.no_match++; if (o.result === "nothing") tally.nothing++; if (o.result === "error") tally.error++;
  }
  return { ...tally, remaining: await db((c) => unreachableCounts(c)), rows: out };
}

async function lookupOne(db: Db, uid: string, co: Co, search: typeof searchText, fetchImpl: typeof fetch): Promise<EnrichOutcome> {
  if (nameIsMailProvider(co.name)) {
    return { id: co.id, name: co.name, result: "nothing", note: "name is an email provider, not a company" } as EnrichOutcome;
  }
  // (a) L.106.2: derive country from TLD when the company has none
  const dom0 = (co.domain ?? "").replace(/^www\./, "");
  const tldInfo = (!co.country && dom0 && !isFreeMail(dom0) && !senderDomain(dom0)) ? countryFromTld(dom0) : null;
  const effectiveCountry = co.country ?? tldInfo?.country ?? null;
  const cc = countryCode(effectiveCountry);
  const regionCode = tldInfo?.cc ?? (cc === "MX" ? "mx" : cc === "US" ? "us" : undefined);
  const where = co.address ?? [co.city, co.state, cc === "MX" ? "México" : cc === "US" ? "USA" : effectiveCountry].filter(Boolean).join(", ");
  const query = where ? `${co.name} ${where}` : (tldInfo ? `${co.name} ${tldInfo.country}` : co.name);
  const page = await search(query, { maxResults: 5, regionCode });
  // Only this company: the same name key, and the same city when we have one (Google's first hit for a common name can be another store).
  const keys = page.rows.length
    ? await db(async (c) => (await c.query<{ k: string }>(`SELECT perfume.name_key(x) AS k FROM unnest($1::text[]) WITH ORDINALITY AS t(x, n) ORDER BY n`,
        [page.rows.map((r) => r.name)])).rows.map((r) => r.k))
    : [];
  const log = (c: Q, detail: string, url: string | null) => c.query(
    `INSERT INTO perfume.contact_origins (company_id, occurred_on, how, source, source_url, detail, created_by)
     VALUES ($1::uuid, (now() AT TIME ZONE 'America/Chicago')::date, 'Contact info lookup', 'Google Places', $2, $3, $4::uuid)`, [co.id, url, detail, uid]);
  // L.155: the company's own email domain is the strongest sign — a Google place whose website is on that domain is this company.
  const dom = dom0 && !isFreeMail(dom0) && !senderDomain(dom0) ? dom0 : "";
  const onDomain = (r: ProspectRow) => placeOnDomain(r.website ?? null, dom);
  let hit = page.rows.find((r, i) => r.business_status !== "CLOSED_PERMANENTLY" && (onDomain(r) || sameCompany(co, r, keys[i] ?? null)));
  if (!hit && dom) {
    const byDomain = await search(dom, { maxResults: 5 });
    hit = byDomain.rows.find((r) => r.business_status !== "CLOSED_PERMANENTLY" && onDomain(r));
  }
  if (!hit && dom && domainFitsName(dom, co.name)) {
    // (c)+(d) L.106.2: Google has no place for this company (or it's a chain) — the website IS the company's own domain.
    // Deep-read it for phone, address, people (not just email).
    const siteUrl = `https://${dom}`;
    const web = await readWebsite(siteUrl, fetchImpl);
    return db(async (c) => {
      const tldCountry = tldInfo?.country ?? null;
      await c.query(
        `UPDATE perfume.contact_companies SET
            website = coalesce(nullif(website, ''), $2),
            phone = coalesce(nullif(phone, ''), $3),
            phone_intl = coalesce(nullif(phone_intl, ''), $3),
            address = coalesce(address, $4),
            country = CASE WHEN country IS NULL AND $5::text IS NOT NULL THEN $5 ELSE country END,
            updated_at = now()
          WHERE id = $1::uuid`,
        [co.id, siteUrl, web.phone, web.address, tldCountry]);
      let email = web.email;
      let emailNote = "";
      if (email) {
        const taken = (await c.query<{ name: string }>(`SELECT co2.name FROM perfume.contact_people p JOIN perfume.contact_companies co2 ON co2.id = p.company_id WHERE p.email = $1 AND p.archived_at IS NULL LIMIT 1`, [email])).rows[0];
        if (taken) { emailNote = ` · ${email} already on ${taken.name}`; email = null; }
        else await c.query(`INSERT INTO perfume.contact_people (company_id, email, found_in, how_started, created_by) VALUES ($1::uuid, $2, 'website', 'Contact info lookup', $3::uuid)`, [co.id, email, uid]);
      }
      // (d) named people from schema.org markup
      for (const p of web.people) {
        const dup = (await c.query(`SELECT 1 FROM perfume.contact_people WHERE company_id = $1::uuid AND lower(name) = lower($2) AND archived_at IS NULL LIMIT 1`, [co.id, p.name])).rowCount ?? 0;
        if (!dup) await c.query(`INSERT INTO perfume.contact_people (company_id, name, title, found_in, how_started, created_by) VALUES ($1::uuid, $2, $3, 'website', 'Contact info lookup', $4::uuid) ON CONFLICT DO NOTHING`, [co.id, p.name, p.title || null, uid]);
      }
      const got = [siteUrl && `website ${siteUrl}`, web.phone && `phone ${web.phone}`, web.address && `address`, email && `email ${email}`, tldCountry && `country ${tldCountry}`].filter(Boolean).join(" · ");
      await log(c, `Google search "${query}" and "${dom}": no place · website ${siteUrl} read: ${got || "no data"}${emailNote}`, null);
      return { id: co.id, name: co.name, result: web.phone ? "phone" : web.email ? "email" : "website", website: siteUrl, phone: web.phone, email: web.email ?? undefined, note: emailNote || undefined } as EnrichOutcome;
    });
  }
  if (!hit) {
    await db((c) => log(c, `Google search "${query}": ${page.rows.length} results, none is this company`, null));
    return { id: co.id, name: co.name, result: "no_match", note: page.rows[0]?.name ? `closest: ${page.rows[0].name}` : "no results" };
  }
  const place = { ...hit, website: cleanWebsite(hit.website) };
  // (d) L.106.2: deep-read the website (phone + address + people + email)
  const web = place.website ? await readWebsite(place.website, fetchImpl) : null;
  return db(async (c) => {
    // The place may already belong to another company in the list (a duplicate) — then fill the contact info but leave place_id.
    const owned = ((await c.query(`SELECT 1 FROM perfume.contact_companies WHERE google_place_id = $1 AND id <> $2::uuid`, [place.place_id, co.id])).rowCount ?? 0) > 0;
    // Prefer Google's phone; fall back to website-scraped phone
    const phone = place.phone ?? web?.phone ?? null;
    const phoneIntl = place.phone_intl ?? web?.phone ?? null;
    // Address from Google first, then website if Google has none
    const address = place.address ?? web?.address ?? null;
    await c.query(
      `UPDATE perfume.contact_companies SET
          google_place_id = CASE WHEN $13 THEN google_place_id ELSE coalesce(google_place_id, $2) END,
          -- The address block comes from one place (owner 2026-11-28 16:40 CT "correctly"): with no street address on file, Google's
          -- street, city, state, ZIP and country go in together; with one on file, nothing of the block is touched.
          address = coalesce(address, $3),
          city = CASE WHEN address IS NULL AND $3::text IS NOT NULL THEN $4 ELSE city END,
          state = CASE WHEN address IS NULL AND $3::text IS NOT NULL THEN $5 ELSE state END,
          zip = CASE WHEN address IS NULL AND $3::text IS NOT NULL THEN $6 ELSE zip END,
          country = CASE WHEN address IS NULL AND $3::text IS NOT NULL THEN coalesce($7, country) ELSE coalesce(country, $7) END,
          phone = coalesce(nullif(phone, ''), $8), phone_intl = coalesce(nullif(phone_intl, ''), $9),
          website = coalesce(nullif(website, ''), $10), maps_uri = coalesce(maps_uri, $11), google_business_status = $12,
          google_fetched_at = now(), updated_at = now()
        WHERE id = $1::uuid`,
      [co.id, place.place_id, address, place.city, place.state, place.zip, place.country ?? tldInfo?.country ?? null,
        phone, phoneIntl, place.website, place.maps_uri, place.business_status, owned]);
    let email = web?.email ?? null;
    let emailNote = "";
    if (email) {
      const taken = (await c.query<{ name: string }>(
        `SELECT co2.name FROM perfume.contact_people p JOIN perfume.contact_companies co2 ON co2.id = p.company_id
          WHERE p.email = $1 AND p.archived_at IS NULL LIMIT 1`, [email])).rows[0];
      if (taken) { emailNote = ` · ${email} already on ${taken.name} (same company twice?)`; email = null; }
      else await c.query(
        `INSERT INTO perfume.contact_people (company_id, email, found_in, how_started, created_by) VALUES ($1::uuid, $2, 'website', 'Contact info lookup', $3::uuid)`,
        [co.id, email, uid]);
    }
    // (d) named people from schema.org markup on the website
    for (const p of (web?.people ?? [])) {
      const dup = (await c.query(`SELECT 1 FROM perfume.contact_people WHERE company_id = $1::uuid AND lower(name) = lower($2) AND archived_at IS NULL LIMIT 1`, [co.id, p.name])).rowCount ?? 0;
      if (!dup) await c.query(`INSERT INTO perfume.contact_people (company_id, name, title, found_in, how_started, created_by) VALUES ($1::uuid, $2, $3, 'website', 'Contact info lookup', $4::uuid) ON CONFLICT DO NOTHING`, [co.id, p.name, p.title || null, uid]);
    }
    const got = [phone && `phone ${phone}`, place.website && `website ${place.website}`, email && `email ${email}`].filter(Boolean).join(" · ");
    await log(c, `Google "${place.name}" ${place.address ?? ""}: ${got || "found, but no phone, website or email listed"}${owned ? " · same Google place as another company in the list" : ""}${emailNote}`, place.maps_uri);
    return { id: co.id, name: co.name, result: email ? "email" : phone ? "phone" : place.website ? "website" : "nothing",
      phone, website: place.website, email, note: emailNote || undefined } as EnrichOutcome;
  });
}
