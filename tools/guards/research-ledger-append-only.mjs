#!/usr/bin/env node
/**
 * ROUND 133.3 — the Contact Match Engine ledger is append-only (design 12-13-2026 §3, §10: "It will not delete").
 * perfume.research_candidates and perfume.research_attempts keep every fact found and every attempt made. If a route
 * or a service could rewrite a stored value or its source, or remove a row, a rejected or unused finding could vanish
 * again — the exact loss the ledger exists to stop.
 *
 * Fails when any backend source file:
 *   - DELETEs from (or TRUNCATEs) either table;
 *   - UPDATEs perfume.research_attempts at all;
 *   - UPDATEs perfume.research_candidates setting any column other than decision, reason, decided_at, decided_by;
 *   - INSERTs into either table with ON CONFLICT … DO UPDATE (an upsert rewrites the stored row);
 * or when the ledger routes register a PUT / PATCH / DELETE, or the migration loses its triggers or grants DELETE.
 *
 * ROUND 133.3 follow-up — one list of source types. Also fails when the three lists differ: type SourceType in
 * contact-match.rules.ts, SOURCE_TYPES in the ledger service, and the table's source_type CHECK (the newest migration
 * that sets it). A source type the rules know but the table refuses means a candidate that cannot be stored.
 *
 * ROUND 137.3 — the backfill must tell the truth. scripts/perfume-research/backfill_ledger.py may mark a candidate
 * applied only inside decision_for(), and only behind on_file_equal() (found value == value on file now). Fails when the
 * word appears as a value anywhere else in the loader, or when decision_for() returns it without that comparison.
 * (The applier only fills blanks: "the company is in an apply log" does not mean this value was written.)
 */
import fs from "node:fs";
import path from "node:path";

const LABEL = "research-ledger-append-only";
const SRC = "apps/backend/src";
const ROUTES = "apps/backend/src/perfume/research-ledger.routes.ts";
const SERVICE = "apps/backend/src/perfume/research-ledger.service.ts";
const MIGRATION = "db/migrations/202617800900_perfume_research_ledger.sql";
const RULES = "apps/backend/src/perfume/contact-match.rules.ts";
const MIGRATIONS_DIR = "db/migrations";
const TABLES = "(?:research_candidates|research_attempts)";
const DECISION_COLS = new Set(["decision", "reason", "decided_at", "decided_by"]);

/** @param {Array<{file: string, text: string}>} sources @param {string} routes @param {string} migration */
export function check(sources, routes, migration) {
  const f = [];
  for (const { file, text } of sources) {
    if (new RegExp(`DELETE\\s+FROM\\s+(?:ONLY\\s+)?perfume\\.${TABLES}`, "i").test(text)) f.push(`${file}: DELETE from the research ledger`);
    if (new RegExp(`TRUNCATE[^;\`]*perfume\\.${TABLES}`, "i").test(text)) f.push(`${file}: TRUNCATE of the research ledger`);
    if (/UPDATE\s+(?:ONLY\s+)?perfume\.research_attempts/i.test(text)) f.push(`${file}: UPDATE of perfume.research_attempts (attempts are insert + read only)`);
    for (const m of text.matchAll(/UPDATE\s+(?:ONLY\s+)?perfume\.research_candidates(?:\s+(?:AS\s+)?\w+)?\s+SET\s+([\s\S]*?)(?:\bWHERE\b|\bFROM\b|\bRETURNING\b|`|$)/gi)) {
      const cols = m[1].split(",").map((p) => p.split("=")[0].trim().replace(/^\w+\./, "").replace(/[^a-z_]/gi, "")).filter(Boolean);
      const bad = cols.filter((c) => !DECISION_COLS.has(c.toLowerCase()));
      if (bad.length) f.push(`${file}: UPDATE of perfume.research_candidates sets ${bad.join(", ")} (only decision, reason, decided_at, decided_by may change)`);
    }
    for (const m of text.matchAll(new RegExp(`INSERT\\s+INTO\\s+perfume\\.${TABLES}[\\s\\S]*?(?:\`|$)`, "gi"))) {
      if (/ON\s+CONFLICT[\s\S]*?DO\s+UPDATE/i.test(m[0])) f.push(`${file}: INSERT into the research ledger with ON CONFLICT … DO UPDATE (rewrites a stored row)`);
    }
  }
  if (!routes) f.push(`${ROUTES} is missing`);
  else {
    if (/app\.(put|patch|delete)\s*\(/i.test(routes)) f.push(`${ROUTES}: registers a PUT / PATCH / DELETE route (the ledger routes are insert + read only)`);
    if (!/ownerOnly\(req, reply\)/.test(routes)) f.push(`${ROUTES}: routes must be owner-only`);
  }
  if (!migration) f.push(`${MIGRATION} is missing`);
  else {
    migration = migration.replace(/--[^\n]*/g, ""); // SQL comments are prose, not statements
    if (!/CREATE TRIGGER research_candidates_append_only BEFORE UPDATE OR DELETE ON perfume\.research_candidates/.test(migration)) f.push(`${MIGRATION}: research_candidates append-only trigger is missing`);
    if (!/CREATE TRIGGER research_attempts_append_only BEFORE UPDATE OR DELETE ON perfume\.research_attempts/.test(migration)) f.push(`${MIGRATION}: research_attempts append-only trigger is missing`);
    if (new RegExp(`GRANT[^;]*\\bDELETE\\b[^;]*perfume\\.${TABLES}`, "i").test(migration)) f.push(`${MIGRATION}: grants DELETE on the research ledger`);
    if (/GRANT[^;(]*\bUPDATE\b\s*(?:,|ON)[^;]*perfume\.research_(?:candidates|attempts)/i.test(migration)) f.push(`${MIGRATION}: grants table-wide UPDATE on the research ledger`);
    if (!/FORCE ROW LEVEL SECURITY/.test(migration)) f.push(`${MIGRATION}: FORCE ROW LEVEL SECURITY is missing`);
  }
  return f;
}

const quoted = (t) => [...t.matchAll(/["']([a-z_]+)["']/g)].map((m) => m[1]).sort();
/** Source types named by: the rules file's SourceType union, the service's SOURCE_TYPES, the newest source_type CHECK. */
export function sourceTypeLists(rules, service, migrations) {
  const u = rules.match(/export type SourceType\s*=([^;]*);/);
  const s = service.match(/export const SOURCE_TYPES\s*=\s*\[([^\]]*)\]/);
  let c = null;
  for (const sql of migrations) { // oldest first: the last CHECK on source_type wins
    for (const m of sql.replace(/--[^\n]*/g, "").matchAll(/CHECK\s*\(\s*source_type\s+IN\s*\(([^)]*)\)/gi)) c = m[1];
  }
  return { rules: u ? quoted(u[1]) : null, service: s ? quoted(s[1]) : null, check: c ? quoted(c) : null };
}
/** @returns {string[]} failures when the three lists are not the same set */
export function checkSourceTypes(rules, service, migrations) {
  const l = sourceTypeLists(rules, service, migrations), f = [];
  if (!l.rules) f.push(`${RULES}: type SourceType not found`);
  if (!l.service) f.push(`${SERVICE}: SOURCE_TYPES not found`);
  if (!l.check) f.push(`${MIGRATIONS_DIR}: no CHECK (source_type IN (...)) found for the ledger`);
  if (f.length) return f;
  const diff = (a, b) => a.filter((x) => !b.includes(x));
  for (const [name, list] of [[`SOURCE_TYPES in ${SERVICE}`, l.service], ["the table's source_type CHECK", l.check]]) {
    const missing = diff(l.rules, list), extra = diff(list, l.rules);
    if (missing.length) f.push(`${name} is missing ${missing.join(", ")} (in SourceType, ${RULES})`);
    if (extra.length) f.push(`${name} has ${extra.join(", ")} which SourceType (${RULES}) does not`);
  }
  return f;
}

const LOADER = "scripts/perfume-research/backfill_ledger.py";
/** @returns {string[]} failures when the loader can mark a candidate applied without the on-file comparison */
export function checkBackfill(py) {
  if (!py) return [`${LOADER} is missing`];
  const f = [];
  const code = py.replace(/"""[\s\S]*?"""/g, '""').replace(/#[^\n]*/g, "");          // docstrings and comments are prose
  const fn = (name) => { const m = code.match(new RegExp(`\\ndef ${name}\\([\\s\\S]*?(?=\\n(?:def |class |if __name__)|$)`)); return m ? m[0] : ""; };
  const decide = fn("decision_for"), plan = fn("make_plan");
  if (!decide) f.push(`${LOADER}: decision_for() not found`);
  const word = /["']applied["']/g;
  const outside = code.replace(decide, "").replace(plan, "");
  const n = (outside.match(word) || []).length;
  if (n) f.push(`${LOADER}: "applied" appears ${n} time(s) outside decision_for() (and the counting in make_plan()) — a candidate may be marked applied only by decision_for()`);
  if (/\[\s*["']decision["']\s*\]\s*=(?!=)|["']decision["']\s*:\s*["']applied["']/.test(plan)) f.push(`${LOADER}: make_plan() sets a decision; it may only count them`);
  const returns = [...decide.matchAll(/\n([ \t]*)return\s+["']applied["']/g)];
  if (decide && !returns.length) f.push(`${LOADER}: decision_for() never returns "applied" — the comparison path is gone`);
  for (const r of returns) {
    const before = decide.slice(0, r.index).trimEnd().split("\n").pop() || "";
    if (!/^\s*if\s+on_file_equal\(/.test(before)) f.push(`${LOADER}: decision_for() returns "applied" without an "if on_file_equal(...)" on the line above`);
  }
  if (!/def on_file_equal\(/.test(code)) f.push(`${LOADER}: on_file_equal() not found`);
  return f;
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "dist") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|mts|js|mjs)$/.test(e.name) && !/\.test\.[mc]?[tj]s$/.test(e.name)) out.push(p);
  }
  return out;
}
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "");
const live = () => ({
  sources: walk(SRC).map((file) => ({ file, text: fs.readFileSync(file, "utf8") })).filter((s) => /research_(candidates|attempts)/.test(s.text)),
  routes: read(ROUTES), migration: read(MIGRATION),
});
const liveTypes = () => ({
  rules: read(RULES), service: read(SERVICE),
  migrations: fs.readdirSync(MIGRATIONS_DIR).filter((n) => /research_ledger.*\.sql$/.test(n)).sort().map((n) => read(path.join(MIGRATIONS_DIR, n))),
});

if (process.argv.includes("--selftest")) {
  const { sources, routes, migration } = live();
  const clean = check(sources, routes, migration);
  if (clean.length) { console.error(`${LABEL} --selftest FAILED: live tree should pass`, clean); process.exit(1); }
  if (!sources.some((s) => s.file === SERVICE)) { console.error(`${LABEL} --selftest FAILED: ${SERVICE} not scanned`); process.exit(1); }
  const plant = (text) => [...sources, { file: "apps/backend/src/perfume/planted.ts", text }];
  const plants = [
    ["a service deletes a candidate", plant("await c.query(`DELETE FROM perfume.research_candidates WHERE id = $1`)"), routes, migration],
    ["a service deletes attempts", plant("await c.query(`DELETE FROM perfume.research_attempts WHERE company_id = $1`)"), routes, migration],
    ["a service rewrites a stored value", plant("await c.query(`UPDATE perfume.research_candidates SET value = $2, decision = 'applied' WHERE id = $1`)"), routes, migration],
    ["a service rewrites the source", plant("await c.query(`UPDATE perfume.research_candidates rc SET rc.source_url = $2 WHERE id = $1`)"), routes, migration],
    ["a service updates an attempt", plant("await c.query(`UPDATE perfume.research_attempts SET result_count = 0`)"), routes, migration],
    ["an insert turns into an upsert", plant("await c.query(`INSERT INTO perfume.research_candidates (value) VALUES ($1) ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value`)"), routes, migration],
    ["a delete route appears", sources, routes + '\napp.delete("/api/v1/perfume/research/candidates/:id", async () => ({}));', migration],
    ["the migration loses its trigger", sources, routes, migration.replace("CREATE TRIGGER research_candidates_append_only", "-- CREATE TRIGGER research_candidates_append_only")],
    ["the migration grants DELETE", sources, routes, migration + "\nGRANT SELECT, DELETE ON perfume.research_attempts TO ih35_app;"],
    ["the migration grants table-wide UPDATE", sources, routes, migration + "\nGRANT SELECT, UPDATE ON perfume.research_candidates TO ih35_app;"],
  ];
  for (const [what, s, r, m] of plants) {
    if (!check(s, r, m).length) { console.error(`${LABEL} --selftest FAILED: did not catch "${what}"`); process.exit(1); }
  }
  // The one permitted write must stay permitted.
  if (check(plant("await c.query(`UPDATE perfume.research_candidates SET decision = $2, reason = $3, decided_at = now(), decided_by = $4 WHERE id = $1`)"), routes, migration).length) {
    console.error(`${LABEL} --selftest FAILED: the decision update must be allowed`); process.exit(1);
  }
  const t = liveTypes();
  const cleanTypes = checkSourceTypes(t.rules, t.service, t.migrations);
  if (cleanTypes.length) { console.error(`${LABEL} --selftest FAILED: live source-type lists should agree`, cleanTypes); process.exit(1); }
  const typePlants = [
    ["the rules gain a source type the table refuses", t.rules.replace('| "numbering_plan";', '| "numbering_plan" | "trade_show";'), t.service, t.migrations],
    ["the service drops a source type", t.rules, t.service.replace('"press", ', ""), t.migrations],
    ["a later migration narrows the CHECK", t.rules, t.service, [...t.migrations, "ALTER TABLE perfume.research_candidates ADD CONSTRAINT x CHECK (source_type IN ('own_site', 'registry'));"]],
    ["the CHECK is gone", t.rules, t.service, []],
  ];
  for (const [what, r, sv, m] of typePlants) {
    if (r === t.rules && sv === t.service && m === t.migrations) { console.error(`${LABEL} --selftest FAILED: plant "${what}" changed nothing`); process.exit(1); }
    if (!checkSourceTypes(r, sv, m).length) { console.error(`${LABEL} --selftest FAILED: did not catch "${what}"`); process.exit(1); }
  }
  const py = read(LOADER);
  const cleanPy = checkBackfill(py);
  if (cleanPy.length) { console.error(`${LABEL} --selftest FAILED: the live loader should pass`, cleanPy); process.exit(1); }
  const pyPlants = [
    ["applied because the company is in an apply log", py.replace('"decision": decision}', '"decision": "applied" if cid in touched else decision}')],
    ["a second place sets applied", py + '\ndef force(row):\n    row["decision"] = "applied"\n'],
    ["decision_for returns applied without the comparison", py.replace(/\n    if on_file_equal\(kind, found, on_file\)[^\n]*\n/, "\n    if kind:\n")],
    ["the conflict path marks applied itself", py.replace('if decision == "queued":', 'if decision == "queued":\n            decision = \'applied\'')],
    ["the loader is gone", ""],
  ];
  for (const [what, text] of pyPlants) {
    if (text === py) { console.error(`${LABEL} --selftest FAILED: plant "${what}" changed nothing`); process.exit(1); }
    if (!checkBackfill(text).length) { console.error(`${LABEL} --selftest FAILED: did not catch "${what}"`); process.exit(1); }
  }
  console.log(`${LABEL} --selftest OK (${plants.length} plants caught, ${typePlants.length} source-type plants caught, ${pyPlants.length} backfill plants caught)`);
  process.exit(0);
}

const { sources, routes, migration } = live();
const types = liveTypes();
const fails = [...check(sources, routes, migration), ...checkSourceTypes(types.rules, types.service, types.migrations), ...checkBackfill(read(LOADER))];
if (fails.length) { console.error(`${LABEL} FAIL:\n  - ${fails.join("\n  - ")}`); process.exit(1); }
console.log(`${LABEL} OK — ${sources.length} file(s) touch the ledger; insert + read + decision only; ${sourceTypeLists(types.rules, types.service, types.migrations).check.length} source types, same in rules, service and CHECK; backfill marks applied only behind the on-file comparison`);
