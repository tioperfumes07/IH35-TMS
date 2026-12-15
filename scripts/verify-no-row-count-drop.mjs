#!/usr/bin/env node
/**
 * L7 — NOTHING IS EVER DELETED (contact research law; ROUND 174.3). A clean-up, dedupe or normalization pass may ARCHIVE, MERGE
 * (= archive + merged_into_id) or LABEL; it never lowers a stored row count. This law held on 12-14: the 90 people merged at 01:35Z
 * were archived, not deleted — the only reason the 5 wrong merges can be put back.
 *
 * Fails when, for any contact table:
 *   1. backend code, a research script or a migration runs DELETE FROM / TRUNCATE on it;
 *   2. a migration grants DELETE (or ALL) on it;
 *   3. a contact table loses its archive column, or the company merge stops archiving (merged_into_id + archived_at);
 *   4. an export comparison (--compare BEFORE.json AFTER.json, engine exports) shows fewer stored rows or stored numbers after.
 * Run: node scripts/verify-no-row-count-drop.mjs [--selftest | --compare BEFORE AFTER]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-no-row-count-drop";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CONTACT_TABLES = ["contact_companies", "contact_people", "phone_contacts", "contact_origins", "company_relations", "research_candidates",
  "research_attempts", "lead_events", "duplicate_candidates", "contact_segments", "contact_uploads", "trade_show_contacts", "person_titles",
  "customer_salespeople", "salespeople"];
const T = CONTACT_TABLES.join("|");
const DELETE_RE = new RegExp(`\\b(DELETE\\s+FROM|TRUNCATE(?:\\s+TABLE)?)\\s+(?:ONLY\\s+)?perfume\\.(${T})\\b`, "i");
const GRANT_RE = new RegExp(`GRANT\\s+[^;]*\\b(DELETE|ALL)\\b[^;]*\\bON\\s+(?:TABLE\\s+)?perfume\\.(${T})\\b`, "i");
const stripSql = (s) => s.replace(/--[^\n]*/g, "");
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
const stripPy = (s) => s.replace(/(^|\s)#[^\n]*/g, "$1");

export function checkFiles(files) {
  const f = [];
  for (const [name, raw] of Object.entries(files)) {
    const src = name.endsWith(".sql") ? stripSql(raw) : name.endsWith(".py") ? stripPy(raw) : stripJs(raw);
    for (const line of src.split("\n")) {
      const d = line.match(DELETE_RE);
      if (d) f.push(`${name}: ${d[1].toUpperCase()} on perfume.${d[2]} — archive, merge or label; never delete`);
    }
    if (name.endsWith(".sql")) for (const g of src.matchAll(new RegExp(GRANT_RE, "gi"))) f.push(`${name}: grants ${g[1].toUpperCase()} on perfume.${g[2]}`);
  }
  return f;
}
export function checkArchive(merge) {
  const s = stripJs(merge);
  const f = [];
  if (!/merged_into_id\s*=/.test(s) || !/archived_at\s*=\s*now\(\)/.test(s)) f.push("company-merge.service.ts: a merge must archive the duplicate (merged_into_id + archived_at), never delete it");
  return f;
}
export function compare(before, after) {
  const count = (e) => ({ rows: (e.people ?? []).length, phones: (e.people ?? []).reduce((n, p) => n + (p.phones ?? []).length, 0) });
  const a = count(before), b = count(after);
  const f = [];
  if (b.rows < a.rows) f.push(`stored people rows dropped ${a.rows} -> ${b.rows}`);
  if (b.phones < a.phones) f.push(`stored phone numbers dropped ${a.phones} -> ${b.phones}`);
  return { before: a, after: b, failures: f };
}

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
function walk(dir, ok) {
  const out = [];
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (!["node_modules", "__pycache__", "tests"].includes(e.name)) out.push(...walk(rel, ok)); }
    else if (ok(e.name)) out.push(rel);
  }
  return out;
}
function load() {
  const files = {};
  for (const p of [...walk("apps/backend/src/perfume", (n) => n.endsWith(".ts") && !n.endsWith(".test.ts")),
    ...walk("scripts/perfume-research", (n) => /\.(py|mjs|ts|sh)$/.test(n)),
    ...walk("db/migrations", (n) => n.endsWith(".sql") && /perfume/.test(n))]) files[p] = read(p);
  return { files, merge: read("apps/backend/src/perfume/company-merge.service.ts") };
}
const all = (x) => [...checkFiles(x.files), ...checkArchive(x.merge)];

function selfTest() {
  const x = load();
  const plants = [
    ["a dedupe deletes people", { ...x, files: { ...x.files, "p.ts": "await c.query(`DELETE FROM perfume.contact_people WHERE id = ANY($1)`, [ids]);" } }],
    ["a script truncates", { ...x, files: { ...x.files, "p.py": "cur.execute('TRUNCATE perfume.phone_contacts')" } }],
    ["a migration grants delete", { ...x, files: { ...x.files, "209999_perfume_x.sql": "GRANT SELECT, DELETE ON perfume.contact_companies TO ih35_app;" } }],
    ["a migration deletes origins", { ...x, files: { ...x.files, "209999_perfume_y.sql": "DELETE FROM perfume.contact_origins o USING x WHERE o.id = x.id;" } }],
    ["a merge that deletes", { ...x, merge: x.merge.replaceAll("archived_at = now()", "deleted = true") }],
  ];
  const missed = plants.filter(([, p]) => all(p).length === 0).map(([n]) => n);
  const c = compare({ people: [{ phones: ["1", "2"] }, { phones: [] }] }, { people: [{ phones: ["1"] }] });
  if (c.failures.length !== 2) missed.push("a dropped row count in --compare");
  if (missed.length) { console.error(`${LABEL} --selftest FAILED — not caught: ${missed.join("; ")}`); return 1; }
  console.log(`${LABEL} --selftest OK — ${plants.length + 1} plants caught`);
  return 0;
}
export function main(argv = process.argv.slice(2)) {
  if (argv.includes("--selftest")) return selfTest();
  const ci = argv.indexOf("--compare");
  if (ci >= 0) {
    const r = compare(JSON.parse(fs.readFileSync(argv[ci + 1], "utf8")), JSON.parse(fs.readFileSync(argv[ci + 2], "utf8")));
    console.log(JSON.stringify({ before: r.before, after: r.after }));
    if (r.failures.length) { console.error(`${LABEL}: FAIL\n  - ${r.failures.join("\n  - ")}`); return 1; }
    console.log(`${LABEL}: PASS — stored rows and numbers did not drop`);
    return 0;
  }
  const x = load();
  const f = all(x);
  if (f.length) { console.error(`${LABEL}: FAIL\n  - ${f.join("\n  - ")}`); return 1; }
  console.log(`${LABEL}: PASS — no DELETE / TRUNCATE / DELETE grant on ${CONTACT_TABLES.length} contact tables across ${Object.keys(x.files).length} files; merges archive`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
