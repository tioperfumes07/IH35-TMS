#!/usr/bin/env node
/**
 * Guard: perfume backend SQL must not read or write a column that no migration creates.
 *
 * Owner 12-11-2026 20:30 CT: "find all root issues … so the app is fully reliable". Measured in Sentry the same day — the only
 * two live errors in 24 h were one class: code shipped before the schema it uses.
 *   IH35-TMS-PROD-75  POST /api/v1/perfume/people/linkedin → "column p.linkedin_url does not exist" (PR #30558 shipped the
 *                     service without its migration; fixed by migration 202617740100 in #30560).
 *   IH35-TMS-PROD-74  testers export → "permission denied for table hk_sales_lines" (grant class — verify-perfume-desk-isolation).
 * verify-backend-column-references.mjs only covered identity.users. This guard covers every perfume.* table.
 *
 * How: every SQL template literal under apps/backend/src/perfume is read; inside ONE literal, `FROM|JOIN|UPDATE|INTO perfume.<t> [AS] <a>`
 * binds the alias <a> to table <t> for that literal only (so "p" means contact_people in one query and something else in another).
 * Columns checked: <a>.<col>, perfume.<t>.<col>, the column list of INSERT INTO perfume.<t> (…), and the targets of
 * UPDATE perfume.<t> SET col = …. Known columns = CREATE TABLE bodies + ALTER TABLE … ADD COLUMN across db/migrations (+ RENAME).
 * --selftest proves it catches the exact #30558 defect and passes once the migration exists.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DEFAULT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir, pred, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, pred, out); else if (pred(f)) out.push(f);
  }
  return out;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
const SQL_WORDS = new Set(["primary", "unique", "check", "foreign", "constraint", "exclude", "like", "references"]);

/** schema.table → Set(columns) from every migration, in file order. */
export function migrationColumns(migrationsDir) {
  const cols = new Map();
  const get = (t) => { if (!cols.has(t)) cols.set(t, new Set()); return cols.get(t); };
  for (const file of walk(migrationsDir, (f) => f.endsWith(".sql")).sort()) {
    const sql = fs.readFileSync(file, "utf8").replace(/--[^\n]*/g, "");
    for (const m of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(perfume)\.(\w+)\s*\(/gi)) {
      // balanced-paren body
      let i = m.index + m[0].length, depth = 1, body = "";
      while (i < sql.length && depth > 0) { const ch = sql[i]; if (ch === "(") depth++; else if (ch === ")") depth--; if (depth > 0) body += ch; i++; }
      let d = 0, cur = "", parts = [];
      for (const ch of body) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && d === 0) { parts.push(cur); cur = ""; } else cur += ch; }
      parts.push(cur);
      const set = get(`perfume.${m[2].toLowerCase()}`);
      for (const p of parts) {
        const w = p.trim().split(/\s+/)[0]?.replace(/"/g, "").toLowerCase();
        if (w && IDENT.test(w) && !SQL_WORDS.has(w)) set.add(w);
      }
    }
    for (const block of sql.split(/(?=ALTER\s+TABLE\s)/i)) {
      const h = block.match(/^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(perfume)\.(\w+)/i);
      if (!h) continue;
      const set = get(`perfume.${h[2].toLowerCase()}`);
      const stmt = block.split(";")[0];
      for (const a of stmt.matchAll(/ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"?([a-z_][a-z0-9_]*)"?/gi)) {
        const w = a[1].toLowerCase(); if (!SQL_WORDS.has(w)) set.add(w);
      }
      for (const r of stmt.matchAll(/RENAME\s+COLUMN\s+"?(\w+)"?\s+TO\s+"?(\w+)"?/gi)) { set.delete(r[1].toLowerCase()); set.add(r[2].toLowerCase()); }
    }
  }
  return cols;
}

const literals = (src) => [...src.matchAll(/`((?:[^`\\]|\\.)*)`/gs)].map((m) => m[1]);

/** [{table, column}] referenced in one SQL literal. */
export function references(sql) {
  const out = [];
  const s = sql.replace(/\$\{[^}]*\}/g, " ");
  const alias = new Map();
  for (const m of s.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+perfume\.(\w+)(?:\s+(?:AS\s+)?([a-z_]\w*))?/gi)) {
    const t = `perfume.${m[1].toLowerCase()}`;
    const a = m[2]?.toLowerCase();
    if (a && !/^(on|where|set|join|left|right|inner|full|cross|using|values|select|group|order|limit|returning|as|natural|lateral|default|union)$/.test(a)) alias.set(a, t);
  }
  // An alias bound to anything else anywhere in the same literal (another table, a CTE, a subquery, unnest(...)) is ambiguous: skip it.
  const stop = /^(on|where|set|join|left|right|inner|full|cross|using|values|select|group|order|limit|returning|as|natural|lateral|default|union)$/;
  const other = new Map();
  for (const m of s.matchAll(/\b(?:FROM|JOIN)\s+((?:\w+\.)?\w+|\([^()]*(?:\([^()]*\)[^()]*)*\))\s+(?:AS\s+)?([a-z_]\w*)/gi)) {
    const a = m[2].toLowerCase(); if (stop.test(a)) continue;
    const src = m[1].toLowerCase();
    if (!src.startsWith("perfume.") || (alias.get(a) && alias.get(a) !== src)) other.set(a, true);
    else if (alias.has(a) && alias.get(a) !== src) other.set(a, true);
  }
  for (const m of s.matchAll(/\b([a-z_]\w*)\s+AS\s*(?:MATERIALIZED\s*)?\(/gi)) other.set(m[1].toLowerCase(), true); // CTE names
  const seenBind = new Map();
  for (const m of s.matchAll(/\b(?:FROM|JOIN|UPDATE|INTO)\s+perfume\.(\w+)(?:\s+(?:AS\s+)?([a-z_]\w*))?/gi)) {
    const a = m[2]?.toLowerCase(); if (!a) continue;
    const t = `perfume.${m[1].toLowerCase()}`;
    if (seenBind.has(a) && seenBind.get(a) !== t) other.set(a, true); seenBind.set(a, t);
  }
  for (const a of other.keys()) alias.delete(a);
  for (const [a, t] of alias) for (const m of s.matchAll(new RegExp(`(?<![\\w.])${a}\\.("?)([a-z_][a-z0-9_]*)\\1(?!\\s*\\()`, "gi"))) out.push({ table: t, column: m[2].toLowerCase() });
  for (const m of s.matchAll(/\bperfume\.(\w+)\.([a-z_]\w*)\b/gi)) out.push({ table: `perfume.${m[1].toLowerCase()}`, column: m[2].toLowerCase() });
  for (const m of s.matchAll(/INSERT\s+INTO\s+perfume\.(\w+)\s*\(([^)]*)\)/gi))
    for (const c of m[2].split(",")) { const w = c.trim().replace(/"/g, "").toLowerCase(); if (IDENT.test(w)) out.push({ table: `perfume.${m[1].toLowerCase()}`, column: w }); }
  for (const m of s.matchAll(/UPDATE\s+perfume\.(\w+)(?:\s+(?:AS\s+)?\w+)?\s+SET\s+([\s\S]*?)(?:\bWHERE\b|\bFROM\b|\bRETURNING\b|$)/gi)) {
    let d = 0, cur = ""; const parts = [];
    for (const ch of m[2]) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && d === 0) { parts.push(cur); cur = ""; } else cur += ch; }
    parts.push(cur);
    for (const p of parts) { const w = p.trim().match(/^"?([a-z_][a-z0-9_]*)"?\s*=/i)?.[1]?.toLowerCase(); if (w) out.push({ table: `perfume.${m[1].toLowerCase()}`, column: w }); }
  }
  return out;
}

export function run(root) {
  const known = migrationColumns(path.join(root, "db", "migrations"));
  const failures = new Set();
  for (const file of walk(path.join(root, "apps/backend/src/perfume"), (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
    const src = fs.readFileSync(file, "utf8");
    for (const lit of literals(src)) {
      if (!/\bperfume\./i.test(lit)) continue;
      for (const { table, column } of references(lit)) {
        const cols = known.get(table);
        if (!cols || cols.size === 0) continue; // a view / function / table created outside these patterns — not this guard's call
        if (!cols.has(column)) failures.add(`${path.relative(root, file).split(path.sep).join("/")} references ${table}.${column} — no migration creates it`);
      }
    }
  }
  return [...failures].sort();
}

function selftest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "perfume-colref-"));
  fs.mkdirSync(path.join(dir, "db/migrations"), { recursive: true });
  fs.mkdirSync(path.join(dir, "apps/backend/src/perfume"), { recursive: true });
  fs.writeFileSync(path.join(dir, "db/migrations/0001_people.sql"), "CREATE TABLE perfume.contact_people (id uuid PRIMARY KEY, name text, title text, CHECK (name <> ''));");
  fs.writeFileSync(path.join(dir, "apps/backend/src/perfume/linkedin.service.ts"),
    "export const q = `SELECT p.id, p.title, p.linkedin_url FROM perfume.contact_people p WHERE p.id = $1`;\n" +
    "export const u = `UPDATE perfume.contact_people SET linkedin_title = $2, title = $3 WHERE id = $1`;\n" +
    "export const i = `INSERT INTO perfume.contact_people (id, name, linkedin_location) VALUES ($1, $2, $3)`;\n");
  const before = run(dir);
  const want = ["linkedin_url", "linkedin_title", "linkedin_location"];
  const okBefore = want.every((c) => before.some((f) => f.includes(`perfume.contact_people.${c}`))) && before.length === 3;
  fs.writeFileSync(path.join(dir, "db/migrations/0002_linkedin.sql"),
    "ALTER TABLE perfume.contact_people ADD COLUMN IF NOT EXISTS linkedin_url text;\nALTER TABLE perfume.contact_people ADD COLUMN IF NOT EXISTS linkedin_title text, ADD COLUMN IF NOT EXISTS linkedin_location text;");
  const after = run(dir);
  fs.rmSync(dir, { recursive: true, force: true });
  if (!okBefore || after.length !== 0) {
    console.error("verify-perfume-column-references --selftest FAILED", { before, after });
    process.exit(1);
  }
  console.log("verify-perfume-column-references --selftest PASS — catches the #30558 class (3/3), clean once the migration exists");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (process.argv.includes("--selftest")) selftest();
  else {
    const f = run(ROOT_DEFAULT);
    if (f.length) { console.error(`verify-perfume-column-references — FAILED (${f.length})`); for (const l of f) console.error(`- ${l}`); process.exit(1); }
    console.log("verify-perfume-column-references — OK");
  }
}
