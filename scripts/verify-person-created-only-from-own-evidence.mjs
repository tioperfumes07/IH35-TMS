#!/usr/bin/env node
/**
 * verify-person-created-only-from-own-evidence — ROUND 179.6 (a found name on a company with no people creates the person). Fails CI if
 * the drain could create a person:
 *   1. without own evidence — createPeople no longer runs ownEvidenceBlocker, or ownEvidenceBlocker no longer requires an own source
 *      (own_site / own_social / registry / linkedin; never google_place, never owner_mail), an evidence_url, and that url on the company's
 *      own registrable domain;
 *   2. from a value the 178.3 stoplist rejects — judge() no longer rejects a refused person_name before createPeople sees the queue;
 *   3. on a company that has a person, or with two competing names — createPeople no longer requires people === 0 or creates when there
 *      is more than one name; or createPersonFromQueue no longer re-counts the company's people under the lock, or creates the person
 *      other than through the owner's addPerson.
 * Self-test: each protection is removed in a planted copy; every plant must be caught.
 * Run: node scripts/verify-person-created-only-from-own-evidence.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-person-created-only-from-own-evidence";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch { return ""; } };
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const fnBody = (src, sig) => { const i = src.indexOf(sig); if (i < 0) return ""; const j = src.indexOf("\n}", i); return src.slice(i, j + 2); };

export function check({ drain, ledger }) {
  const p = [], d = strip(drain), l = strip(ledger);
  // 1. own evidence
  if (!/export const OWN_SOURCES = new Set\(\["own_site", "own_social", "registry", "linkedin"\]\)/.test(d)) p.push("[1] OWN_SOURCES is not exactly own_site / own_social / registry / linkedin");
  const own = fnBody(d, "export function ownEvidenceBlocker(");
  if (!own) p.push("[1] ownEvidenceBlocker is gone");
  else {
    if (!/if \(!OWN_SOURCES\.has\(c\.source_type \?\? ""\)\) return/.test(own)) p.push("[1] ownEvidenceBlocker no longer requires an own source");
    if (!/if \(blank\(c\.source_url\)\) return "no evidence_url"/.test(own)) p.push("[1] ownEvidenceBlocker no longer requires evidence_url");
    if (!/if \(!own\.length\) return/.test(own) || !/if \(!ev \|\| !own\.includes\(ev\)\) return/.test(own)) p.push("[1] ownEvidenceBlocker no longer matches the evidence to the company's own domain");
  }
  const cp = fnBody(d, "function createPeople(");
  if (!cp) p.push("[1] createPeople is gone");
  else {
    if (!/const own = ownEvidenceBlocker\(c, co\);\s*if \(own\) \{ out\.set\(c\.id, \{ decision: "queued"/.test(cp)) p.push("[1] createPeople no longer requires own evidence");
    // 3. no person, one name
    if (!/if \(co\.people !== 0\) continue;/.test(cp)) p.push("[3] createPeople no longer requires a company with no people");
    if (!/if \(personOf\(c, people\) \|\| c\.person_id\)|personOf\(c, people\) \|\| c\.person_id\) continue/.test(cp)) p.push("[3] createPeople could act on a value tied to a person");
    if (!/if \(g\.names\.length > 1\) \{ for \(const n of g\.names\) out\.set\(n\.id, \{ decision: "queued", why: REASON\.compete \}\); continue; \}/.test(cp))
      p.push("[3] two competing names no longer both wait");
    if (!/if \(v\?\.decision !== "queued"\) continue;/.test(cp)) p.push("[2] createPeople could take a value judge() rejected (stoplist / duplicate / same)");
  }
  // 2. stoplist before createPeople
  const iStop = d.indexOf("personNameRefusal(c.value, co)"), iCreate = d.indexOf("createPeople(kept, companies, people, out)");
  if (iStop < 0 || iCreate < 0 || iCreate < iStop) p.push("[2] the 178.3 stoplist does not run before a person is created");
  // 3. owner path, re-checked under the lock
  const cf = fnBody(l, "export async function createPersonFromQueue(");
  if (!cf) p.push("[3] createPersonFromQueue is gone");
  else {
    if (!/count\(\*\)::int AS n FROM perfume\.contact_people WHERE company_id = \$1::uuid AND archived_at IS NULL/.test(cf) || !/if \(n > 0\) throw new QueueDecideError\("field_not_blank"/.test(cf))
      p.push("[3] createPersonFromQueue no longer refuses a company that already has a person");
    if (!/FOR UPDATE/.test(cf)) p.push("[3] createPersonFromQueue no longer locks the company");
    if (!/await addPerson\(/.test(cf) || /INSERT INTO perfume\.contact_people/.test(cf)) p.push("[3] the person is not created through the owner's addPerson");
    if (!/name\.person_id/.test(cf)) p.push("[3] createPersonFromQueue could act on a name tied to a person");
  }
  return p;
}

const src = { drain: read("apps/backend/src/perfume/drain-queue.service.ts"), ledger: read("apps/backend/src/perfume/research-ledger.service.ts") };
const problems = [];
for (const [k, v] of Object.entries(src)) if (!v) problems.push(`[0] ${k} source missing`);
problems.push(...check(src));
const PLANTS = [
  ["create without own evidence", { ...src, drain: src.drain.replace("const own = ownEvidenceBlocker(c, co);", "const own = null as string | null;") }],
  ["google_place in own sources", { ...src, drain: src.drain.replace('export const OWN_SOURCES = new Set(["own_site", "own_social", "registry", "linkedin"])', 'export const OWN_SOURCES = new Set(["own_site", "own_social", "registry", "linkedin", "google_place"])') }],
  ["host test dropped", { ...src, drain: src.drain.replace('if (!ev || !own.includes(ev)) return "evidence_url', 'if (false) return "evidence_url') }],
  ["create on a company with people", { ...src, drain: src.drain.replace("if (co.people !== 0) continue;", "") }],
  ["competing names create", { ...src, drain: src.drain.replace("if (g.names.length > 1) {", "if (false) {") }],
  ["stoplisted value reaches create", { ...src, drain: src.drain.replace('if (v?.decision !== "queued") continue;', "") }],
  ["owner path skips the people count", { ...src, ledger: src.ledger.replace('if (n > 0) throw new QueueDecideError("field_not_blank"', 'if (false) throw new QueueDecideError("field_not_blank"') }],
];
if (!problems.length) for (const [name, s] of PLANTS) if (!check(s).length) problems.push(`[self-test] plant "${name}" was not caught`);
if (problems.length) { console.error(`[${LABEL}] FAIL`); for (const x of problems) console.error("  " + x); process.exit(1); }
console.log(`[${LABEL}] OK — a person is created only from an own-domain, stoplist-clean name, on a company with no people, one name, through addPerson (${PLANTS.length} plants caught)`);
