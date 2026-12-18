/**
 * ROUND 180.6: the gates of the contacts import (Master Database, INEGI DENUE, leads upload; contacts.import.ts).
 *
 * 1. Our own value is never a counterparty's. (956) 725-5557 is the owner's own TIO line and came in through the Master Database as
 *    the main phone of AB Diversified (30024) and DJR Trading (30395). Every phone, e-mail, domain and website on an incoming record is
 *    put through gateOurOwnValue (contact-match.rules.ts) BEFORE the record is matched, so our number can neither be written onto a
 *    company nor join two strangers into one. Our identity is read from tenant configuration (perfume.settings rules.our_identity),
 *    never written here; while it is absent nothing is refused.
 * 2. A name that is only an e-mail TLD, a mail or platform host, or a generic word ("Ck", "Gmail", "Netsuite", "Company") is not a
 *    company: the import never creates one from it.
 */
import { getCountries } from "libphonenumber-js/max";
import { gateOurOwnValue, type OurIdentity, type QueueVerdict } from "./contact-match.rules.js";
import { FREE_MAIL, type FreeMailTest } from "./free-mail.js";
import type { ImportRecord } from "./contacts.import.js";

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }> };

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);

/** Tenant configuration: perfume.settings rules.our_identity = { phones: [], emails: [], domains: [] }. Absent -> empty, refuses nothing. */
export async function loadOurIdentity(c: Db): Promise<OurIdentity> {
  const row = (await c.query(`SELECT rules->'our_identity' AS ours FROM perfume.settings WHERE id = 1`)).rows[0] as { ours?: unknown } | undefined;
  const ours = (row?.ours ?? {}) as Record<string, unknown>;
  return { phones: list(ours.phones), emails: list(ours.emails), domains: list(ours.domains) };
}

const PASS: QueueVerdict = { decision: "applied", reason: "import value", rule: "import" };
/** True when the gate refuses the value as ours. */
export const isOursOnImport = (kind: string, value: unknown, ours: OurIdentity): boolean =>
  value != null && value !== "" && gateOurOwnValue(kind, value, ours, PASS).decision === "rejected";

export type OursRefused = { field: string; value: string };

/**
 * The record with every one of our own values taken out, and what was taken. A person whose e-mail is ours is us, not their contact:
 * the whole person is blanked (kept in place, so origins keep pointing at the right index) and the import skips a blank person.
 */
export function stripOurOwnValues(rec: ImportRecord, ours: OurIdentity): { rec: ImportRecord; refused: OursRefused[] } {
  const refused: OursRefused[] = [];
  const keep = (field: string, kind: string, value: string | null | undefined): string | null | undefined => {
    if (!isOursOnImport(kind, value, ours)) return value;
    refused.push({ field, value: String(value) });
    return null;
  };
  const co = rec.company;
  const company = {
    ...co,
    phone: keep("company.phone", "phone", co.phone),
    phone_intl: keep("company.phone_intl", "phone", co.phone_intl),
    whatsapp: keep("company.whatsapp", "phone", co.whatsapp),
    domain: keep("company.domain", "domain", co.domain),
    website: keep("company.website", "website", co.website),
  };
  const people = rec.people.map((p, i) => {
    if (p.email && isOursOnImport("email", p.email, ours)) {
      refused.push({ field: `people[${i}]`, value: p.email });
      return { ...p, name: null, title: null, email: null, other_emails: [], phones: [] };
    }
    const phones = (p.phones ?? []).filter((x) => keep(`people[${i}].phones`, "phone", x) != null);
    const other = (p.other_emails ?? []).filter((x) => keep(`people[${i}].other_emails`, "email", x) != null);
    return { ...p, phones, other_emails: other };
  });
  return { rec: refused.length ? { ...rec, company, people } : rec, refused };
}

// ------------------------------------------------------------------------------------------------ names that are not a company
/** Country-code TLDs (every ISO region libphonenumber knows, plus uk) and the generic TLDs an address ends in. */
const TLDS = new Set([...getCountries().map((c) => c.toLowerCase()), "uk", "com", "net", "org", "edu", "gov", "mil", "int", "info", "biz", "io", "co"]);
/** The first label of every free-mail domain: gmail, bluewin, singnet, tutanota ... */
const MAIL_HOSTS = new Set([...FREE_MAIL].map((d) => d.split(".")[0]!));
/** Platforms that send mail for a business, so their name reaches a "company" column from a From: line. */
export const PLATFORM_HOSTS: ReadonlySet<string> = new Set(["shopify", "myshopify", "netsuite", "mailchimp", "sendgrid", "hubspot", "zendesk", "salesforce", "squarespace", "wix",
  "godaddy", "secureserver", "amazonses", "constantcontact", "mailgun", "klaviyo", "googlegroups", "onmicrosoft", "office365"]);
/** Words that name nothing on their own. */
const GENERIC = new Set(["a", "an", "the", "and", "or", "of", "on", "in", "at", "to", "by", "for", "go", "my", "our", "your", "new", "all",
  "company", "companies", "inc", "llc", "ltd", "corp", "corporation", "business", "group", "mail", "email", "e", "web", "www", "online", "info", "contact",
  "sales", "office", "admin", "home", "user", "test", "unknown", "none", "na", "n", "null", "name", "customer", "client", "vendor", "supplier"]);

/** Why a would-be company name is not a company, or null when it may be one. Every word must be junk for the name to be refused. */
export function notACompanyName(name: unknown, free?: FreeMailTest): string | null {
  const words = String(name ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return "no name";
  const why = (w: string): string | null =>
    MAIL_HOSTS.has(w) || free?.(`${w}.com`) || free?.(`${w}.net`) ? "a mail host"
      : PLATFORM_HOSTS.has(w) ? "a mail platform"
        : TLDS.has(w) ? "an e-mail TLD"
          : GENERIC.has(w) ? "a generic word" : null;
  const reasons = words.map(why);
  if (reasons.some((r) => r === null)) return null;
  return `"${String(name).trim()}" is only ${[...new Set(reasons)].join(" / ")}, not a company`;
}
