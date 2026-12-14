#!/usr/bin/env node
/**
 * PEOPLE MERGE-ONE (ROUND 167.1b, owner 12-14-2026 16:55 CT) — POST /api/v1/perfume/people/merge-one { keep, ids[] } merges people
 * of ONE company into one person, keeping every phone, email, title and the history. Append-only: merged people are archived,
 * never deleted.
 *
 * Fails when:
 *   1. the route is gone or stops being owner-only, or stops refusing people of different companies;
 *   2. the service (or the pair merge it uses) issues a DELETE, stops archiving, stops writing the person_merged event,
 *      stops moving the phone cards, or stops keeping every email / phone;
 *   3. betterName / allTitles, run on fixed cases, drop the full name or a title.
 * Run: node scripts/verify-people-merge-one.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LABEL = "verify-people-merge-one";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVICE = "apps/backend/src/perfume/people-merge-one.service.ts";
const PAIR = "apps/backend/src/perfume/person-duplicates.service.ts";
const ROUTES = "apps/backend/src/perfume/contacts.routes.ts";
export const CASES = [["betterName", ["Nithin", "Nithin Muktesh"], "Nithin Muktesh"], ["betterName", ["Zach", "Zach Shifflett"], "Zach Shifflett"],
  ["betterName", ["Zach Shifflett", "Acme Zach"], "Zach Shifflett"], ["allTitles", [["Sales", "Director", "sales"]], "Sales / Director"]];

export function staticChecks(read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8")) {
  const f = [];
  const t = (p) => { try { return read(p); } catch { f.push(`${p}: missing`); return ""; } };
  const svc = t(SERVICE), routes = t(ROUTES);
  const pairFn = (t(PAIR).match(/export async function mergePeoplePair[\s\S]*?\n}\n/) ?? [""])[0];
  if (!/app\.post\("\/api\/v1\/perfume\/people\/merge-one"[\s\S]{0,200}ownerOnly\(/.test(routes)) f.push(`${ROUTES}: POST /api/v1/perfume/people/merge-one is gone or not owner-only`);
  for (const [src, name] of [[svc, SERVICE], [pairFn, `${PAIR} mergePeoplePair`]]) if (/\bDELETE\s+FROM\b/i.test(src)) f.push(`${name}: deletes rows — merged people must be archived`);
  if (!/different_companies/.test(svc)) f.push(`${SERVICE}: no longer refuses people of different companies`);
  if (!/mergePeoplePair\(/.test(svc)) f.push(`${SERVICE}: no longer merges through mergePeoplePair`);
  if (!/action: "person_merged"/.test(svc)) f.push(`${SERVICE}: no longer writes the person_merged event`);
  if (!/SET archived_at = now\(\)/.test(pairFn)) f.push(`${PAIR}: mergePeoplePair no longer archives the merged person`);
  if (!/phone_contacts SET assigned_person_id/.test(pairFn)) f.push(`${PAIR}: mergePeoplePair no longer moves the phone cards`);
  if (!/other_emails = \$5::text\[\], phones = \$6::text\[\]/.test(pairFn)) f.push(`${PAIR}: mergePeoplePair no longer keeps every email and phone`);
  return f;
}

function runCases() {
  const tsx = path.join(ROOT, "node_modules/.bin/tsx");
  if (!fs.existsSync(tsx)) return [`${LABEL}: node_modules/.bin/tsx is missing (npm ci first)`];
  const code = `(async () => { const m = await import(${JSON.stringify(path.join(ROOT, SERVICE))});
console.log(JSON.stringify(${JSON.stringify(CASES)}.map(([fn, args]) => m[fn](...args)))); })();`;
  const r = spawnSync(tsx, ["--eval", code], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) return [`${LABEL}: the service could not be run: ${(r.stderr || r.stdout).slice(0, 400)}`];
  const out = JSON.parse(r.stdout.trim().split("\n").pop());
  return out.flatMap((v, i) => (v === CASES[i][2] ? [] : [`${SERVICE}: ${CASES[i][0]}(${JSON.stringify(CASES[i][1])}) = ${JSON.stringify(v)}, expected ${JSON.stringify(CASES[i][2])}`]));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const failures = [...staticChecks(), ...runCases()];
  if (failures.length) { console.error(`${LABEL}: FAIL (${failures.length})`); for (const x of failures) console.error(`  - ${x}`); process.exit(1); }
  console.log(`${LABEL}: OK — route owner-only, archive not delete, every phone/email/title kept, ${CASES.length} name/title cases`);
}
