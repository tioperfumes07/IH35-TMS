#!/usr/bin/env node
/**
 * L6 — A MERGE CARRIES EVERYTHING (ROUND 174.1). Owner verbatim: "the same person cannot have 2 different contacts, they must be
 * merged, all the data must be merged for the person if appear multiple times, that means emails telepohnnes, cel phones etc."
 * The kept person holds the UNION of every email, other email, phone (with its label), title and phone card of the people merged in.
 *
 * Fails when:
 *   1. unionPersonValues() / allTitles(), run on a loser carrying values the keeper lacks, drop any email, other email, phone,
 *      phone label or title;
 *   2. mergePeoplePair() stops taking its values from unionPersonValues(), stops writing title / email / other_emails / phones /
 *      phone_labels from it, writes the keeper's title alone (coalesce), or stops moving the archived person's phone cards;
 *   3. a second person-merge write path appears: any backend file other than person-duplicates.service.ts and
 *      people-merge-one.service.ts logs "person_merged"; mergePeopleOne() writes email / other_emails / phones itself; the company
 *      merge's mergeSamePeople() writes a person's emails itself instead of calling mergePeoplePair(); or allTitles() is defined twice.
 * Run: node scripts/verify-merge-preserves-all-values.mjs   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LABEL = "verify-merge-preserves-all-values";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VALUES = "apps/backend/src/perfume/person-merge-values.ts";
const PAIR = "apps/backend/src/perfume/person-duplicates.service.ts";
const ONE = "apps/backend/src/perfume/people-merge-one.service.ts";
const COMPANY = "apps/backend/src/perfume/company-merge.service.ts";
const BACKEND = "apps/backend/src";
const MERGE_EVENT_FILES = new Set([PAIR, ONE]);

/** The text of one exported function, from its declaration to the next top-level declaration. */
export function fnBody(src, name) {
  const i = src.search(new RegExp(`export async function ${name}\\(`));
  if (i < 0) return null;
  const rest = src.slice(i + 1);
  const j = rest.search(/\n(export |\/\*\*|\/\/ -{10})/);
  return src.slice(i, j < 0 ? undefined : i + 1 + j);
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") walk(p, out); }
    else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name)) out.push(p);
  }
  return out;
}

export function staticChecks(read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8"), files = () => walk(path.join(ROOT, BACKEND)).map((p) => path.relative(ROOT, p))) {
  const f = [];
  const t = (p) => { try { return read(p); } catch { f.push(`${p}: missing`); return ""; } };
  const pairSrc = t(PAIR), oneSrc = t(ONE), coSrc = t(COMPANY), valSrc = t(VALUES);
  const pair = fnBody(pairSrc, "mergePeoplePair");
  if (!pair) f.push(`${PAIR}: mergePeoplePair() is gone`);
  else {
    if (!/unionPersonValues\(keep, archive/.test(pair)) f.push(`${PAIR}: mergePeoplePair() no longer takes the union of both people (unionPersonValues)`);
    for (const [col, re] of [["title", /title = \$3/], ["email", /email = \$4/], ["other_emails", /other_emails = \$5::text\[\]/], ["phones", /phones = \$6::text\[\]/], ["phone_labels", /phone_labels = \$11::jsonb/]])
      if (!re.test(pair)) f.push(`${PAIR}: mergePeoplePair() no longer writes ${col} from the union`);
    if (!/\[keep\.id, archive\.name, u\.title, u\.email, u\.other_emails, u\.phones,/.test(pair)) f.push(`${PAIR}: mergePeoplePair() writes values other than the union`);
    if (/title = coalesce\(nullif\(title/.test(pair)) f.push(`${PAIR}: mergePeoplePair() keeps the keeper's title alone — the archived person's title is dropped`);
    if (!/UPDATE perfume\.phone_contacts SET assigned_person_id = \$2::uuid WHERE assigned_person_id = \$1::uuid/.test(pair)) f.push(`${PAIR}: mergePeoplePair() no longer moves the archived person's phone cards`);
  }
  const one = fnBody(oneSrc, "mergePeopleOne");
  if (!one) f.push(`${ONE}: mergePeopleOne() is gone`);
  else {
    if (!/await mergePeoplePair\(c, uid, keep, id\)/.test(one)) f.push(`${ONE}: mergePeopleOne() no longer merges through mergePeoplePair()`);
    if (/UPDATE perfume\.contact_people SET[^`]*\b(email|other_emails|phones|phone_labels)\s*=/.test(one)) f.push(`${ONE}: mergePeopleOne() writes emails / phones itself — only mergePeoplePair() may`);
  }
  if (/export function allTitles\(/.test(oneSrc)) f.push(`${ONE}: allTitles() is defined here again — one definition, in ${VALUES}`);
  if (!/export function allTitles\(/.test(valSrc)) f.push(`${VALUES}: allTitles() is gone`);
  const same = fnBody(coSrc, "mergeSamePeople");
  if (!same) f.push(`${COMPANY}: mergeSamePeople() is gone`);
  else {
    if (!/await mergePeoplePair\(c, uid, a\.id, b\.id/.test(same)) f.push(`${COMPANY}: mergeSamePeople() no longer merges through mergePeoplePair()`);
    if (/UPDATE perfume\.contact_people SET[^`]*\bother_emails\s*=/.test(same)) f.push(`${COMPANY}: mergeSamePeople() writes a person's emails itself — a second merge write path`);
  }
  for (const file of files()) {
    if (MERGE_EVENT_FILES.has(file)) continue;
    let src = ""; try { src = read(file); } catch { continue; }
    if (/action:\s*["']person_merged["']/.test(src)) f.push(`${file}: logs "person_merged" — a person merge outside mergePeoplePair()`);
  }
  return f;
}

function runCases() {
  const tsx = path.join(ROOT, "node_modules/.bin/tsx");
  if (!fs.existsSync(tsx)) return [`${LABEL}: node_modules/.bin/tsx is missing (npm ci first)`];
  const code = `(async () => { const m = await import(${JSON.stringify(path.join(ROOT, VALUES))});
const keep = { email: "zach@acme-lux.com", other_emails: [], phones: ["+16972003572"], phone_labels: { "6972003572": { label: "direct" } }, title: "Buyer" };
const gone = { email: "zach.s@gmail.com", other_emails: ["zach2@acme-lux.com"], phones: ["+1 (810) 588-2368"], phone_labels: { "8105882368": { label: "cell" } }, title: "Head of Purchasing" };
console.log(JSON.stringify({ u: m.unionPersonValues(keep, gone), empty: m.unionPersonValues({ email: null }, gone), titles: m.allTitles(["CEO", "Director", "ceo"]) })); })();`;
  const r = spawnSync(tsx, ["--eval", code], { cwd: ROOT, encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) return [`${LABEL}: the union could not be run: ${(r.stderr || r.stdout).slice(0, 400)}`];
  const o = JSON.parse(r.stdout.trim().split("\n").pop());
  const f = [];
  for (const [tag, v] of [["keeper with values", o.u], ["empty keeper", o.empty]]) {
    const mails = [v.email, ...v.other_emails].filter(Boolean).map((e) => e.toLowerCase());
    for (const e of ["zach.s@gmail.com", "zach2@acme-lux.com"]) if (!mails.includes(e)) f.push(`${VALUES}: ${tag}: the archived person's email ${e} was dropped`);
    if (!v.phones.includes("+1 (810) 588-2368")) f.push(`${VALUES}: ${tag}: the archived person's phone was dropped`);
    if (!v.phone_labels || !v.phone_labels["8105882368"]) f.push(`${VALUES}: ${tag}: the archived person's phone label was dropped`);
    if (!String(v.title ?? "").includes("Head of Purchasing")) f.push(`${VALUES}: ${tag}: the archived person's title was dropped`);
  }
  if (!o.u.phones.includes("+16972003572") || !o.u.title.includes("Buyer") || o.u.email !== "zach@acme-lux.com") f.push(`${VALUES}: the keeper's own values were lost`);
  if (o.titles !== "CEO / Director") f.push(`${VALUES}: allTitles() = ${JSON.stringify(o.titles)}, expected "CEO / Director"`);
  return f;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const failures = [...staticChecks(), ...runCases()];
  if (failures.length) { console.error(`${LABEL}: FAIL (${failures.length})`); for (const x of failures) console.error(`  - ${x}`); process.exit(1); }
  console.log(`${LABEL}: OK — one merge write path (mergePeoplePair), the kept person takes every email, phone, label, title and card`);
}
