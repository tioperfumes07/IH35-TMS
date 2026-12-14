#!/usr/bin/env node
/**
 * CONTACT-MATCH-RULES (ROUND 133.2, owner order 2026-12-13) — the linking + scoring rules of the Contact Match
 * Engine must keep one NAMED test per real case and per scenario of design section 11 (1-24). A linking error the
 * owner found by hand ("Sunny Malhotra's gmail sat as its own company", "Alex Perfumes El Paso vs Italy") is a rule
 * the engine owns; deleting or renaming its test would let the rule drift with nothing failing.
 *
 * Fails when: a required test name is missing from the test file, a required rule function is no longer exported,
 * the thresholds are not 80 / 50, or the rules module stops being pure (imports a database client).
 */
import fs from "node:fs";

const LABEL = "verify-contact-match-rules";
const RULES = "apps/backend/src/perfume/contact-match.rules.ts";
const TESTS = "apps/backend/src/perfume/contact-match.rules.test.ts";

export const CASES = [
  "Sunny Malhotra gmail → Perfume Perfect", "Ankur card NJ numbers → Nandansons not Price Point", "Avado blank country + 305 + LinkedIn Miami → apply",
  "Île de Beauté .net San Marino vs .ru Russia → split", 'Alex Perfumes El Paso vs Italy → reject "country mismatch"',
  'Duty Free Group vs Vida Duty Free Group → reject "common-word name"', "Bellsouth / Eim provider grouping → reject",
  "Perfume Hut NY on file vs email on Sandusky OH mall page → tenant page wins", "Harish at RS Trading + Liberty → both allowed",
  "Katie Forget 2017/2019/2025 → current = latest", "info@/sales@ → mailbox not person", "typo email .con / proo → linked to valid",
  // Lead review fixes, ROUND 134.2.
  "F1 person-named company of another person is never merged away", "F2 common-word name + country only is queued, not applied",
  "F2 common-word name + same state is applied", "F2 distinctive name + country only is applied (Avado)",
  // Phone-card name rule, ROUND 159.2.
  "159.2 card name with a company word + a person on that company → tier 1 (Edge-Manoj)",
  "159.2 company word only → tier 2 queue when exactly one company carries it; two companies → none",
];
export const SCENARIOS = [
  "§11.01 same name, different companies", "§11.02 one record holds two companies", "§11.03 one company spread over several records",
  "§11.04 person stored as a company", "§11.05 one person, several companies", "§11.06 person changed employer",
  "§11.07 generic mailbox mistaken for a person", "§11.08 a phone card mixing two companies' numbers", "§11.09 shared office line between related companies",
  "§11.10 chain with many stores", "§11.11 no public footprint at all", "§11.12 email with a typo", "§11.13 two sources disagree",
  "§11.14 site dead or changed after we read it", "§11.15 business closed or moved", "§11.16 foreign formats and languages",
  "§11.17 not a perfume business", "§11.18 AI summary or directory says something the page does not", "§11.19 search provider blocks or credit runs out",
  "§11.20 a worker stops, a tab reloads, the Mac link drops", "§11.21 a coder or agent skips steps or invents a value",
  "§11.22 a rule is too strict or too loose", "§11.23 the owner knows something the web does not", "§11.24 wrong automatic write",
];
export const EXPORTS = ["placeOfPhone", "placeOfRecord", "isProviderDomain", "isCommonWordName", "scoreCandidate", "personBelongs", "linkCardByName"];

/** Test titles actually declared with it("…") / it('…') — a name left only in a comment does not count. */
export function testNames(src) {
  const out = new Set();
  for (const m of src.matchAll(/\bit\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g)) out.add(m[2].replace(/\\(.)/g, "$1"));
  return out;
}

export function check({ rules, tests }) {
  const f = [];
  const names = testNames(tests);
  for (const n of [...CASES, ...SCENARIOS]) if (!names.has(n)) f.push(`${TESTS} is missing the test "${n}"`);
  if (names.size < 24) f.push(`${TESTS} has ${names.size} named tests (24 minimum)`);
  if (/\bit\.(skip|todo|only)\(|\bdescribe\.(skip|only)\(/.test(tests)) f.push(`${TESTS} must not skip, todo or focus a test`);
  for (const e of EXPORTS) if (!new RegExp(`export (function|const) ${e}\\b`).test(rules)) f.push(`${RULES} must export ${e}`);
  if (!/THRESHOLD = \{ apply: 80, queue: 50 \}/.test(rules)) f.push(`${RULES} thresholds must be apply 80 / queue 50`);
  if (/from\s+["'](pg|\.\.\/db\b[^"']*|[^"']*pool[^"']*)["']/.test(rules) || /\bquery\(/.test(rules)) f.push(`${RULES} must stay pure: no database import or query`);
  return f;
}

const read = (p) => fs.readFileSync(p, "utf8");
const live = () => ({ rules: read(RULES), tests: read(TESTS) });

if (process.argv.includes("--selftest")) {
  const good = live();
  const clean = check(good);
  if (clean.length) { console.error(`${LABEL} --selftest FAILED: live tree should pass`, clean); process.exit(1); }
  const plants = [
    ["a real-case test renamed", { ...good, tests: good.tests.replace("Sunny Malhotra gmail → Perfume Perfect", "Sunny") }],
    ["a scenario test deleted", { ...good, tests: good.tests.replace('it("§11.19 search provider blocks or credit runs out"', 'function gone("x"') }],
    ["a scenario name left only in a comment", { ...good, tests: good.tests.replace('it("§11.24 wrong automatic write"', '// §11.24 wrong automatic write\n  it("something else"') }],
    ["a test skipped", { ...good, tests: good.tests.replace('it("§11.01', 'it.skip("§11.01') }],
    ["threshold loosened", { ...good, rules: good.rules.replace("apply: 80, queue: 50", "apply: 60, queue: 50") }],
    ["a rule function removed", { ...good, rules: good.rules.replace("export function personBelongs", "function personBelongs") }],
    ["a database import added", { ...good, rules: `import pg from "pg";\n${good.rules}` }],
  ];
  for (const [what, planted] of plants) {
    if (!check(planted).length) { console.error(`${LABEL} --selftest FAILED: did not catch "${what}"`); process.exit(1); }
  }
  console.log(`${LABEL} --selftest OK (${plants.length} planted defects caught)`);
  process.exit(0);
}

const findings = check(live());
if (findings.length) { console.error(`${LABEL} FAILED:\n  - ${findings.join("\n  - ")}`); process.exit(1); }
console.log(`${LABEL} OK — ${CASES.length} real cases + ${SCENARIOS.length} scenarios named in ${TESTS}`);
