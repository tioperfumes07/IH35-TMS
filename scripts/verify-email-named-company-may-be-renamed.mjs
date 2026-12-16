#!/usr/bin/env node
/**
 * EMAIL-NAMED COMPANY MAY BE RENAMED — and no other (ROUND 175.2).
 *   name_is_email (name LIKE '%@%') = a placeholder the import left behind, not a trade name the owner typed. Such a company takes
 *   its verified business name (legal_name on file, source own_site | registry | mail | owner) as its trade name. A company whose
 *   name is NOT an email keeps its trade name forever (ROUND 175.1).
 *
 * FAILS when
 *   A. a rename can happen while name_is_email is false:
 *      - promoteEmailNamedCompany(), run on fixed cases, renames a company whose name is not an email, renames to an email, or
 *        renames from an unverified source; its UPDATE loses `name LIKE '%@%'`;
 *      - any backend file other than the owner's own rename paths (ALLOWED_WRITERS) writes contact_companies.name;
 *      - the engine's trigger (migration 202617890000) lets the engine set name from a non-email (tools/guards/engine-identity-blank-only.mjs
 *        checks the arm in full; this guard checks it is still there).
 *   B. an email-named company is left named after an email once a verified business name exists:
 *      - a legal-name write path stops calling promoteEmailNamedCompany(): engine fill-blank (field legal_name), the owner's details
 *        editor (changes.legal_name), the owner's queue apply (legal name confirmed);
 *      - promoteEmailNamedCompany(), run on fixed cases, leaves an email-named company with a verified legal name unrenamed;
 *      - LIVE (--live <file>, the JSON of GET /api/v1/perfume/research/engine/email-named read through the engine login):
 *        with_verified_name > 0 or ready_to_rename is not empty.
 * Run: node scripts/verify-email-named-company-may-be-renamed.mjs [--live engine-email-named.json]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LABEL = "verify-email-named-company-may-be-renamed";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const P = "apps/backend/src/perfume/";
const PROMOTE = P + "email-named-company.ts", ENGINE = P + "research-engine.service.ts", DETAILS = P + "company-details.service.ts";
const LEDGER = P + "research-ledger.service.ts", MIGRATION = "db/migrations/202617890000_perfume_email_named_company_takes_name.sql";
/** The only files that may write contact_companies.name: the promotion, and the owner's own explicit renames (each owner-only). */
const ALLOWED_WRITERS = {
  [PROMOTE]: "ROUND 175.2 — email-named only",
  [P + "vendor-company.service.ts"]: "owner's Rename button (PATCH /companies/:id/name)",
  [P + "company-names.service.ts"]: "owner's name formatting, preview then Apply",
  [P + "sort-contacts.service.ts"]: "owner's Sort contacts",
};

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== "__tests__") walk(p, out); }
    else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

export function staticChecks(read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8")) {
  const f = [];
  const t = (p) => { try { return read(p); } catch { f.push(`${p}: missing`); return ""; } };
  const promote = t(PROMOTE), engine = t(ENGINE), details = t(DETAILS), ledger = t(LEDGER), mig = t(MIGRATION).replace(/--[^\n]*/g, "");
  // A. who writes name
  for (const abs of walk(path.join(ROOT, "apps/backend/src"))) {
    const rel = path.relative(ROOT, abs).split(path.sep).join("/");
    const src = fs.readFileSync(abs, "utf8");
    for (const m of src.matchAll(/UPDATE perfume\.contact_companies(?:\s+\w+)?\s+SET\s([^`]*?)(?:WHERE|`)/g)) {
      if (/(^|[\s,])name\s*=/.test(m[1]) && !ALLOWED_WRITERS[rel]) f.push(`${rel}: writes contact_companies.name — only an email-named company is renamed by research (${PROMOTE})`);
    }
  }
  const upd = promote.match(/UPDATE perfume\.contact_companies SET name = legal_name[^`]*`/)?.[0] ?? "";
  if (!upd) f.push(`${PROMOTE}: the promotion no longer copies the legal name on file into name`);
  else for (const [re, what] of [[/name LIKE '%@%'/, "the name must be an email"], [/legal_name NOT LIKE '%@%'/, "the new name must not be an email"],
    [/legal_name_source IN \('own_site', 'registry', 'mail', 'owner'\)/, "the legal name must come from a verified source"], [/btrim\(legal_name\) <> ''/, "the legal name must be present"]])
    if (!re.test(upd)) f.push(`${PROMOTE}: the rename's WHERE lost "${what}"`);
  if (!/IF k = 'name' THEN[\s\S]*?\(o ->> 'name'\) LIKE '%@%'/.test(mig)) f.push(`${MIGRATION}: the engine's trigger no longer holds name to "only from an email"`);
  // B. every legal-name write path promotes
  if (!/if \(out\.field !== "legal_name"\) return out;[\s\S]{0,400}promoteEmailNamedCompany\(c, uid, companyId, "engine"\)/.test(engine)) f.push(`${ENGINE}: engine fill-blank of a legal name no longer renames an email-named company`);
  if (!/export async function enginePromoteEmailName[\s\S]{0,200}promoteEmailNamedCompany\(/.test(engine)) f.push(`${ENGINE}: the sweep for legal names already on file is gone`);
  if (!/changes\.legal_name \? await promoteEmailNamedCompany\(c, uid, id, "owner"\)/.test(details)) f.push(`${DETAILS}: the owner's legal-name save no longer renames an email-named company`);
  if (!/if \(legal\) wrote = \(await promoteEmailNamedCompany\(c, uid, cand\.company_id, "owner"\)\)\.promoted;/.test(ledger)) f.push(`${LEDGER}: the owner's apply of a confirmed legal name no longer renames an email-named company`);
  return f;
}

function runCases() {
  const tsx = path.join(ROOT, "node_modules/.bin/tsx");
  if (!fs.existsSync(tsx)) return [`${LABEL}: node_modules/.bin/tsx is missing (npm ci first)`];
  const code = `(async () => {
const m = await import(${JSON.stringify(path.join(ROOT, PROMOTE))});
const run = async (row) => { const ran = []; const c = { query: async (sql, params) => { ran.push(sql);
  if (/^\\s*SELECT name, legal_name, legal_name_source FROM perfume\\.contact_companies/.test(sql)) return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
  if (/^\\s*UPDATE perfume\\.contact_companies SET name = legal_name/.test(sql)) return { rows: [], rowCount: 1 };
  return { rows: [], rowCount: 1 }; } };
  const r = await m.promoteEmailNamedCompany(c, "u", "c1", "engine"); return { promoted: r.promoted, to: r.to ?? null, updated: ran.some((s) => /^\\s*UPDATE/.test(s)), event: ran.some((s) => /lead_events/.test(s)) }; };
console.log(JSON.stringify({
  email_verified: await run({ name: "_contabilidad.perfumeria@gmail.com", legal_name: "PERFUMERIA LA ROSA SA DE CV", legal_name_source: "registry" }),
  email_mail: await run({ name: "ventas@jpadutyfree.com", legal_name: "JPA INTERNATIONAL, LLC", legal_name_source: "mail" }),
  trade_name: await run({ name: "JPA Duty Free", legal_name: "JPA INTERNATIONAL, LLC", legal_name_source: "registry" }),
  email_no_legal: await run({ name: "x@gmail.com", legal_name: null, legal_name_source: null }),
  email_unverified: await run({ name: "x@gmail.com", legal_name: "Some Name LLC", legal_name_source: "directory" }),
  email_to_email: await run({ name: "x@gmail.com", legal_name: "y@gmail.com", legal_name_source: "owner" }),
  gone: await run(null),
  shape: [m.isEmailName("a@b.c"), m.isEmailName("JPA"), m.mayPromote("a@b", "X", "own_site"), m.mayPromote("JPA", "X", "own_site")] })); })();`;
  const r = spawnSync(tsx, ["--eval", code], { cwd: ROOT, encoding: "utf8", timeout: 90_000 });
  if (r.status !== 0) return [`${LABEL}: the cases could not be run: ${(r.stderr || r.stdout).slice(0, 500)}`];
  const o = JSON.parse(r.stdout.trim().split("\n").pop());
  const f = [];
  for (const k of ["email_verified", "email_mail"]) if (!o[k].promoted || !o[k].updated || !o[k].event) f.push(`${PROMOTE}: an email-named company with a verified legal name was left named after an email (${k}: ${JSON.stringify(o[k])})`);
  for (const k of ["trade_name", "email_no_legal", "email_unverified", "email_to_email", "gone"]) if (o[k].promoted || o[k].updated) f.push(`${PROMOTE}: renamed when it must not (${k}: ${JSON.stringify(o[k])})`);
  if (JSON.stringify(o.shape) !== JSON.stringify([true, false, true, false])) f.push(`${PROMOTE}: isEmailName / mayPromote drifted (${JSON.stringify(o.shape)})`);
  return f;
}

export function liveChecks(j) {
  const f = [];
  if (typeof j?.named_after_email !== "number") return [`--live: not the JSON of GET /research/engine/email-named`];
  if (j.with_verified_name > 0 || (j.ready_to_rename ?? []).length) f.push(`LIVE: ${j.with_verified_name} email-named compan${j.with_verified_name === 1 ? "y has" : "ies have"} a verified business name on file and are still named after an email (POST /research/engine/promote-email-name)`);
  return f;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const li = process.argv.indexOf("--live");
  const live = li > 0 ? JSON.parse(fs.readFileSync(process.argv[li + 1], "utf8")) : null;
  const failures = [...staticChecks(), ...runCases(), ...(live ? liveChecks(live) : [])];
  if (failures.length) { console.error(`${LABEL}: FAIL (${failures.length})`); for (const x of failures) console.error(`  - ${x}`); process.exit(1); }
  console.log(`${LABEL}: OK — only an email-named company is renamed, only to its verified legal name; every legal-name write promotes${live ? `; LIVE named_after_email=${live.named_after_email}, with a verified name left=${live.with_verified_name}` : ""}`);
}
