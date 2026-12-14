#!/usr/bin/env node
/**
 * ROUND 143.3 — "not public" is a claim that every research method was tried. It must not be possible to return it while a
 * method in METHODS (apps/backend/src/perfume/contact-match.rules.ts) has no attempt on file.
 *
 * Checks, on the source text:
 *   1. the SQL compares the methods tried with ALL of METHODS, and that list is built from METHODS itself (never typed out);
 *   2. 'not_public' is produced in exactly one place in the SQL, behind that comparison, after the "nothing blank" case;
 *   3. the TypeScript rule gives not_public only when pendingMethods() is empty;
 *   4. every name in the mapping table points at a method that exists, and no name maps to more than one;
 *   5. no other perfume service produces the status on its own.
 * Run from apps/backend/src/perfume/research-status.test.ts (which also runs the rule for every method left out).
 *   node tools/guards/research-status-not-public-needs-all-methods.mjs [--selftest]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIR = "apps/backend/src/perfume";
const SQL_FILE = `${DIR}/research-status.sql.ts`;
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

export function check({ sql, rules, others }) {
  const f = [];
  const methods = [...(rules.match(/export const METHODS = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  if (methods.length < 2) f.push("METHODS not found in contact-match.rules.ts");
  if (!/const ALL_METHODS_SQL = `ARRAY\[\$\{METHODS\.map\(lit\)\.join\(", "\)\}\]::text\[\]`;/.test(sql)) f.push("ALL_METHODS_SQL must be built from METHODS itself (METHODS.map), never a typed list");
  const produced = [...sql.matchAll(/THEN 'not_public'/g)].length;
  if (produced !== 1) f.push(`'not_public' must be produced in exactly one place in the SQL (found ${produced})`);
  if (!/WHEN NOT \(blank_phone OR blank_address OR blank_website OR blank_person\) THEN 'found'\s+WHEN tried @> \$\{ALL_METHODS_SQL\} THEN 'not_public'\s+ELSE 'not_finished'/.test(sql))
    f.push("the status CASE must be: nothing blank -> found; tried @> ALL METHODS -> not_public; otherwise not_finished");
  if (!/status: blank\.length === 0 \? "found" : pending\.length === 0 \? "not_public" : "not_finished"/.test(sql)) f.push("companyResearchStatus() must give not_public only when no method is pending");
  if (!/const pending = pendingMethods\(/.test(sql)) f.push("companyResearchStatus() must take the pending methods from pendingMethods()");
  if (/FILTER \(WHERE mm\.method IS NOT NULL\) AS tried/.test(sql) === false) f.push("`tried` must hold mapped methods only");
  const table = sql.match(/export const METHOD_OF[^=]*= \{([\s\S]*?)\n\};/)?.[1] ?? "";
  if (!/\.\.\.\(Object\.fromEntries\(METHODS\.map\(\(m\) => \[m, m\]\)\)/.test(table)) f.push("METHOD_OF must start from METHODS mapped to themselves");
  const seen = new Set();
  for (const m of table.matchAll(/^\s*([a-z0-9_]+): "([a-z_]+)"/gm)) {
    if (!methods.includes(m[2])) f.push(`METHOD_OF maps ${m[1]} to "${m[2]}", which is not in METHODS`);
    if (seen.has(m[1]) || methods.includes(m[1])) f.push(`METHOD_OF lists ${m[1]} more than once`);
    seen.add(m[1]);
  }
  for (const [name, src] of Object.entries(others)) {
    const code = src.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
    if (/THEN 'not_public'|\? "not_public"/.test(code)) f.push(`${DIR}/${name} produces not_public on its own; it must read research-status.sql.ts`);
  }
  return f;
}

function live() {
  const others = {};
  for (const n of fs.readdirSync(path.join(ROOT, DIR))) {
    if (!n.endsWith(".ts") || /\.test\.ts$/.test(n) || n === "research-status.sql.ts" || n === "contact-match.rules.ts") continue;
    others[n] = read(`${DIR}/${n}`);
  }
  return { sql: read(SQL_FILE), rules: read(`${DIR}/contact-match.rules.ts`), others };
}

if (process.argv.includes("--selftest")) {
  const base = live();
  if (check(base).length) { console.error("selftest: the live tree must be clean first:\n  - " + check(base).join("\n  - ")); process.exit(1); }
  const edit = (from, to) => { if (!base.sql.includes(from)) throw new Error(`selftest anchor missing: ${from}`); return { ...base, sql: base.sql.replace(from, to) }; };
  const plants = [
    ["a typed list of methods that can fall behind METHODS", edit('`ARRAY[${METHODS.map(lit).join(", ")}]::text[]`', "`ARRAY['owner_data', 'own_site']::text[]`")],
    ["not public when ANY method was tried", edit("WHEN tried @> ${ALL_METHODS_SQL} THEN 'not_public'", "WHEN tried && ${ALL_METHODS_SQL} THEN 'not_public'")],
    ["not public for a company with attempts, whatever the methods", edit("ELSE 'not_finished' END", "WHEN attempts > 0 THEN 'not_public' ELSE 'not_finished' END")],
    ["the TypeScript rule ignores pending methods", edit('pending.length === 0 ? "not_public"', 'tried.length > 0 ? "not_public"')],
    ["an unmapped attempt name counts as a method", edit("FILTER (WHERE mm.method IS NOT NULL) AS tried", "AS tried")],
    ["a name mapped to a method that does not exist", edit('owner_mail: "owner_data",', 'owner_mail: "everything",')],
    ["another service computes the status itself", { ...base, others: { ...base.others, "x.service.ts": "const s = `CASE WHEN n >= 7 THEN 'not_public' END`;" } }],
  ];
  const missed = plants.filter(([, t]) => check(t).length === 0).map(([n]) => n);
  if (missed.length) { console.error("selftest FAILED — not caught:\n  - " + missed.join("\n  - ")); process.exit(1); }
  console.log(`research-status-not-public-needs-all-methods --selftest OK (${plants.length} plants caught)`);
  process.exit(0);
}

const findings = check(live());
if (findings.length) { console.error("research-status-not-public-needs-all-methods FAILED:\n  - " + findings.join("\n  - ")); process.exit(1); }
console.log("research-status-not-public-needs-all-methods OK — not_public needs an attempt for every method in METHODS");
