#!/usr/bin/env node
/**
 * CONTACT CODE IS STABLE (ROUND 176.1 — owner 12-16-2026 05:32 / 05:36 CT). A 5-digit code per COMPANY, the first digit naming the
 * source: 10001-29999 leaked · 30001-49999 his own mail · 50001-69999 his cel contacts only. Seeded once, then FROZEN: a code is
 * permanent, a new company takes the next free number of its band, nothing is ever renumbered.
 *
 * FAILS when
 *   1. a code can be written twice to different companies — the UNIQUE index is gone, or the writer stops taking max + 1 under its lock;
 *   2. an existing non-null code can change — the freeze trigger is gone or loosened, the writer / seed touch a company that has a
 *      code, or ANY app code writes contact_code (the database alone assigns it);
 *   3. a code can fall outside its band — the CHECK ranges drift, or the band test drifts from the list's own source tests
 *      (contacts.service.ts ORIGIN_SQL / how-started.ts NOT_A_SOURCE_HOWS);
 *   4. the code is not shown / found / sorted: companyDisplayName() (backend = frontend) must render "<code> - <name>", search must match
 *      a 5-digit code, the list must sort by it, GET /contacts/:id (SELECT *), the exports and the engine export must carry it;
 *   LIVE (--live NOW.json [--previous BEFORE.json]; each {"<company id>": [code, band]} from the engine export):
 *      a code on two companies, a code outside its band, or a code in BEFORE that changed or vanished in NOW.
 * Run: node scripts/verify-contact-code-stable.mjs [--live now.json [--previous before.json]]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LABEL = "verify-contact-code-stable";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATION = "db/migrations/202617900000_perfume_contact_code.sql";
const P = "apps/backend/src/perfume/";
const HELPER = P + "company-display-name.ts", FE_HELPER = "apps/frontend/src/lib/perfume/companyDisplayName.ts";
export const BANDS = { leaked: [10001, 29999], mail: [30001, 49999], cel: [50001, 69999] };

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== "__tests__") walk(p, out); }
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

export function checkMigration(raw) {
  const sql = raw.replace(/--[^\n]*/g, ""); const f = [];
  if (!/CREATE UNIQUE INDEX IF NOT EXISTS \w+\s+ON perfume\.contact_companies \(contact_code\) WHERE contact_code IS NOT NULL/.test(sql)) f.push(`${MIGRATION}: the UNIQUE index on contact_code is gone`);
  for (const [band, [lo, hi]] of Object.entries(BANDS))
    if (!new RegExp(`contact_code_band = '${band}'\\s+AND contact_code BETWEEN ${lo} AND ${hi}`).test(sql)) f.push(`${MIGRATION}: the CHECK no longer holds ${band} codes to ${lo}-${hi}`);
  const frozen = sql.match(/FUNCTION perfume\.contact_code_frozen\(\)[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
  if (!/IF OLD\.contact_code IS NOT NULL AND \(NEW\.contact_code IS DISTINCT FROM OLD\.contact_code OR NEW\.contact_code_band IS DISTINCT FROM OLD\.contact_code_band\) THEN\s*RAISE EXCEPTION/.test(frozen))
    f.push(`${MIGRATION}: the freeze no longer refuses every change of a code (or its band)`);
  if (!/CREATE TRIGGER zz_contact_code_frozen BEFORE UPDATE ON perfume\.contact_companies/.test(sql)) f.push(`${MIGRATION}: the freeze trigger is not attached`);
  const assign = sql.match(/FUNCTION perfume\.assign_contact_code\(p_company uuid\)[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
  if (!/IF NOT FOUND OR cur IS NOT NULL THEN RETURN cur;/.test(assign)) f.push(`${MIGRATION}: the writer may touch a company that already has a code`);
  if (!/pg_advisory_xact_lock/.test(assign) || !/max\(contact_code\)/.test(assign) || !/\+ 1 INTO nxt/.test(assign)) f.push(`${MIGRATION}: the writer no longer takes the next free number (max + 1) under its lock`);
  if (!/WHERE id = p_company AND contact_code IS NULL/.test(assign)) f.push(`${MIGRATION}: the writer's UPDATE no longer requires a blank code`);
  if (!/UPDATE perfume\.contact_companies co SET contact_code = n\.code[\s\S]*?AND co\.contact_code IS NULL;/.test(sql)) f.push(`${MIGRATION}: the seed may overwrite a code`);
  if (!/row_number\(\) OVER \(PARTITION BY b\.band ORDER BY b\.sort_key, b\.id\)/.test(sql)) f.push(`${MIGRATION}: the seed no longer orders each band by lowest email (name when none)`);
  return f;
}

export function checkBandSql(mig, contacts, how) {
  const f = [];
  const hows = [...(how.match(/NOT_A_SOURCE_HOWS = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const band = mig.match(/FUNCTION perfume\.contact_code_band_of\(p_company uuid\)[\s\S]*?\$\$([\s\S]*?)\$\$/)?.[1] ?? "";
  if (!hows.length || hows.some((h) => !band.includes(`'${h}'`))) f.push(`${MIGRATION}: the band test's enrichment list differs from NOT_A_SOURCE_HOWS (${hows.join(", ")})`);
  for (const k of ["'Leaked email', 'Shared list (Kumar)'", "o.source_kind = 'Phone contact'", "o.source_kind = 'Email' OR o.how IN ('Email signature', 'Email invoice')", "co.source = 'Master Database'"]) {
    if (!contacts.includes(k)) f.push(`${P}contacts.service.ts: ORIGIN_SQL no longer has ${k} — move the band test with it`);
    if (!band.includes(k)) f.push(`${MIGRATION}: the band test lost ${k}`);
  }
  return f;
}

export function staticChecks(read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8")) {
  const f = [];
  const t = (p) => { try { return read(p); } catch { f.push(`${p}: missing`); return ""; } };
  const mig = t(MIGRATION), contacts = t(P + "contacts.service.ts"), how = t(P + "how-started.ts"), routes = t(P + "contacts.routes.ts");
  const leads = t(P + "leads.service.ts"), cexp = t(P + "contacts-export.service.ts"), engine = t(P + "research-engine.service.ts");
  f.push(...checkMigration(mig), ...checkBandSql(mig, contacts, how));
  for (const abs of walk(path.join(ROOT, "apps/backend/src"))) {
    const rel = path.relative(ROOT, abs).split(path.sep).join("/");
    const src = fs.readFileSync(abs, "utf8");
    for (const m of src.matchAll(/`([^`]*)`/g)) {
      const s = m[1];
      if (/\bSET\b[\s\S]*\bcontact_code(_band)?\s*=/.test(s) || /INSERT INTO perfume\.contact_companies\s*\([^)]*\bcontact_code/.test(s))
        f.push(`${rel}: writes contact_code — the database alone assigns a code (perfume.assign_contact_code)`);
    }
  }
  if (!/co\.contact_code = \$\$\{args\.length\}/.test(contacts)) f.push(`${P}contacts.service.ts: search no longer matches a 5-digit code`);
  if (!/q\.sort === "code" \? "co\.contact_code NULLS LAST, co\.name"/.test(contacts)) f.push(`${P}contacts.service.ts: the list no longer sorts by code`);
  if (!/sort: z\.enum\(\["recent", "code"\]\)/.test(routes)) f.push(`${P}contacts.routes.ts: the list no longer takes sort=code`);
  if (!/display_name: companyDisplayName\(co\.name, co\.legal_name, co\.contact_code\)/.test(contacts)) f.push(`${P}contacts.service.ts: GET /contacts/:id does not show the code`);
  if (!/SELECT \* FROM perfume\.contact_companies WHERE id = \$1/.test(contacts)) f.push(`${P}contacts.service.ts: GET /contacts/:id no longer returns every column (contact_code)`);
  if (!/key: "contact_code", header: "Code"/.test(leads) || !/full_name: companyDisplayName\(r\.company, r\.legal_name, r\.contact_code\)/.test(leads)) f.push(`${P}leads.service.ts: the export lost the code`);
  if (!/co\.contact_code/.test(cexp) || !/companyDisplayName\(r\.name, r\.legal_name, r\.contact_code\)/.test(cexp)) f.push(`${P}contacts-export.service.ts: the companies export lost the code`);
  if (!/SELECT id::text, contact_code, name,/.test(engine)) f.push(`${P}research-engine.service.ts: the engine export lost the code`);
  return f;
}

function runCases() {
  const tsx = path.join(ROOT, "node_modules/.bin/tsx");
  if (!fs.existsSync(tsx)) return [`${LABEL}: node_modules/.bin/tsx is missing (npm ci first)`];
  const code = `(async () => { const be = await import(${JSON.stringify(path.join(ROOT, HELPER))}); const fe = await import(${JSON.stringify(path.join(ROOT, FE_HELPER))});
const cases = [["JPA Duty Free", "JPA INTERNATIONAL, LLC", 30412], ["Zeta", null, 10001], ["Zeta", null, null], ["Vanity Trading Inc.", "VANITY TRADING INC", 50002], ["", "Legal Only", "30001"]];
console.log(JSON.stringify(cases.map(([n, l, k]) => [be.companyDisplayName(n, l, k), fe.companyDisplayName(n, l, k)]))); })();`;
  const r = spawnSync(tsx, ["--eval", code], { cwd: ROOT, encoding: "utf8", timeout: 90_000 });
  if (r.status !== 0) return [`${LABEL}: the cases could not be run: ${(r.stderr || r.stdout).slice(0, 400)}`];
  const o = JSON.parse(r.stdout.trim().split("\n").pop()); const f = [];
  const want = ["30412 - JPA INTERNATIONAL, LLC dba JPA Duty Free", "10001 - Zeta", "Zeta", "50002 - Vanity Trading Inc.", "30001 - Legal Only"];
  o.forEach(([b, fe], i) => {
    if (b !== want[i]) f.push(`${HELPER}: shows "${b}", want "${want[i]}"`);
    if (fe !== b) f.push(`${FE_HELPER}: shows "${fe}", the backend "${b}" — one rule`);
  });
  return f;
}

/** now / before: { companyId: [code, band] }. */
export function liveChecks(now, before = null) {
  const f = []; const seen = new Map();
  for (const [id, [code, band]] of Object.entries(now)) {
    if (code == null) continue;
    if (seen.has(code)) f.push(`LIVE: code ${code} is on two companies (${seen.get(code)}, ${id})`); else seen.set(code, id);
    const r = BANDS[band];
    if (!r || code < r[0] || code > r[1]) f.push(`LIVE: code ${code} of ${id} is outside its band (${band})`);
  }
  if (before) for (const [id, [code]] of Object.entries(before)) {
    if (code == null || !(id in now)) continue; // an archived company leaves the engine export; its code is untouched
    if (now[id][0] !== code) f.push(`LIVE: ${id} had code ${code}, now ${now[id][0]} — a code is permanent`);
  }
  return f;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? JSON.parse(fs.readFileSync(process.argv[i + 1], "utf8")) : null; };
  const now = arg("--live"), before = arg("--previous");
  const failures = [...staticChecks(), ...runCases(), ...(now ? liveChecks(now, before) : [])];
  if (failures.length) { console.error(`${LABEL}: FAIL (${failures.length})`); for (const x of failures) console.error(`  - ${x}`); process.exit(1); }
  console.log(`${LABEL}: OK — unique, frozen, in band, assigned by the database only, shown "<code> - <name>" (backend = frontend), searchable and sortable${now ? `; LIVE ${Object.values(now).filter(([c]) => c != null).length} codes` : ""}`);
}
