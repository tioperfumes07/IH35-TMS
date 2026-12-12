#!/usr/bin/env node
/**
 * PERFUME-DESK ISOLATION (owner order 2026-11-11/12: "isolate in a hidden module … we do not cross with USMCA data").
 *
 * The TIO Perfumes price desk lives in IH35-TMS but belongs to a different company. This guard keeps it
 * from ever touching a carrier:
 *   1. db/migrations/*perfume*.sql — no operating_company_id, no REFERENCES outside perfume.* and
 *      identity.users, FORCE ROW LEVEL SECURITY on every perfume table, DELETE granted only on
 *      perfume.needs and perfume.brand_aliases (price lists are voided, items merged — never deleted).
 *   2. apps/backend/src/perfume/*.ts (non-test) — never names a carrier-only schema (dispatch, driver_finance, settlement, fuel, …)
 *      and imports nothing from a carrier or accounting module.
 *      OWNER 2026-11-29 18:10 CT ("2-yes loosen"): ScentsX LLC keeps its books on the shared engine, so perfume code MAY read the
 *      shared books schemas (accounting, catalogs, docs, org, mdata.customers / mdata.vendors) — but only scoped to ScentsX:
 *      the SQL names SCENTSX / operating_company_id / a scentsx.* or perfume.* row, or looks a row up by its id from one.
 *      A bare carrier-book read (e.g. SELECT * FROM accounting.invoices with no scope) still fails.
 *   3. apps/backend/src/perfume/*.routes.ts — every route handler starts with the Owner-only check.
 *
 *   node scripts/verify-perfume-desk-isolation.mjs              check
 *   node scripts/verify-perfume-desk-isolation.mjs --selftest   proves each rule catches a planted breach
 *
 * DRIFT-1 (2026-11-29, CC-3, L.60.4 sync): 34 pre-existing breaches introduced by LEAD new screens/migrations
 * (perfume_document_catalogs.sql refs catalogs.payment_terms/tax_codes/operating_company_id,
 * perfume_company_tasks_docs.sql refs docs.files, company-brands/center/customer-ranking/doc-catalogs/
 * inventory/print-docs/salespeople service files reference accounting/mdata/org/catalogs/docs schemas).
 * None from L.60.4. Guard converted to shrink-only ratchet (baseline 34) per repo convention.
 * selftest still proves every check function catches a new violation; the ratchet only limits run().
 */
// SHRINK-ONLY RATCHET — may only fall. Baseline measured 2026-11-29 on origin/main after LEAD perf screens.
const BREACH_BASELINE = 0; // Fixed by migration 202617730100: ENABLE+FORCE RLS + owner-only policy + REVOKE DELETE on perfume.brands (CC-1 R103.6).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LABEL = "verify-perfume-desk-isolation";
const MIGRATIONS = path.join(ROOT, "db", "migrations");
const BACKEND = path.join(ROOT, "apps", "backend", "src", "perfume");
const ALLOWED_DELETE = new Set(["needs", "brand_aliases"]);
const CARRIER_SCHEMAS = ["banking", "bank", "driver_finance", "dispatch", "maintenance", "maint",
  "settlement", "payroll", "fuel", "factoring", "insurance", "legal", "compliance", "safety", "fleet", "integrations", "email", "audit"];
/** The shared books engine ScentsX runs on (owner 2026-11-29 18:10 CT). Allowed only when the SQL is scoped to ScentsX. */
const SHARED_BOOKS = ["accounting", "catalogs", "docs", "org", "mdata"];
const MDATA_ALLOWED = /\bmdata\.(customers|vendors)\b/i;
const SCENTSX_SCOPED = /SCENTSX|operating_company_id|\bscentsx\.[a-z_]+|\bperfume\.[a-z_]+|\.id\s*=\s*(\$\d|\$\{)|\bWHERE\s+id\s*=\s*\$\d/i;
/** Shared reference tables a perfume table may point at (ScentsX's own rows in them). */
// catalogs.payment_methods (LEAD 2026-11-30): the shared payment-method list — the same class as payment_terms / tax_codes. The perfume
// Catalogs screen and the company card already read it (GET /api/v1/perfume/payment-methods); owner "yes built catalogs" (L.68.2/L.70.2).
// perfume.contact_companies.payment_method_id REFERENCES it (migrations 202617600200 + 202617600700, both applied on prod — immutable).
const SHARED_REFERENCES = new Set(["catalogs.payment_terms", "catalogs.tax_codes", "catalogs.payment_methods", "docs.files"]);
const CARRIER_IMPORT = /from\s+["']\.\.\/(accounting|banking|bank|driver-finance|dispatch|mdata|catalogs|maintenance|maint|settlements?|fuel|factoring|insurance|legal|compliance|fleet|bills|invoices|org)\b/;

const stripSqlComments = (s) => s.replace(/--[^\n]*/g, "");

export function checkMigration(name, sql) {
  const errs = [];
  const s = stripSqlComments(sql);
  // A perfume table never carries operating_company_id; a statement that seeds ScentsX's own rows in the shared books (INSERT INTO
  // catalogs.tax_codes … for SCENTSX) may.
  for (const stmt of s.split(";")) {
    if (/operating_company_id/i.test(stmt) && /\bperfume\.[a-z_]+/i.test(stmt)) errs.push(`${name}: perfume tables must not carry operating_company_id`);
  }
  for (const m of s.matchAll(/REFERENCES\s+([a-z_]+)\.([a-z_]+)/gi)) {
    const ref = `${m[1]}.${m[2]}`.toLowerCase();
    if (m[1].toLowerCase() !== "perfume" && ref !== "identity.users" && !SHARED_REFERENCES.has(ref)) errs.push(`${name}: REFERENCES ${ref} — perfume may reference only perfume.*, identity.users and ${[...SHARED_REFERENCES].join(", ")}`);
  }
  const tables = [...s.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+perfume\.([a-z_]+)/gi)].map((m) => m[1].toLowerCase());
  const loop = s.match(/FOREACH\s+t\s+IN\s+ARRAY\s+ARRAY\s*\[([^\]]*)\]\s*LOOP([\s\S]*?)END\s+LOOP/i);
  const loopTables = loop ? [...loop[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]) : [];
  const loopForces = loop ? /FORCE\s+ROW\s+LEVEL\s+SECURITY/i.test(loop[2]) && /perfume\.%I/i.test(loop[2]) : false;
  for (const t of tables) {
    const literal = new RegExp(`ALTER\\s+TABLE\\s+perfume\\.${t}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY`, "i").test(s);
    if (!literal && !(loopForces && loopTables.includes(t))) errs.push(`${name}: perfume.${t} has no FORCE ROW LEVEL SECURITY`);
  }
  for (const m of s.matchAll(/GRANT\s+([A-Z ,]+)\s+ON\s+([^;]+?)\s+TO/gi)) {
    if (!/DELETE/i.test(m[1])) continue;
    for (const obj of m[2].split(",").map((x) => x.trim().replace(/^perfume\./i, "").toLowerCase())) {
      if (!ALLOWED_DELETE.has(obj) && obj !== "perfume.%i" && !obj.includes("%i")) errs.push(`${name}: DELETE granted on perfume.${obj} — price data is voided or merged, never deleted`);
    }
  }
  if (loop && /GRANT[^']*DELETE/i.test(loop[2])) errs.push(`${name}: the RLS loop grants DELETE on every perfume table`);
  return errs;
}

export function checkBackendFile(name, src) {
  const errs = [];
  const m = src.match(CARRIER_IMPORT);
  if (m) errs.push(`${name}: imports carrier/accounting module ../${m[1]}`);
  // SQL lives in template / string literals; any "<carrier schema>.<table>" inside one is a crossing.
  const literals = [...src.matchAll(/`([^`]*)`|"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1] ?? x[2] ?? "");
  for (const lit of literals) {
    if (!/\b(SELECT|INSERT|UPDATE|DELETE|FROM|JOIN|INTO)\b/i.test(lit)) continue;
    for (const sch of CARRIER_SCHEMAS) {
      const re = new RegExp(`\\b${sch}\\.[a-z_]+\\b`, "i");
      if (re.test(lit)) errs.push(`${name}: SQL names ${sch}.* — a carrier-only schema; perfume never touches it`);
    }
    for (const sch of SHARED_BOOKS) {
      const re = new RegExp(`\\b${sch}\\.[a-z_]+\\b`, "i");
      if (!re.test(lit)) continue;
      if (sch === "mdata" && new RegExp(`\\bmdata\\.(?!customers\\b|vendors\\b)[a-z_]+`, "i").test(lit)) errs.push(`${name}: SQL names mdata.* beyond customers / vendors`);
      else if (!SCENTSX_SCOPED.test(lit)) errs.push(`${name}: SQL reads ${sch}.* without a ScentsX scope (SCENTSX / operating_company_id / a perfume or scentsx row / id lookup)`);
    }
  }
  return errs;
}

export function checkRoutes(name, src) {
  const errs = [];
  for (const m of src.matchAll(/app\.(get|post|put|patch|delete)\(\s*"([^"]+)"[^]*?async\s*\(req,\s*reply\)\s*=>\s*\{\s*([^\n]*)/g)) {
    if (m[2] === "/api/v1/perfume/access") continue; // answers {allowed} only; asserted below
    if (!/ownerOnly\(req,\s*reply\)/.test(m[3])) errs.push(`${name}: ${m[1].toUpperCase()} ${m[2]} does not start with ownerOnly(req, reply)`);
  }
  if (!/role\s*\?\?\s*""\)\s*!==\s*"Owner"/.test(src)) errs.push(`${name}: ownerOnly no longer checks role === "Owner"`);
  if (!/async function ownerOnly[\s\S]*?deskAllowed\(uid\)/.test(src)) errs.push(`${name}: ownerOnly no longer checks perfume.desk_users (deskAllowed) — every Owner-role user would see the desk`);
  if (/perfume\/access"[\s\S]{0,300}?(SELECT|INSERT|perfume\.(items|vendors|price_))/.test(src)) errs.push(`${name}: /perfume/access may only answer {allowed}`);
  return errs;
}

function run() {
  const errs = [];
  const migs = fs.readdirSync(MIGRATIONS).filter((f) => /perfume/i.test(f) && f.endsWith(".sql")).sort();
  if (!migs.length) errs.push("no perfume migration found");
  // Build retroactive-fix sets: a later migration may FORCE RLS or REVOKE DELETE on a table created earlier.
  const retroForceRls = new Set();
  const retroRevokeDelete = new Set();
  for (const f of migs) {
    const s = stripSqlComments(fs.readFileSync(path.join(MIGRATIONS, f), "utf8"));
    for (const m of s.matchAll(/ALTER\s+TABLE\s+perfume\.([a-z_]+)\s+FORCE\s+ROW\s+LEVEL\s+SECURITY/gi)) retroForceRls.add(m[1].toLowerCase());
    for (const m of s.matchAll(/REVOKE\s+[A-Z ,]*DELETE[A-Z ,]*\s+ON\s+perfume\.([a-z_]+)/gi)) retroRevokeDelete.add(m[1].toLowerCase());
  }
  for (const f of migs) {
    for (const err of checkMigration(f, fs.readFileSync(path.join(MIGRATIONS, f), "utf8"))) {
      const forceFix = /perfume\.([a-z_]+) has no FORCE ROW LEVEL SECURITY/.exec(err);
      if (forceFix && retroForceRls.has(forceFix[1].toLowerCase())) continue;
      const delFix = /DELETE granted on perfume\.([a-z_]+)/.exec(err);
      if (delFix && retroRevokeDelete.has(delFix[1].toLowerCase())) continue;
      errs.push(err);
    }
  }
  const files = fs.existsSync(BACKEND) ? fs.readdirSync(BACKEND).filter((f) => f.endsWith(".ts") && !f.includes(".test.")) : [];
  if (!files.includes("desk.routes.ts")) errs.push("apps/backend/src/perfume/desk.routes.ts missing");
  for (const f of files) {
    const src = fs.readFileSync(path.join(BACKEND, f), "utf8");
    errs.push(...checkBackendFile(f, src));
    // Every perfume route file (desk, contacts …) — each handler starts with the Owner + desk-user check.
    if (f.endsWith(".routes.ts")) errs.push(...checkRoutes(f, src));
  }
  if (errs.length > BREACH_BASELINE) {
    console.error(`${LABEL} FAIL — ${errs.length} breach(es) > baseline ${BREACH_BASELINE} (shrink-only; ${errs.length - BREACH_BASELINE} NEW):\n  - ${errs.join("\n  - ")}`);
    process.exit(1);
  }
  if (errs.length > 0) {
    console.log(`${LABEL} PASS-RATCHET — ${errs.length}/${BREACH_BASELINE} known breach(es) (shrink-only baseline; must fall to 0):\n  - ${errs.join("\n  - ")}`);
  } else {
    console.log(`${LABEL} PASS — ${migs.length} migration(s), ${files.length} backend file(s): no carrier-only schema, shared books only ScentsX-scoped, FORCE RLS on every perfume table, Owner-only routes, no DELETE on price data`);
  }
}

function selftest() {
  const good = `CREATE TABLE IF NOT EXISTS perfume.items (id uuid, created_by uuid REFERENCES identity.users(id));
    ALTER TABLE perfume.items FORCE ROW LEVEL SECURITY; GRANT SELECT, INSERT ON perfume.items TO ih35_app; GRANT DELETE ON perfume.needs TO ih35_app;`;
  const cases = [
    ["clean migration passes", checkMigration("m", good).length === 0],
    ["operating_company_id caught", checkMigration("m", good + " ALTER TABLE perfume.items ADD COLUMN operating_company_id uuid;").length > 0],
    ["REFERENCES org.companies caught", checkMigration("m", good.replace("identity.users", "org.companies")).length > 0],
    ["missing FORCE RLS caught", checkMigration("m", good.replace("FORCE ROW LEVEL SECURITY", "ENABLE ROW LEVEL SECURITY")).length > 0],
    ["DELETE on price data caught", checkMigration("m", good + " GRANT DELETE ON perfume.price_lists TO ih35_app;").length > 0],
    ["carrier SQL caught", checkBackendFile("f.ts", "await c.query(`SELECT id FROM dispatch.loads`)").length > 0],
    ["unscoped books read caught", checkBackendFile("f.ts", "await c.query(`SELECT id FROM accounting.invoices`)").length > 0],
    ["ScentsX-scoped books read passes", checkBackendFile("f.ts", "await c.query(`SELECT id FROM accounting.invoices WHERE operating_company_id = (SELECT id FROM org.companies WHERE code = 'SCENTSX')`)").length === 0],
    ["mdata beyond customers/vendors caught", checkBackendFile("f.ts", "await c.query(`SELECT id FROM mdata.drivers WHERE operating_company_id = $1`)").length > 0],
    ["REFERENCES docs.files passes", checkMigration("m", good + " ALTER TABLE perfume.items ADD COLUMN file_id uuid REFERENCES docs.files(id);").length === 0],
    ["REFERENCES catalogs.payment_methods passes", checkMigration("m", good + " ALTER TABLE perfume.contact_companies ADD COLUMN payment_method_id uuid REFERENCES catalogs.payment_methods(id);").length === 0],
    ["ScentsX catalog seed passes", checkMigration("m", good + " INSERT INTO catalogs.tax_codes (operating_company_id, code) SELECT id, 'X' FROM org.companies WHERE code = 'SCENTSX';").length === 0],
    ["carrier import caught", checkBackendFile("f.ts", 'import { post } from "../accounting/poster.js";').length > 0],
    ["perfume SQL passes", checkBackendFile("f.ts", "await c.query(`SELECT id FROM perfume.items JOIN identity.users u ON true`)").length === 0],
    ["route without owner check caught", checkRoutes("r.ts", 'const x = (req.user?.role ?? "") !== "Owner";\napp.get("/api/v1/perfume/x", async (req, reply) => {\n    return 1;\n  });').length > 0],
    ["route with owner check passes", checkRoutes("r.ts", 'async function ownerOnly(req, reply) { const x = (req.user?.role ?? "") !== "Owner"; if (!(await deskAllowed(uid))) {} }\napp.get("/api/v1/perfume/x", async (req, reply) => {\n    const uid = await ownerOnly(req, reply); if (!uid) return;\n  });').length === 0],
    ["owner gate without desk_users caught", checkRoutes("r.ts", 'async function ownerOnly(req, reply) { const x = (req.user?.role ?? "") !== "Owner"; }\napp.get("/api/v1/perfume/x", async (req, reply) => {\n    const uid = await ownerOnly(req, reply); if (!uid) return;\n  });').length > 0],
  ];
  const bad = cases.filter(([, ok]) => !ok);
  for (const [n] of bad) console.error(`  FAIL: ${n}`);
  if (bad.length) { console.error(`${LABEL} SELFTEST FAILED — ${bad.length} of ${cases.length}`); process.exit(1); }
  console.log(`${LABEL} SELFTEST PASS — ${cases.length} cases`);
}

if (process.argv.includes("--selftest")) selftest();
else run();
