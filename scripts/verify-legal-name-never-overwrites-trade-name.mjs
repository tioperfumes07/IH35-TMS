#!/usr/bin/env node
/**
 * LEGAL NAME NEVER OVERWRITES THE TRADE NAME (ROUND 175.1 — L2 "never invent a name", extended). Owner 12-16-2026 04:53 CT, verbatim:
 * "you can have both names, jpa international, llc dba jpa duty free, the doing business as."
 *   name       = the trade name the owner typed. No research path writes it, ever — except a name that is an email (an import
 *                placeholder), which takes its verified legal name: ROUND 175.2, scripts/verify-email-named-company-may-be-renamed.mjs.
 *   legal_name = the registered name. Fill-blank: a legal name on file is never replaced.
 *   Display    = ONE rule, "<legal_name> dba <name>" when they differ, else "<name>" (companyDisplayName, backend + frontend copy).
 *
 * Fails when:
 *   1. a research candidate can reach contact_companies.name: KIND_COLUMN (owner's queue apply) or ENGINE_FIELD (the engine) maps a
 *      kind to "name", the engine's blank-only trigger lists name, or a research-*.ts file writes `SET name` on contact_companies;
 *   2. legal_name can be written over a different non-empty value: updateCompanyDetails() / engineFillBlank(), run on fixed cases,
 *      replace or clear a legal name on file; the queue apply honours "overwrite" for the legal name; the engine's UPDATE loses its
 *      blank-only WHERE;
 *   3. the display rule drifts: the backend and frontend companyDisplayName() disagree on any fixed case, or another source file
 *      writes " dba " itself;
 *   4. search, the contact read, the export or the engine export stop carrying the legal name.
 * Run: node scripts/verify-legal-name-never-overwrites-trade-name.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LABEL = "verify-legal-name-never-overwrites-trade-name";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const P = "apps/backend/src/perfume/";
const LEDGER = P + "research-ledger.service.ts", ENGINE = P + "research-engine.service.ts", DETAILS = P + "company-details.service.ts";
const CONTACTS = P + "contacts.service.ts", LEADS = P + "leads.service.ts", HELPER = P + "company-display-name.ts";
const FE_HELPER = "apps/frontend/src/lib/perfume/companyDisplayName.ts";
const MIGRATION = "db/migrations/202617880000_perfume_company_legal_name.sql";
const CASES = [["JPA Duty Free", "JPA INTERNATIONAL, LLC"], ["JPA Duty Free", null], ["Vanity Trading Inc.", "VANITY TRADING INC"], ["", "JPA INTERNATIONAL, LLC"],
  ["JPA Duty Free", "   "], [null, null], ["Café Lumière", "CAFE LUMIERE"], ["Acme Lux", "Acme Luxury Holdings S.A. de C.V."]];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== "__tests__") walk(p, out); }
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

export function staticChecks(read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8")) {
  const f = [];
  const t = (p) => { try { return read(p); } catch { f.push(`${p}: missing`); return ""; } };
  const ledger = t(LEDGER), engine = t(ENGINE), details = t(DETAILS), contacts = t(CONTACTS), leads = t(LEADS), mig = t(MIGRATION);
  const mapOf = (src, name) => src.match(new RegExp(`export const ${name} = \\{([\\s\\S]*?)\\} as const;`))?.[1] ?? null;
  for (const [file, src, name] of [[LEDGER, ledger, "KIND_COLUMN"], [ENGINE, engine, "ENGINE_FIELD"]]) {
    const m = mapOf(src, name);
    if (m === null) { f.push(`${file}: ${name} is gone`); continue; }
    if (/:\s*"name"/.test(m)) f.push(`${file}: ${name} maps a research kind to "name" — the trade name is never a research target`);
    if (!/company_name:\s*"legal_name"/.test(m)) f.push(`${file}: ${name} no longer sends a found company name to legal_name`);
  }
  for (const file of fs.readdirSync(path.join(ROOT, P)).filter((x) => /^research-.*\.ts$/.test(x) && !/\.test\.ts$/.test(x))) {
    const src = read(P + file);
    if (/UPDATE perfume\.contact_companies SET[^`]*(?:SET|,)\s*name\s*=/.test(src) || /UPDATE perfume\.contact_companies SET name\b/.test(src))
      f.push(`${P}${file}: writes contact_companies.name from research`);
  }
  const trig = mig.replace(/--[^\n]*/g, "").match(/k NOT IN \(([^)]*)\)/)?.[1] ?? "";
  if (!trig) f.push(`${MIGRATION}: the engine's blank-only trigger list is gone`);
  else if (trig.split(",").map((x) => x.trim().replace(/'/g, "")).includes("name")) f.push(`${MIGRATION}: the engine's trigger lets it write name`);
  if (!/if \(legal && onFile !== null\) throw new QueueDecideError\("field_not_blank"/.test(ledger)) f.push(`${LEDGER}: the queue apply may overwrite a legal name on file`);
  if (!/legal_name = \$2\$\{legal \? ", legal_name_source = \$3" : ""\}|SET \$\{field\} = \$2\$\{legal \? ", legal_name_source = \$3" : ""\}/.test(engine)
      || !/AND \(\$\{field\} IS NULL OR btrim\(\$\{field\}\) = ''/.test(engine)) f.push(`${ENGINE}: the engine's legal-name write is not blank-only with its source`);
  if (!/lower\(coalesce\(co\.legal_name,''\)\) LIKE/.test(contacts)) f.push(`${CONTACTS}: search no longer matches the legal name`);
  if (!/display_name: companyDisplayName\(co\.name, co\.legal_name(?:, co\.contact_code)?\)/.test(contacts)) f.push(`${CONTACTS}: GET /contacts/:id no longer carries the full name`);
  if (!/key: "legal_name", header: "Legal name"/.test(leads) || !/full_name: companyDisplayName\(/.test(leads)) f.push(`${LEADS}: the export no longer carries the legal name and the full name`);
  if (!/SELECT id::text,(?: contact_code,)? name, legal_name, legal_name_source,/.test(engine)) f.push(`${ENGINE}: the engine export no longer carries the legal name`);
  if (!/legal_name: txt\(300\)/.test(details)) f.push(`${DETAILS}: companyDetailsSchema has no legal_name`);
  // One rule: nobody else writes " dba ".
  for (const abs of [...walk(path.join(ROOT, "apps/backend/src")), ...walk(path.join(ROOT, "apps/frontend/src"))]) {
    const rel = path.relative(ROOT, abs).split(path.sep).join("/");
    if (rel === HELPER || rel === FE_HELPER) continue;
    if (/\$\{[^}]*\} dba \$\{|["'`] dba ["'`]/.test(fs.readFileSync(abs, "utf8"))) f.push(`${rel}: writes " dba " itself — use companyDisplayName()`);
  }
  return f;
}

function runCases() {
  const tsx = path.join(ROOT, "node_modules/.bin/tsx");
  if (!fs.existsSync(tsx)) return [`${LABEL}: node_modules/.bin/tsx is missing (npm ci first)`];
  const code = `(async () => {
const be = await import(${JSON.stringify(path.join(ROOT, HELPER))}); const fe = await import(${JSON.stringify(path.join(ROOT, FE_HELPER))});
const d = await import(${JSON.stringify(path.join(ROOT, DETAILS))});
const cases = ${JSON.stringify(CASES)};
const disp = cases.map(([n, l]) => [be.companyDisplayName(n, l), fe.companyDisplayName(n, l)]);
const db = (cur, ran) => ({ query: async (sql) => { ran.push(sql); return /^\\s*SELECT phone, other_phones/.test(sql) ? { rows: [cur], rowCount: 1 } : { rows: [], rowCount: 0 }; } });
const tryUpd = async (cur, x) => { const ran = []; try { await d.updateCompanyDetails(db(cur, ran), "u", "c", x); return { ok: true, wrote: ran.some((s) => /^UPDATE/.test(s)), sql: ran.filter((s) => /^UPDATE/.test(s)) }; } catch (e) { return { ok: false, code: e.code }; } };
console.log(JSON.stringify({ disp,
  fill: await tryUpd({ legal_name: null }, { legal_name: "JPA INTERNATIONAL, LLC" }),
  replace: await tryUpd({ legal_name: "JPA INTERNATIONAL, LLC" }, { legal_name: "Other Corp" }),
  clear: await tryUpd({ legal_name: "JPA INTERNATIONAL, LLC" }, { legal_name: null }),
  same: await tryUpd({ legal_name: "JPA INTERNATIONAL, LLC" }, { legal_name: "Jpa International LLC" }) })); })();`;
  const r = spawnSync(tsx, ["--eval", code], { cwd: ROOT, encoding: "utf8", timeout: 90_000 });
  if (r.status !== 0) return [`${LABEL}: the cases could not be run: ${(r.stderr || r.stdout).slice(0, 500)}`];
  const o = JSON.parse(r.stdout.trim().split("\n").pop());
  const f = [];
  o.disp.forEach(([b, fe], i) => { if (b !== fe) f.push(`${FE_HELPER}: companyDisplayName(${JSON.stringify(CASES[i])}) = "${fe}", the backend says "${b}" — one rule`); });
  if (o.disp[0][0] !== "JPA INTERNATIONAL, LLC dba JPA Duty Free") f.push(`${HELPER}: the owner's example renders "${o.disp[0][0]}"`);
  if (o.disp[2][0] !== "Vanity Trading Inc.") f.push(`${HELPER}: the same name written another way shows a dba ("${o.disp[2][0]}")`);
  if (!o.fill.ok || !o.fill.wrote || !o.fill.sql.some((s) => /legal_name = /.test(s))) f.push(`${DETAILS}: a blank legal name is not filled (${JSON.stringify(o.fill)})`);
  if (o.fill.sql.some((s) => /(SET|,)\s*name = /.test(s))) f.push(`${DETAILS}: filling the legal name wrote the trade name`);
  if (o.replace.ok || o.replace.code !== "field_not_blank") f.push(`${DETAILS}: a legal name on file was replaced (${JSON.stringify(o.replace)})`);
  if (o.clear.ok) f.push(`${DETAILS}: a legal name on file was cleared`);
  if (!o.same.ok || o.same.wrote) f.push(`${DETAILS}: the same legal name written another way was refused or rewritten (${JSON.stringify(o.same)})`);
  return f;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const failures = [...staticChecks(), ...runCases()];
  if (failures.length) { console.error(`${LABEL}: FAIL (${failures.length})`); for (const x of failures) console.error(`  - ${x}`); process.exit(1); }
  console.log(`${LABEL}: OK — research never writes the trade name, the legal name is fill-blank, one display rule (backend = frontend), search/read/export carry it`);
}
