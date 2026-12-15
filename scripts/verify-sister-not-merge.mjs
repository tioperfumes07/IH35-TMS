#!/usr/bin/env node
/**
 * SISTER-NOT-MERGE (ROUND 168.3, owner 12-14-2026 16:38 CT: "sister companies are not merged into one, they are sister companies").
 * Two companies that share an owner, a group, an address or a phone are LINKED (perfume.company_relations), never merged.
 *
 * Fails when:
 *   1. the relations service merges, archives or moves anything (merged_into_id, mergeCompanies, archived_at on a company, a person moved);
 *   2. a voided relation can still show (listRelations without voided_at IS NULL);
 *   3. the duplicate finder suggests a linked pair again, or stops offering "Link as sister companies" first for different names / domains
 *      (firstAction run on fixed cases);
 *   4. the engine can link: its route calls anything but proposeRelation, or its insert policy is not a bare proposal;
 *   5. the migration lets a relation be deleted;
 *   6. the Similar names screen loses its "link, do not merge" action or the company card loses its sister block.
 * Run: node scripts/verify-sister-not-merge.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LABEL = "verify-sister-not-merge";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const F = {
  service: "apps/backend/src/perfume/company-relations.service.ts",
  detector: "apps/backend/src/perfume/duplicate-detector.service.ts",
  engineRoutes: "apps/backend/src/perfume/research-engine.routes.ts",
  migration: "db/migrations/202617860900_perfume_company_relations.sql",
  screen: "apps/frontend/src/pages/perfume/PerfumeDupRecommendations.tsx",
  card: "apps/frontend/src/pages/perfume/PerfumeCompanyProfile.tsx",
};
export const CASES = [
  ["different own mail domains → sister", { name: "RS Trading", domain: "rstrading.com" }, { name: "RS Trading", domain: "libertyperfumes.com" }, "sister"],
  ["different legal names → sister", { name: "RS Trading" }, { name: "Liberty Perfumes Inc." }, "sister"],
  ["same name, one free-mail domain → merge", { name: "Acme Perfumes LLC", domain: "gmail.com" }, { name: "Acme Perfumes", domain: "acmeperfumes.com" }, "merge"],
  ["same name, same own domain → merge", { name: "Acme Perfumes", domain: "acmeperfumes.com" }, { name: "ACME PERFUMES INC", domain: "www.acmeperfumes.com" }, "merge"],
];

const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
export function checkSources(t) {
  const f = [];
  const svc = strip(t.service);
  if (/SET[^`;]*\b(merged_into_id|archived_at|merged_at)\s*=|mergeCompanies\(|UPDATE perfume\.contact_companies/.test(svc)) f.push(`${F.service}: the relations service merges or archives a company`);
  if (/UPDATE perfume\.contact_people|movePerson/.test(svc)) f.push(`${F.service}: the relations service moves people`);
  if (/DELETE FROM perfume\.company_relations/i.test(svc)) f.push(`${F.service}: deletes a relation (void it)`);
  const list = svc.match(/export async function listRelations[\s\S]*?\n}/)?.[0] ?? "";
  if (!/r\.voided_at IS NULL/.test(list)) f.push(`${F.service}: listRelations shows voided relations`);
  const det = strip(t.detector);
  if ((det.match(/FROM perfume\.company_relations r/g) ?? []).length < 2) f.push(`${F.detector}: the scan and the list must both leave out linked pairs`);
  if (!/first_action: firstAction\(/.test(det)) f.push(`${F.detector}: suggestions no longer carry firstAction()`);
  const eng = t.engineRoutes.match(/relation-proposal[\s\S]*?\n  \}\);/)?.[0] ?? "";
  if (!/proposeRelation\(/.test(eng) || /linkCompanies|decideRelation|voidRelation/.test(eng)) f.push(`${F.engineRoutes}: the engine's relation route must only propose`);
  const sql = t.migration.replace(/--[^\n]*/g, "");
  if (!sql) f.push(`${F.migration} is missing`);
  else {
    if (/GRANT[^;]*\bDELETE\b[^;]*company_relations/i.test(sql)) f.push(`${F.migration}: grants DELETE on company_relations`);
    if (!/IF TG_OP = 'DELETE' THEN\s+RAISE EXCEPTION/.test(sql)) f.push(`${F.migration}: the guard trigger must refuse DELETE`);
    const ins = sql.match(/CREATE POLICY company_relations_engine_propose[\s\S]*?;/)?.[0] ?? "";
    if (!/status = 'proposed'/.test(ins) || !/proposed_by = 'engine'/.test(ins)) f.push(`${F.migration}: the engine's insert must be a proposal only`);
    if (/CREATE POLICY \w+ ON perfume\.company_relations FOR (UPDATE|ALL|DELETE)[^;]*is_research_engine/.test(sql)) f.push(`${F.migration}: the engine may change a relation`);
  }
  if (!/data-testid="perfume-duprec-one-sister"/.test(t.screen) || !/data-testid="perfume-duprec-sister"/.test(t.screen)) f.push(`${F.screen}: the "link, do not merge" action is missing`);
  if (!/<PerfumeCompanyRelations /.test(t.card)) f.push(`${F.card}: the sister companies block is missing from the company card`);
  return f;
}

function runCases() {
  const tsx = path.join(ROOT, "node_modules/.bin/tsx");
  if (!fs.existsSync(tsx)) return [`${LABEL}: node_modules/.bin/tsx is missing (npm ci first)`];
  const code = `(async () => { const { firstAction } = await import(${JSON.stringify(path.join(ROOT, F.service))});
console.log(JSON.stringify(${JSON.stringify(CASES)}.map(([n, a, b]) => [n, firstAction(a, b)]))); })();`;
  const r = spawnSync(tsx, ["--eval", code], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) return [`${LABEL}: firstAction could not be run: ${(r.stderr || r.stdout).slice(0, 400)}`];
  return JSON.parse(r.stdout.trim().split("\n").pop()).flatMap(([n, got], i) => (got === CASES[i][3] ? [] : [`${F.service}: case "${n}" → ${got}, expected ${CASES[i][3]}`]));
}

const read = (p) => (fs.existsSync(path.join(ROOT, p)) ? fs.readFileSync(path.join(ROOT, p), "utf8") : "");
function selfTest() {
  const t = Object.fromEntries(Object.entries(F).map(([k, p]) => [k, read(p)]));
  const plants = [
    ["a relation that merges", { ...t, service: t.service + "\nconst x = `UPDATE perfume.contact_companies SET merged_into_id = $1`;" }],
    ["a relation that archives", { ...t, service: t.service + "\nconst y = `UPDATE perfume.x SET archived_at = now()`;" }],
    ["voided relations shown", { ...t, service: t.service.replace("r.voided_at IS NULL AND r.status <> 'declined'", "r.status <> 'declined'") }],
    ["the engine links", { ...t, engineRoutes: t.engineRoutes.replace("proposeRelation(c, b.data)", "linkCompanies(c, uid, b.data.company_id, b.data)") }],
    ["a relation can be deleted", { ...t, migration: t.migration + "\nGRANT DELETE ON perfume.company_relations TO ih35_app;" }],
    ["the sister button removed", { ...t, screen: t.screen.replaceAll('data-testid="perfume-duprec-one-sister"', "") }],
  ];
  const missed = plants.filter(([, x]) => checkSources(x).length === 0).map(([n]) => n);
  if (missed.length) { console.error(`${LABEL} --selftest FAILED — not caught: ${missed.join("; ")}`); return 1; }
  console.log(`${LABEL} --selftest OK — ${plants.length} plants caught`);
  return 0;
}
export function main() {
  if (process.argv.includes("--selftest")) return selfTest();
  const t = Object.fromEntries(Object.entries(F).map(([k, p]) => [k, read(p)]));
  const f = [...checkSources(t), ...runCases()];
  if (f.length) { console.error(`${LABEL}: FAIL\n  - ${f.join("\n  - ")}`); return 1; }
  console.log(`${LABEL}: PASS — sister companies are linked, never merged; ${CASES.length} first-action cases`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
