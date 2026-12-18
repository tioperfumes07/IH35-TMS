/**
 * ROUND 180.7A — e-mail to company assignment audit (owner 2026-12-17: "verify once more emails, that you assigned the correct
 * companies, websites numbers, etc."). READ ONLY: it measures and lists, it never writes. Every live person's every address
 * (email and other_emails) at a live company gets one verdict:
 *   proven_own_domain       the address is on the company's own registrable domain (its website or domain field)
 *   free_mail               a free/ISP mailbox; the person is attached to the company anyway — evidence = how_started · found_in
 *   other_company_domain    the address is on a domain that is another live company's own website/domain: a mis-assignment
 *   sender_or_placeholder   a mail platform / sender service / placeholder domain (shopify.com, m-sender-sib.com, yourcompany.com)
 *   domain_mismatch         a business domain that no company owns, while this company records a different own domain
 *   domain_unconfirmed      a business domain that no company owns, and this company records no own domain to compare it to
 *   not_an_email            no readable domain
 * Company-level sections: names that are only a TLD / mail host / generic word (the 180.6 rule, notACompanyName), the same address
 * on people at two companies, one website/domain on two companies, one phone on two companies.
 */
import type pg from "pg";
import { domainOfEmail, phone10 } from "./contact-match.rules.js";
import { registrable } from "./drain-queue.service.js";
import { freemailNamed, isFreeMail, loadFreeMail, type FreeMailTest } from "./free-mail.js";
import { notACompanyName, PLATFORM_HOSTS } from "./import-gates.js";

export type AuditCompany = { id: string; code: number | null; name: string | null; website: string | null; domain: string | null;
  phones: string[] };
export type AuditPerson = { id: string; company_id: string; name: string | null; email: string | null; other_emails: string[] | null;
  how_started: string | null; found_in: string | null };

export type EmailVerdict = "proven_own_domain" | "free_mail" | "other_company_domain" | "sender_or_placeholder" | "domain_mismatch"
  | "domain_unconfirmed" | "not_an_email";
export type AuditSection = "email" | "junk_company_name" | "website_not_own" | "same_email_two_companies" | "shared_website" | "shared_phone";
export type AuditRow = { section: AuditSection; verdict: string; company_code: number | null; company: string | null; person: string | null;
  email: string | null; email_domain: string | null; company_domains: string; other_company_codes: string; other_companies: string;
  evidence: string; detail: string; company_id: string; person_id: string | null };

/** Services that send mail for a business, and placeholder domains: an address there says nothing about whose it is. */
const SENDERS = new Set([...PLATFORM_HOSTS, "ccsend", "sendinblue", "brevo", "m-sender-sib", "sib", "mcsv", "mcdlv", "rsgsv", "exacttarget", "sparkpostmail",
  "mandrillapp", "list-manage", "amazonaws", "schedulista", "calendly", "squareup", "paypal", "wixsite", "mailjet", "mailerlite", "intuit",
  "quickbooks", "docusign", "noreply", "no-reply", "bounce", "ebay", "amazon", "etsy", "faire", "alibaba", "aliexpress"]);
const PLACEHOLDERS = new Set(["yourcompany", "yourdomain", "example", "domain", "company", "test", "sample", "email", "mydomain", "website"]);
export const isSenderOrPlaceholder = (reg: string | null): string | null => {
  const label = (reg ?? "").split(".")[0] ?? "";
  return PLACEHOLDERS.has(label) ? "a placeholder domain" : SENDERS.has(label) ? "a mail platform / sender service" : null;
};

const codeOf = (c: AuditCompany | undefined): string => (c?.code != null ? String(c.code) : c?.id ?? "");
const addresses = (p: AuditPerson): string[] =>
  [...new Set([p.email, ...(p.other_emails ?? [])].map((e) => String(e ?? "").trim().toLowerCase()).filter(Boolean))];
const evidenceOf = (p: AuditPerson): string =>
  [p.how_started, p.found_in].map((x) => String(x ?? "").trim()).filter(Boolean).join(" · ") || "no recorded evidence";

/** Pure: every verdict and section row for the given live companies and people. */
export function auditEmailCompanies(companies: AuditCompany[], people: AuditPerson[], free: FreeMailTest = isFreeMail): AuditRow[] {
  const byId = new Map(companies.map((c) => [c.id, c]));
  const isFree = (host: string | null, reg: string | null) => free(host) || free(reg);
  // The domains each company owns (its website and its domain field), never a free mailbox or a sender service.
  const own = new Map<string, Set<string>>();
  const owners = new Map<string, Set<string>>();
  const badSite = new Map<string, { c: AuditCompany; why: string }>();
  for (const c of companies) {
    const set = new Set<string>();
    for (const v of [c.website, c.domain]) {
      const r = registrable(v);
      if (!r) continue;
      const bad = isSenderOrPlaceholder(r) ?? (isFree(r, r) ? "a free-mail domain" : null);
      if (!bad) { set.add(r); continue; }
      if (!badSite.has(`${c.id} ${r}`)) badSite.set(`${c.id} ${r}`, { c, why: `the company's ${v === c.website ? "website" : "domain"} ${r} is ${bad}, not its own` });
    }
    own.set(c.id, set);
    for (const r of set) owners.set(r, (owners.get(r) ?? new Set()).add(c.id));
  }
  const others = (reg: string, self: string) => [...(owners.get(reg) ?? [])].filter((id) => id !== self).map((id) => byId.get(id)!);
  const base = (c: AuditCompany) => ({ company_code: c.code, company: c.name, company_domains: [...(own.get(c.id) ?? [])].join("; "), company_id: c.id });
  const rows: AuditRow[] = [];

  const emailCompanies = new Map<string, Set<string>>();
  for (const p of people) {
    const c = byId.get(p.company_id);
    if (!c) continue;
    for (const email of addresses(p)) {
      emailCompanies.set(email, (emailCompanies.get(email) ?? new Set()).add(c.id));
      const host = domainOfEmail(email);
      const reg = host ? registrable(host) : null;
      const mine = own.get(c.id)!;
      let verdict: EmailVerdict;
      let other: AuditCompany[] = [];
      let detail = "";
      if (!host || !reg || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { verdict = "not_an_email"; detail = "no readable domain"; }
      else if (mine.has(reg)) {
        verdict = "proven_own_domain";
        other = others(reg, c.id);
        detail = other.length ? `the same domain is also the own domain of ${other.length} other compan${other.length === 1 ? "y" : "ies"}` : "";
      } else if (isSenderOrPlaceholder(reg)) { verdict = "sender_or_placeholder"; detail = `${reg} is ${isSenderOrPlaceholder(reg)}`; }
      else if (isFree(host, reg)) { verdict = "free_mail"; detail = mine.size ? "the company has an own domain, the person uses a free mailbox" : "the company records no own domain"; }
      else if ((other = others(reg, c.id)).length) { verdict = "other_company_domain"; detail = `${reg} is the own domain of another company in the book`; }
      else if (mine.size) { verdict = "domain_mismatch"; detail = `${reg} is not ${[...mine].join(" / ")} and no company owns it`; }
      else { verdict = "domain_unconfirmed"; detail = `${reg}: the company records no website or domain; no company owns it`; }
      rows.push({ section: "email", verdict, ...base(c), person: p.name, email, email_domain: reg ?? host,
        other_company_codes: other.map(codeOf).join("; "), other_companies: other.map((o) => o.name ?? "").join("; "),
        evidence: evidenceOf(p), detail, person_id: p.id });
    }
  }

  for (const c of companies) {
    const why = notACompanyName(c.name, free) ?? (freemailNamed(c.name, c.domain, free) ? `"${c.name}" is a free-mail address, not a company` : null);
    if (why) rows.push({ section: "junk_company_name", verdict: "not_a_company_name", ...base(c), person: null, email: null, email_domain: null,
      other_company_codes: "", other_companies: "", evidence: "", detail: why, person_id: null });
  }

  for (const { c, why } of badSite.values()) rows.push({ section: "website_not_own", verdict: "website_not_own", company_code: c.code, company: c.name,
    company_domains: [...(own.get(c.id) ?? [])].join("; "), company_id: c.id, person: null, email: null, email_domain: null, other_company_codes: "",
    other_companies: "", evidence: "", detail: why, person_id: null });

  const pairs = (section: AuditSection, verdict: string, key: string, ids: Set<string>, what: string) => {
    if (ids.size < 2) return;
    const cos = [...ids].map((id) => byId.get(id)!);
    for (const c of cos) {
      const o = cos.filter((x) => x.id !== c.id);
      rows.push({ section, verdict, ...base(c), person: null, email: section === "same_email_two_companies" ? key : null,
        email_domain: null, other_company_codes: o.map(codeOf).join("; "), other_companies: o.map((x) => x.name ?? "").join("; "),
        evidence: "", detail: `${what} ${key} is on ${ids.size} live companies`, person_id: null });
    }
  };
  for (const [email, ids] of emailCompanies) pairs("same_email_two_companies", "same_email_two_companies", email, ids, "the address");
  for (const [reg, ids] of owners) pairs("shared_website", "shared_website", reg, ids, "the website/domain");
  const phoneOwners = new Map<string, Set<string>>();
  for (const c of companies) for (const ph of c.phones) { const k = phone10(ph); if (k) phoneOwners.set(k, (phoneOwners.get(k) ?? new Set()).add(c.id)); }
  for (const [k, ids] of phoneOwners) pairs("shared_phone", "shared_phone", k, ids, "the number ending");
  return rows;
}

export type AuditCounts = { live_companies: number; live_people: number; people_with_email: number; addresses: number;
  by_verdict: Record<string, number>; people_by_verdict: Record<string, number>; free_mail_by_evidence: Record<string, number>;
  other_company_pairs: number; junk_company_names: number; website_not_own: number; same_email_two_companies: number; shared_website_domains: number;
  shared_phone_numbers: number };

export function countAudit(rows: AuditRow[], companies: number, people: AuditPerson[]): AuditCounts {
  const email = rows.filter((r) => r.section === "email");
  const tally = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
  // A person counts once, under the worst verdict among their addresses.
  const rank: EmailVerdict[] = ["other_company_domain", "sender_or_placeholder", "domain_mismatch", "domain_unconfirmed", "free_mail", "not_an_email", "proven_own_domain"];
  const worst = new Map<string, EmailVerdict>();
  for (const r of email) { const v = r.verdict as EmailVerdict; const w = worst.get(r.person_id!); if (!w || rank.indexOf(v) < rank.indexOf(w)) worst.set(r.person_id!, v); }
  const distinct = (s: AuditSection) => new Set(rows.filter((r) => r.section === s).map((r) => r.detail)).size;
  return {
    live_companies: companies, live_people: people.length, people_with_email: worst.size, addresses: email.length,
    by_verdict: tally(email.map((r) => r.verdict)), people_by_verdict: tally([...worst.values()]),
    free_mail_by_evidence: tally(email.filter((r) => r.verdict === "free_mail").map((r) => r.evidence)),
    other_company_pairs: email.filter((r) => r.verdict === "other_company_domain").length,
    junk_company_names: rows.filter((r) => r.section === "junk_company_name").length,
    website_not_own: new Set(rows.filter((r) => r.section === "website_not_own").map((r) => r.company_id)).size,
    same_email_two_companies: distinct("same_email_two_companies"), shared_website_domains: distinct("shared_website"),
    shared_phone_numbers: distinct("shared_phone"),
  };
}

const COLUMNS: Array<keyof AuditRow> = ["section", "verdict", "company_code", "company", "person", "email", "email_domain", "company_domains",
  "other_company_codes", "other_companies", "evidence", "detail", "company_id", "person_id"];
const cell = (v: unknown): string => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const auditCsv = (rows: AuditRow[]): string => [COLUMNS.join(","), ...rows.map((r) => COLUMNS.map((k) => cell(r[k])).join(","))].join("\n") + "\n";

/** Live companies (not archived, not merged away) and their live people, read as the caller (RLS applies). Nothing is written. */
export async function runEmailCompanyAudit(c: Pick<pg.PoolClient, "query">, opts: { full: boolean }) {
  await c.query("SET TRANSACTION READ ONLY"); // the database itself refuses any write from here on
  const companies = (await c.query<AuditCompany>(
    `SELECT id::text, contact_code AS code, name, website, domain,
            array_remove(ARRAY[phone, phone_intl, whatsapp] || coalesce(other_phones, '{}'), NULL) AS phones
       FROM perfume.contact_companies WHERE archived_at IS NULL AND merged_into_id IS NULL ORDER BY contact_code NULLS LAST, id`)).rows;
  const people = (await c.query<AuditPerson>(
    `SELECT p.id::text, p.company_id::text, p.name, p.email, p.other_emails, p.how_started, p.found_in
       FROM perfume.contact_people p JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND co.archived_at IS NULL AND co.merged_into_id IS NULL ORDER BY co.contact_code NULLS LAST, p.id`)).rows;
  const rows = auditEmailCompanies(companies, people, await loadFreeMail(c));
  const counts = countAudit(rows, companies.length, people);
  const order: AuditSection[] = ["email", "junk_company_name", "website_not_own", "same_email_two_companies", "shared_website", "shared_phone"];
  const listed = rows.filter((r) => r.section !== "email" || r.verdict !== "proven_own_domain")
    .sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section) || a.verdict.localeCompare(b.verdict) || (a.company_code ?? 0) - (b.company_code ?? 0));
  return { counts, rows: opts.full ? rows.sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section) || a.verdict.localeCompare(b.verdict) || (a.company_code ?? 0) - (b.company_code ?? 0)) : listed };
}
