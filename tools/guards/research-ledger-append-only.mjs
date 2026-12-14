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
 */
import fs from "node:fs";
import path from "node:path";

const LABEL = "research-ledger-append-only";
const SRC = "apps/backend/src";
const ROUTES = "apps/backend/src/perfume/research-ledger.routes.ts";
const SERVICE = "apps/backend/src/perfume/research-ledger.service.ts";
const MIGRATION = "db/migrations/202617800900_perfume_research_ledger.sql";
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
  console.log(`${LABEL} --selftest OK (${plants.length} plants caught)`);
  process.exit(0);
}

const { sources, routes, migration } = live();
const fails = check(sources, routes, migration);
if (fails.length) { console.error(`${LABEL} FAIL:\n  - ${fails.join("\n  - ")}`); process.exit(1); }
console.log(`${LABEL} OK — ${sources.length} file(s) touch the ledger; insert + read + decision only`);
