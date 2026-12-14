#!/usr/bin/env node
/**
 * GOOGLE-PLACE ACCEPT RULE (ROUND 162.3, owner 12-14-2026) — a Google business listing is written to a company only when
 * the rule googlePlaceVerdict() (apps/backend/src/perfume/contact-match.rules.ts) accepts it: same website domain, OR same
 * phone (last 8 digits), OR same name + same city (state / country when no city on file). A listing with a DIFFERENT site
 * and NO phone match can never be applied, even with the same name in the same city.
 *
 * Fails when:
 *   1. the rule, run on fixed cases, accepts a listing with a different site and no phone match, or misses a plain accept;
 *   2. the generic candidates route stops refusing source_type google_place (only the engine's google-place route, which
 *      runs the rule, may store those rows);
 *   3. the google-place service gives the apply score to anything but a listing the rule accepted, or offers a field that
 *      is not blank on file;
 *   4. the route or the migration (source_type google_place, the engine's trigger list) goes missing.
 * Run: node scripts/verify-google-place-accept-rule.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LABEL = "verify-google-place-accept-rule";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RULES = "apps/backend/src/perfume/contact-match.rules.ts";
const SERVICE = "apps/backend/src/perfume/research-engine-google-place.service.ts";
const LEDGER_ROUTES = "apps/backend/src/perfume/research-ledger.routes.ts";
const LEDGER_SERVICE = "apps/backend/src/perfume/research-ledger.service.ts";
const ENGINE_ROUTES = "apps/backend/src/perfume/research-engine.routes.ts";
const MIGRATION = "db/migrations/202617850900_perfume_research_ledger_google_place.sql";

/** [name, company, listing, expected accept, expected by] */
export const CASES = [
  ["different site, no phone, same name + city → never applied",
    { name: "Acme Perfumes", website: "acmeperfumes.com", phones: ["(956) 555-0101"], city: "Laredo" },
    { name: "Acme Perfumes", website: "https://acme-fragrance.mx", phone: "(956) 555-9999", city: "Laredo" }, false, null],
  ["different site, no phone (own mail domain only) → never applied",
    { name: "Acme Perfumes", emails: ["ana@acmeperfumes.com"], city: "Laredo" },
    { name: "Acme Perfumes", website: "https://www.other-acme.com", city: "Laredo" }, false, null],
  ["same site → applied by site",
    { name: "Acme Perfumes", emails: ["ana@acmeperfumes.com"] },
    { name: "Acme Perfumes SA", website: "https://www.acmeperfumes.com/contacto" }, true, "site"],
  ["same phone (last 8) → applied by phone",
    { name: "Acme", phones: ["+52 867 712 3456"] },
    { name: "Perfumería Acme", phone_intl: "+52 867 712 3456", website: "https://elsewhere.mx" }, true, "phone"],
  ["same name + same city, no site on either side → applied by name_city",
    { name: "Perfumeria Rosales", city: "Reynosa" }, { name: "Perfumería Rosales", city: "Reynosa" }, true, "name_city"],
  ["same name, other city → queued",
    { name: "Perfumeria Rosales", city: "Reynosa" }, { name: "Perfumería Rosales", city: "Monterrey" }, false, null],
  ["trade-words-only name + same city → queued",
    { name: "Perfume Outlet", city: "Laredo" }, { name: "Perfume Outlet", city: "Laredo" }, false, null],
  ["a Facebook page as the listing's website is not a different site",
    { name: "Perfumeria Rosales", website: "rosales.mx", city: "Reynosa" },
    { name: "Perfumeria Rosales", website: "https://facebook.com/rosales", city: "Reynosa" }, true, "name_city"],
  ["permanently closed, same site → not applied (a note)",
    { name: "Acme", website: "acme.com" }, { name: "Acme", website: "https://acme.com", business_status: "CLOSED_PERMANENTLY" }, false, "site"],
];

function runCases() {
  const tsx = path.join(ROOT, "node_modules/.bin/tsx");
  if (!fs.existsSync(tsx)) return [`${LABEL}: node_modules/.bin/tsx is missing (npm ci first)`];
  const code = `(async () => { const { googlePlaceVerdict } = await import(${JSON.stringify(path.join(ROOT, RULES))});
const cases = ${JSON.stringify(CASES)};
console.log(JSON.stringify(cases.map(([n, c, l]) => [n, googlePlaceVerdict(c, l)]))); })();`;
  const r = spawnSync(tsx, ["--eval", code], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) return [`${LABEL}: the rule could not be run: ${(r.stderr || r.stdout).slice(0, 400)}`];
  const out = JSON.parse(r.stdout.trim().split("\n").pop());
  const f = [];
  out.forEach(([name, v], i) => {
    const [, , , accept, by] = CASES[i];
    if (v.accept !== accept) f.push(`${RULES}: case "${name}" → accept ${v.accept}, expected ${accept} (${v.reason})`);
    else if (accept && v.by !== by) f.push(`${RULES}: case "${name}" → by ${v.by}, expected ${by}`);
  });
  return f;
}

/** Static checks over the files' text (exported for the test). */
export function checkSources(t) {
  const f = [];
  if (!/export function googlePlaceVerdict\(/.test(t.rules)) f.push(`${RULES}: googlePlaceVerdict() is no longer exported`);
  if (!/ROUTE_ONLY_SOURCE_TYPES[^;]*"google_place"/.test(t.ledgerService)) f.push(`${LEDGER_SERVICE}: google_place is not a route-only source type`);
  if (!/candidates\.some\(\(r\) => ROUTE_ONLY_SOURCE_TYPES\.has\(r\.source_type\)\)/.test(t.ledgerRoutes))
    f.push(`${LEDGER_ROUTES}: POST /research/candidates no longer refuses route-only source types (google_place)`);
  if (!/const score = verdict\.accept \? ACCEPT_SCORE : SHOW_SCORE;/.test(t.service)) f.push(`${SERVICE}: the apply score is no longer tied to verdict.accept`);
  if (!/ACCEPT_SCORE = 9\d;/.test(t.service) || !/SHOW_SCORE = [5-7]\d;/.test(t.service)) f.push(`${SERVICE}: ACCEPT_SCORE must be >= 80 and SHOW_SCORE in the owner's band (50-79)`);
  if (!/blankOnFile\(onFile\)/.test(t.service)) f.push(`${SERVICE}: rows are no longer limited to fields blank on file`);
  if (!/googlePlaceVerdict\(/.test(t.service)) f.push(`${SERVICE}: the listing is no longer judged by googlePlaceVerdict()`);
  if (!/"\/api\/v1\/perfume\/research\/engine\/google-place"[\s\S]{0,200}engineOnly\(/.test(t.engineRoutes)) f.push(`${ENGINE_ROUTES}: the google-place route is missing or not engine-only`);
  if (!t.migration) f.push(`${MIGRATION} is missing`);
  else {
    if (!/source_type IN \([^)]*'google_place'/.test(t.migration)) f.push(`${MIGRATION}: source_type CHECK lacks google_place`);
    if (!/'google_place_id', 'maps_uri'/.test(t.migration)) f.push(`${MIGRATION}: the engine's blank-only trigger list lacks google_place_id / maps_uri`);
  }
  return f;
}

const read = (p) => (fs.existsSync(path.join(ROOT, p)) ? fs.readFileSync(path.join(ROOT, p), "utf8") : "");
export function main() {
  const f = [...checkSources({ rules: read(RULES), service: read(SERVICE), ledgerRoutes: read(LEDGER_ROUTES), ledgerService: read(LEDGER_SERVICE),
    engineRoutes: read(ENGINE_ROUTES), migration: read(MIGRATION) }), ...runCases()];
  if (f.length) { console.error(`${LABEL}: FAIL\n  - ${f.join("\n  - ")}`); return 1; }
  console.log(`${LABEL}: PASS — ${CASES.length} cases; a different site with no phone match is never applied`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
