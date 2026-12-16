#!/usr/bin/env node
/**
 * ROUND 175.3 — A COMPANY_NAME CANDIDATE TARGETS legal_name, NEVER name (owner 12-16: "you can have both names, jpa international, llc
 * dba jpa duty free"). Registry rows (DENUE razón social: Gifan, Miniso, Mega Fix) fill legal_name with legal_name_source=registry;
 * the trade name written another way is rejected "same name, different spelling" instead of sitting in the queue.
 *
 * Fails when:
 *   1. a company_name candidate resolves to the name column: KIND_COLUMN (owner's queue) or ENGINE_FIELD (engine) maps company_name
 *      to anything but legal_name, or a research / ledger / engine service writes `name =` on contact_companies, or the 175.3 one-pass
 *      migration SETs name;
 *   2. a normalization-equal candidate can be left queued: redecideName stops rejecting the trade name written another way
 *      (SAME_NAME_REASON via sameLegalName), the engine's legal-name fill stops rejecting it, the one pass loses its rejection step,
 *      or the registry exception is lost (a registry's own form of the trade name is a legal name, not a rejection);
 *   3. the SQL key (perfume.legal_name_key) and the TS key (legalKey) drift: their legal-suffix lists differ;
 *   4. --live FILE (GET /research/engine/name-summary saved as JSON): any queued company_name candidate equal to the trade name.
 * Run: node scripts/verify-company-name-candidate-targets-legal-name.mjs [--selftest | --live FILE]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-company-name-candidate-targets-legal-name";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const P = "apps/backend/src/perfume";
const F = {
  rules: `${P}/legal-name.rules.ts`,
  ledger: `${P}/research-ledger.service.ts`,
  engine: `${P}/research-engine.service.ts`,
  cards: `${P}/research-queue-cards.service.ts`,
  reconcile: `${P}/research-reconcile.service.ts`,
  migration: "db/migrations/202617880900_perfume_company_name_candidates_legal_name.sql",
};
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
const stripSql = (s) => s.replace(/--[^\n]*/g, "");
const fnBody = (s, name) => s.match(new RegExp(`export (?:async )?function ${name}\\b[\\s\\S]*?\\n}\\n`))?.[0] ?? "";
// `name = ...` on a company: SET name, or a details object written with a name key.
const WRITES_NAME = /\bSET\s+(?:[a-z_]+\s*=\s*[^,]+,\s*)*name\s*=|UPDATE\s+perfume\.contact_companies\s+SET\s+name\b/i;

export function suffixesTs(rules) {
  const m = stripJs(rules).match(/LEGAL_SUFFIXES\s*=\s*\[([\s\S]*?)\]\s*as const/);
  return m ? [...m[1].matchAll(/"([a-z]+)"/g)].map((x) => x[1]).sort() : [];
}
export function suffixesSql(sql) {
  const m = stripSql(sql).match(/w <> ALL \(ARRAY\[([\s\S]*?)\]\)/);
  return m ? [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]).sort() : [];
}

export function check(x) {
  const f = [];
  const ledger = stripJs(x.ledger), engine = stripJs(x.engine), rules = stripJs(x.rules), sql = stripSql(x.migration);
  // 1. company_name -> legal_name, never name
  for (const [file, s, map] of [[F.ledger, ledger, "KIND_COLUMN"], [F.engine, engine, "ENGINE_FIELD"]]) {
    const m = s.match(new RegExp(`${map}\\s*=\\s*\\{[\\s\\S]*?\\}\\s*as const`))?.[0] ?? "";
    const target = m.match(/company_name\s*:\s*"([a-z_]+)"/)?.[1];
    if (target !== "legal_name") f.push(`${file}: ${map}.company_name must be "legal_name" (is ${target ?? "missing"}) — a found company name never targets name`);
  }
  for (const [file, s] of [[F.ledger, ledger], [F.engine, engine], [F.cards, stripJs(x.cards)], [F.reconcile, stripJs(x.reconcile)]]) {
    if (WRITES_NAME.test(s)) f.push(`${file}: writes contact_companies.name — a research candidate fills legal_name only`);
  }
  for (const m of sql.matchAll(/UPDATE\s+perfume\.contact_companies[\s\S]*?;/gi)) {
    if (/\bSET\b[\s\S]*?(^|[\s,])name\s*=/i.test(m[0])) f.push(`${F.migration}: the one pass writes name`);
  }
  // 2. normalization-equal -> rejected, registry excepted
  const rn = fnBody(ledger, "redecideName");
  if (!/decision:\s*"rejected"[^}]*SAME_NAME_REASON/.test(rn) || !/sameLegalName\([^)]*tradeName\)/.test(rn)) f.push(`${F.ledger}: redecideName must reject the trade name written another way (sameLegalName -> SAME_NAME_REASON)`);
  if (!/"registry"/.test(rn)) f.push(`${F.ledger}: redecideName lost the registry exception (a registry's form of the trade name fills legal_name)`);
  if (!/sameLegalName\([^)]*\)\)\s*\{\s*await decide\([^)]*"rejected",\s*SAME_NAME_REASON/.test(engine)) f.push(`${F.engine}: the engine must reject a same-name legal name (SAME_NAME_REASON), not write it or leave it queued`);
  if (!/export const SAME_NAME_REASON\s*=\s*"same name, different spelling"/.test(rules)) f.push(`${F.rules}: SAME_NAME_REASON must be "same name, different spelling"`);
  if (!/SET decision = 'rejected', reason = 'same name, different spelling'[\s\S]*?source_type IS DISTINCT FROM 'registry'[\s\S]*?legal_name_key\(rc\.value\) = perfume\.legal_name_key\(co\.name\)/.test(sql)) f.push(`${F.migration}: the one pass must reject queued same-name candidates (registry excepted)`);
  if (!/legal_name_source\s*=\s*p\.src/.test(sql) || !/WHEN rc\.source_type = 'registry' THEN 'registry'/.test(sql)) f.push(`${F.migration}: registry / own site candidates must fill legal_name with their legal_name_source`);
  // 3. one key in two languages
  const a = suffixesTs(x.rules), b = suffixesSql(x.migration);
  if (!a.length || a.join() !== b.join()) f.push(`legal suffixes differ between ${F.rules} and perfume.legal_name_key(): only TS [${a.filter((s) => !b.includes(s))}] only SQL [${b.filter((s) => !a.includes(s))}]`);
  return f;
}
export function checkLive(summary) {
  const n = Number(summary?.queued_same_name ?? NaN);
  if (!Number.isFinite(n)) return ["--live: the summary has no queued_same_name (GET /research/engine/name-summary)"];
  return n > 0 ? [`--live: ${n} queued company_name candidate(s) equal the trade name — they must be rejected "same name, different spelling"`] : [];
}

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const load = () => Object.fromEntries(Object.entries(F).map(([k, p]) => [k, read(p)]));

function selfTest() {
  const x = load();
  const plants = [
    ["owner apply targets name", { ...x, ledger: x.ledger.replace('company_name: "legal_name" } as const', 'company_name: "name" } as const') }],
    ["engine targets name", { ...x, engine: x.engine.replace('company_name: "legal_name" } as const', 'company_name: "name" } as const') }],
    ["a service renames", { ...x, engine: `${x.engine}\nawait c.query(\`UPDATE perfume.contact_companies SET name = $2 WHERE id = $1\`);\n` }],
    ["the one pass renames", { ...x, migration: x.migration.replace("SET legal_name = p.value,", "SET name = p.value,") }],
    ["redecide keeps same-name queued", { ...x, ledger: x.ledger.replace('return { decision: "rejected", reason: SAME_NAME_REASON, rule: "name" }', 'return { decision: "queued", reason: "x", rule: "name" }') }],
    ["registry exception lost", { ...x, ledger: x.ledger.replace('if (sourceType !== "registry" && sameLegalName', "if (sameLegalName") }],
    ["engine writes same-name", { ...x, engine: x.engine.replace('await decide(c, cand.id, "rejected", SAME_NAME_REASON);', "") }],
    ["one pass loses the rejection", { ...x, migration: x.migration.replace("SET decision = 'rejected', reason = 'same name, different spelling'", "SET decision = 'queued', reason = 'x'") }],
    ["SQL key drifts", { ...x, migration: x.migration.replace("'sapi', ", "") }],
  ];
  const missed = plants.filter(([, p]) => check(p).length === 0).map(([n]) => n);
  if (checkLive({ queued_same_name: 3 }).length !== 1 || checkLive({ queued_same_name: 0 }).length !== 0) missed.push("--live count");
  if (missed.length) { console.error(`${LABEL} --selftest FAILED — not caught: ${missed.join("; ")}`); return 1; }
  console.log(`${LABEL} --selftest OK — ${plants.length + 1} plants caught`);
  return 0;
}
export function main(argv = process.argv.slice(2)) {
  if (argv.includes("--selftest")) return selfTest();
  const f = check(load());
  const li = argv.indexOf("--live");
  if (li >= 0) f.push(...checkLive(JSON.parse(fs.readFileSync(argv[li + 1], "utf8"))));
  if (f.length) { console.error(`${LABEL}: FAIL\n  - ${f.join("\n  - ")}`); return 1; }
  console.log(`${LABEL}: PASS — company_name targets legal_name (owner apply, engine, one pass); same name different spelling is rejected; SQL and TS keys agree${li >= 0 ? "; live: 0 queued same-name" : ""}`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
