#!/usr/bin/env node
/**
 * verify-drain-person-name-not-department — ROUND 179.5 (person_name / person_title / zip / google_place_id / maps_uri join the
 * drain's AUTO_KINDS). Fails CI when the drain could:
 *   1. apply a person_name the 178.3 rule refuses — the drain's personNameRefusal no longer reads DEPARTMENT_STOPLIST from
 *      person-name-from-email.rules.ts, no longer refuses the company's own name / a word of it or its domain, or judge() no longer
 *      rejects a refused name (reason recorded) BEFORE it can reach the apply step;
 *   2. apply a person value onto a person who already has a name / title, onto no person, or onto a person at another company —
 *      applyBlocker's person check or decideQueueCandidate's person branch (field_not_blank, never overwrite) is gone;
 *   3. the 178.3 stoplist itself lost its department words (ventas, compras, gerencia, info, admin, contabilidad, sales, purchasing).
 *   4. (ROUND 179.9) put a title on a person it does not name, write "Name — Title" whole into the title, or apply a title the matcher
 *      only reported (person-title-match.ts names the person or the ambiguity; it stays queued).
 * Self-test: every check is run again on planted copies with the protection removed; each plant must be caught.
 * Run: node scripts/verify-drain-person-name-not-department.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-drain-person-name-not-department";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => { try { return fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch { return ""; } };
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const CORE_DEPARTMENTS = ["ventas", "compras", "gerencia", "info", "admin", "contabilidad", "sales", "purchasing"];

/** All checks, on given sources; returns the problems. */
export function check({ drain, ledger, rules }) {
  const p = [];
  const d = strip(drain), l = strip(ledger), r = strip(rules);
  // 1. the stoplist is the 178.3 one and runs before apply
  if (!/import \{[^}]*DEPARTMENT_STOPLIST[^}]*\} from "\.\/person-name-from-email\.rules\.js"/.test(d)) p.push("[1] the drain does not read DEPARTMENT_STOPLIST from the 178.3 rules");
  if (!/const STOP = new Set<string>\(DEPARTMENT_STOPLIST\)/.test(d)) p.push("[1] the drain's stoplist is not the 178.3 DEPARTMENT_STOPLIST");
  const fn = /export function personNameRefusal\([\s\S]*?\n\}/.exec(d)?.[0] ?? "";
  if (!fn) p.push("[1] personNameRefusal is gone");
  else {
    if (!/words\.find\(\(w\) => STOP\.has\(w\)\)/.test(fn)) p.push("[1] personNameRefusal no longer refuses a department / role word");
    if (!/names\.includes\(squash\(name\)\)/.test(fn)) p.push("[1] personNameRefusal no longer refuses the company's own name");
    if (!/labels\.some/.test(fn)) p.push("[1] personNameRefusal no longer refuses a word of the company's domain");
  }
  if (!/const refused = c\.kind === "person_name" \? personNameRefusal\(c\.value, co\) : null;\s*if \(refused\) out\.set\(c\.id, \{ decision: "rejected", why: "stoplist"/.test(d))
    p.push("[1] judge() no longer rejects a refused person_name with the stoplist reason");
  const iRefuse = d.indexOf("personNameRefusal(c.value, co)"), iLive = d.indexOf("else live.push(c)");
  if (iRefuse < 0 || iLive < 0 || iLive < iRefuse) p.push("[1] a person_name can reach the apply step before the stoplist");
  // 2. blank person field only, only the named person
  if (!/if \(PERSON_KINDS\.has\(c\.kind\)\) \{\s*if \(!person\) return[^;]*;\s*if \(!blank\(personOnFile\(c, person\)\)\) return "field already filled/.test(d))
    p.push("[2] applyBlocker no longer keeps a person value off a person who has a name / title, or off no person");
  if (!/return p && p\.company_id === c\.company_id \? p : undefined/.test(d)) p.push("[2] a person value can land on a person at another company");
  if (!/new Set\(\["person_name", "person_title"\]\)/.test(d)) p.push("[2] PERSON_KINDS changed");
  const br = /cand\.kind in PERSON_FIELD\) \{[\s\S]*?\} else if \(body\.decision === "applied"/.exec(l)?.[0] ?? "";
  if (!br) p.push("[2] decideQueueCandidate has no person branch");
  else {
    if (/overwrite/.test(br)) p.push("[2] decideQueueCandidate's person branch honours overwrite — a name / title on file is never replaced here");
    if (!/throw new QueueDecideError\("field_not_blank"/.test(br)) p.push("[2] decideQueueCandidate's person branch no longer refuses a filled name / title");
    if (!/per\.company_id !== cand\.company_id/.test(br)) p.push("[2] decideQueueCandidate's person branch does not check the person's company");
  }
  // 4. a title belongs to the person it names
  if (!/out\.set\(c\.id, \{ decision: "queued", why: TITLE_BUCKET\[title\.status\], title \}\)/.test(d)) p.push("[4] a matched title no longer stays queued");
  if (!/nameKey\(splitTitle\(t\.value\)\.name\) === nameKey\(name\.value\)/.test(d)) p.push("[4] a created person can take a title that names somebody else");
  if (!/nameKey\(split\.name\) !== nameKey\(per\.name\)\) throw/.test(l) || !/nameKey\(found\.name\) !== nameKey\(name\.value\)\) throw/.test(l)) p.push("[4] the write path no longer refuses a title that names another person");
  if (!/const value = split\?\.title \? split\.title : cand\.value\.trim\(\)/.test(l) || !/\{ \[field\]: value \}/.test(l)) p.push("[4] the whole \"Name — Title\" text could be written as the title");
  // 3. the stoplist words
  const list = /export const DEPARTMENT_STOPLIST = \[([\s\S]*?)\] as const/.exec(r)?.[1] ?? "";
  for (const w of CORE_DEPARTMENTS) if (!new RegExp(`"${w}"`).test(list)) p.push(`[3] DEPARTMENT_STOPLIST lost "${w}"`);
  return p;
}

const src = {
  drain: read("apps/backend/src/perfume/drain-queue.service.ts"),
  ledger: read("apps/backend/src/perfume/research-ledger.service.ts"),
  rules: read("apps/backend/src/perfume/person-name-from-email.rules.ts"),
};
const problems = [];
for (const [k, v] of Object.entries(src)) if (!v) problems.push(`[0] ${k} source missing`);
problems.push(...check(src));

// self-test: each plant removes one protection; the check must catch it
const PLANTS = [
  ["stoplist not consulted", { ...src, drain: src.drain.replace("words.find((w) => STOP.has(w))", "words.find(() => false)") }],
  ["refused name not rejected", { ...src, drain: src.drain.replace('if (refused) out.set(c.id, { decision: "rejected", why: "stoplist"', 'if (false) out.set(c.id, { decision: "rejected", why: "stoplist"') }],
  ["named person overwritten", { ...src, drain: src.drain.replace('if (!blank(personOnFile(c, person))) return "field already filled', 'if (false) return "field already filled') }],
  ["owner path overwrites a name", { ...src, ledger: src.ledger.replace(/(cand\.kind in PERSON_FIELD\) \{)/, "$1 const overwrite = body.overwrite;") }],
  ["matched title applied", { ...src, drain: src.drain.replace('{ decision: "queued", why: TITLE_BUCKET[title.status], title }', '{ decision: "apply", reason: REASON.applied }') }],
  ["title of another person", { ...src, ledger: src.ledger.replace("nameKey(split.name) !== nameKey(per.name)", "false") }],
  ["ventas dropped from stoplist", { ...src, rules: src.rules.replace('"ventas", ', "") }],
];
if (!problems.length) for (const [name, s] of PLANTS) if (!check(s).length) problems.push(`[self-test] plant "${name}" was not caught`);

if (problems.length) { console.error(`[${LABEL}] FAIL`); for (const x of problems) console.error("  " + x); process.exit(1); }
console.log(`[${LABEL}] OK — the drain applies a person name only if the 178.3 stoplist accepts it, and only into a nameless / titleless person at the same company (${PLANTS.length} plants caught)`);
