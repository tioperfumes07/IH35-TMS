#!/usr/bin/env node
/**
 * verify-no-freemail-company-minted — ROUND 178.1 (owner 12-16-2026 06:08 CT: "it is impossible for all those leaked emails to be
 * linked to a company, you probably created the email as a company. this is wrong").
 *
 * ROOT CAUSE: apps/backend/src/perfume/leads.service.ts companyNameFor() (since #29869) — a row with no company and a freemail
 * address fell through to `person ?? email` and was minted as a contact_company named after the address. 465 such rows were
 * deleted by the owner's order (12-16 12:16Z, POST /contacts/no-company-name/delete). A freemail address is a PERSON.
 *
 * Fails when:
 *   STATIC
 *   1. companyNameFor() can again return the row's email address as a company name, or no longer returns null for a freemail row.
 *   2. The leads upload stops skipping such a row, or the importer (contacts.import.ts) stops refusing to INSERT a freemail-named
 *      company, or either stops reading the freemail TABLE (loadFreeMail).
 *   3. The migration loses the perfume.free_mail_domains table, perfume.is_free_mail(), or the refuse_freemail_company trigger
 *      (BEFORE INSERT OR UPDATE OF name, domain — every session, every ingest path).
 *   4. Self-test: the name test below (a mirror of free-mail.ts freemailNamed) misjudges a known case.
 *   LIVE (--live EXPORT.json — the companies array of GET /perfume/research/engine/export, or the raw array):
 *   5. ANY live company whose name is an address at a freemail domain and whose only domain is freemail. Must be ZERO.
 *
 * Run: node scripts/verify-no-freemail-company-minted.mjs [--live export.json]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-no-freemail-company-minted";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch { return null; } };
const problems = [];

/* ---- the freemail list (free-mail.ts EXACT + provider roots + ISP suffixes) ---- */
const fm = read("apps/backend/src/perfume/free-mail.ts") ?? "";
const exactBody = /const EXACT = \[([\s\S]*?)\];/.exec(fm)?.[1] ?? "";
const EXACT = new Set([...exactBody.matchAll(/"([a-z0-9.\-]+)"/g)].map((m) => m[1]));
const ROOT_RE = /^(gmail|googlemail|hotmail|yahoo|ymail|aol|outlook|live|msn|icloud|gmx|yandex|protonmail)\./;
const ISP_RE = /\.(forthnet\.gr|otenet\.gr|emirates\.net\.ae|singnet\.com\.sg|prodigy\.net\.mx|rr\.com)$/;
export function isFree(d) {
  const x = String(d ?? "").trim().toLowerCase().replace(/^www\./, "");
  return !!x && (EXACT.has(x) || ROOT_RE.test(x) || ISP_RE.test(x));
}
export function freemailNamed(name, domain) {
  const m = /^\s*[^@\s]+@([^@\s]+\.[^@\s]+)\s*$/.exec(String(name ?? ""));
  if (!m || !isFree(m[1])) return false;
  const d = String(domain ?? "").trim();
  return !d || isFree(d);
}

/* ---- 4. self-test ---- */
const CASES = [
  ["aasaber2@gmail.com", null, true], ["abibousoum@hotmail.fr", null, true], ["_contabilidad.perfumeria@gmail.com", "", true],
  ["x@bellsouth.net", null, true], ["y@yahoo.com.ph", null, true], ["z@gmail.com", "gmail.com", true],
  ["ventas@acme-perfumes.com", null, false], ["juan@gmail.com", "acme.com", false], ["JPA Duty Free", null, false],
  ["Perfumes @ Home", null, false], ["", null, false],
];
if (EXACT.size < 100) problems.push(`[4] free-mail.ts EXACT list not readable (${EXACT.size} domains)`);
for (const [n, d, want] of CASES) if (freemailNamed(n, d) !== want) problems.push(`[4] self-test: freemailNamed(${JSON.stringify(n)}, ${JSON.stringify(d)}) should be ${want}`);

/* ---- 1-2. the ingest code ---- */
const leads = read("apps/backend/src/perfume/leads.service.ts") ?? "";
const fn = /function companyNameFor\([\s\S]*?\n\}/.exec(leads)?.[0] ?? "";
if (!fn) problems.push("[1] leads.service.ts companyNameFor() not found");
else {
  if (/\?\?\s*email\b/.test(fn) || /return\s+email\b/.test(fn)) problems.push("[1] companyNameFor() can return the row's email address as a company name (the ROUND 178.1 root cause)");
  if (!/if \(dom\) return null;/.test(fn)) problems.push("[1] companyNameFor() no longer returns null for a row whose only address is freemail");
  if (!/free: FreeMailTest/.test(fn)) problems.push("[1] companyNameFor() no longer asks the freemail table (FreeMailTest)");
}
if (!/if \(name === null\) \{ plan\.skipped_freemail/.test(leads)) problems.push("[2] the leads upload no longer skips a freemail row with no company");
if (!/const free = await loadFreeMail\(c\);/.test(leads)) problems.push("[2] the leads upload no longer loads the freemail table");
const imp = read("apps/backend/src/perfume/contacts.import.ts") ?? "";
if (!/if \(freemailNamed\(co\.name[^\n]*?, free\)\) \{ t\.skipped_freemail/.test(imp)) problems.push("[2] contacts.import.ts no longer refuses to insert a freemail-named company");
if (!/const free = await loadFreeMail\(c\);/.test(imp)) problems.push("[2] contacts.import.ts no longer loads the freemail table");
if (!/FROM perfume\.free_mail_domains/.test(fm)) problems.push("[2] free-mail.ts loadFreeMail() no longer reads perfume.free_mail_domains");

/* ---- 3. the migration ---- */
const mig = read("db/migrations/202617910000_perfume_freemail_is_not_a_company.sql") ?? "";
if (!mig) problems.push("[3] db/migrations/202617910000_perfume_freemail_is_not_a_company.sql missing");
else {
  if (!/CREATE TABLE IF NOT EXISTS perfume\.free_mail_domains/.test(mig)) problems.push("[3] perfume.free_mail_domains table missing");
  if (!/FUNCTION perfume\.is_free_mail\(/.test(mig)) problems.push("[3] perfume.is_free_mail() missing");
  if (!/CREATE TRIGGER refuse_freemail_company BEFORE INSERT OR UPDATE OF name, domain ON perfume\.contact_companies/.test(mig)) problems.push("[3] refuse_freemail_company trigger missing");
  if (!/RAISE EXCEPTION 'a freemail address is a person, not a company/.test(mig)) problems.push("[3] the trigger no longer refuses the write");
  if (/\b(DELETE\s+FROM|TRUNCATE)\b/i.test(mig.replace(/^--.*$/gm, ""))) problems.push("[3] the migration removes rows — it may only stop the class");
  for (const d of ["gmail.com", "yahoo.com", "hotmail.com", "aol.com", "outlook.com", "icloud.com", "bellsouth.net"]) {
    if (!mig.includes(`('${d}')`)) problems.push(`[3] the seed list lacks ${d}`);
  }
}

/* ---- 5. live ---- */
const li = process.argv.indexOf("--live");
let liveLine = "";
if (li > 0) {
  const raw = JSON.parse(fs.readFileSync(process.argv[li + 1], "utf8"));
  const cos = Array.isArray(raw) ? raw : raw.companies ?? Object.values(raw);
  const bad = cos.filter((c) => freemailNamed(c.name, c.domain ?? c.website_domain ?? null));
  liveLine = ` · live: ${cos.length} companies, ${bad.length} named after a freemail address`;
  if (!cos.length) problems.push("[5] the live export is empty — nothing was measured");
  for (const c of bad.slice(0, 20)) problems.push(`[5] live company ${c.id} is named after a freemail address: ${c.name}`);
  if (bad.length > 20) problems.push(`[5] … and ${bad.length - 20} more`);
}

if (problems.length) {
  console.error(`[${LABEL}] FAIL — ${problems.length} problem(s):`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log(`[${LABEL}] OK — no ingest mints a company from a freemail address (${EXACT.size} listed domains, ${CASES.length} self-test cases)${liveLine}`);
