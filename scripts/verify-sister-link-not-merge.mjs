#!/usr/bin/env node
/**
 * L10 — SISTER COMPANIES ARE LINKED, NEVER MERGED (contact research law; owner 12-14: "sister companies are not merged into one,
 * they are sister companies"). Merge is only for the same company entered twice. RS Trading <-> Liberty Perfumes (same_owner,
 * Harish Rajwani) is the pattern.
 *
 * Fails when:
 *   1. every check of verify-sister-not-merge.mjs (the relation is not a merge, voided hidden, engine only proposes, no delete,
 *      the UI offers "link, do not merge") — run here;
 *   2. mergeCompanies stops refusing a LINKED pair (linkedSisters + SisterLinkedError before any write);
 *   3. any caller of mergeCompanies neither skips linked sisters (linkedSisters) nor answers the refusal (SisterLinkedError);
 *   4. a script under scripts/perfume-research merges companies through the API (…/duplicates/merge…, …/move-person) without
 *      checking the relations first (…/relations).
 * Run: node scripts/verify-sister-link-not-merge.mjs [--selftest]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const LABEL = "verify-sister-link-not-merge";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MERGE = "apps/backend/src/perfume/company-merge.service.ts";
const DIR = "apps/backend/src/perfume";
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");

export function checkMerge(merge) {
  const s = strip(merge);
  const body = s.match(/export async function mergeCompanies[\s\S]*?\n}\n/)?.[0] ?? "";
  const refuse = body.search(/linkedSisters\(/), write = body.search(/UPDATE\s/);
  if (refuse < 0 || !/throw new SisterLinkedError/.test(body) || (write >= 0 && refuse > write)) return [`${MERGE}: mergeCompanies must refuse a linked sister pair before any write`];
  return [];
}
export function checkCallers(files) {
  const f = [];
  for (const [name, raw] of Object.entries(files)) {
    const s = strip(raw);
    const calls = [...s.matchAll(/(?<!function )\bmergeCompanies\(/g)].length;
    if (!calls || name.endsWith("company-merge.service.ts") && calls === 1) continue;
    if (!/linkedSisters\(|SisterLinkedError/.test(s)) f.push(`${name}: merges companies without skipping linked sister companies or answering the refusal`);
  }
  return f;
}
export function checkScripts(files) {
  const f = [];
  for (const [name, raw] of Object.entries(files)) {
    if (/\/(duplicates\/merge|companies\/move-person|duplicate-recommendations\/confirm)/.test(raw) && !/\/relations/.test(raw)) f.push(`${name}: merges companies through the API without checking their relations`);
  }
  return f;
}

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
function load() {
  const backend = Object.fromEntries(fs.readdirSync(path.join(ROOT, DIR)).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts")).map((n) => [`${DIR}/${n}`, read(`${DIR}/${n}`)]));
  const sdir = "scripts/perfume-research";
  const scripts = Object.fromEntries(fs.readdirSync(path.join(ROOT, sdir)).filter((n) => /\.(py|mjs|sh)$/.test(n)).map((n) => [`${sdir}/${n}`, read(`${sdir}/${n}`)]));
  return { merge: read(MERGE), backend, scripts };
}
const all = (x) => [...checkMerge(x.merge), ...checkCallers(x.backend), ...checkScripts(x.scripts)];

function base(args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/verify-sister-not-merge.mjs"), ...args], { cwd: ROOT, encoding: "utf8", timeout: 120_000 });
  return r.status === 0 ? [] : [`verify-sister-not-merge${args.length ? " " + args.join(" ") : ""}: ${(r.stderr || r.stdout).trim().slice(0, 600)}`];
}
function selfTest() {
  const x = load();
  const plants = [
    ["the merge stops refusing", { ...x, merge: x.merge.replace("if (sisters.length) throw new SisterLinkedError(sisters);", "") }],
    ["a new caller merges blindly", { ...x, backend: { ...x.backend, "plant.ts": "export const f = (c, uid) => mergeCompanies(c, uid, a, [b]);" } }],
    ["a script merges through the API", { ...x, scripts: { ...x.scripts, "plant.py": "api.call('POST', '/api/v1/perfume/contacts/duplicates/merge-one', body)" } }],
  ];
  const missed = plants.filter(([, p]) => all(p).length === 0).map(([n]) => n);
  const f = base(["--selftest"]);
  if (missed.length || f.length) { console.error(`${LABEL} --selftest FAILED — not caught: ${[...missed, ...f].join("; ")}`); return 1; }
  console.log(`${LABEL} --selftest OK — ${plants.length} plants caught (+ verify-sister-not-merge self-test)`);
  return 0;
}
export function main() {
  if (process.argv.includes("--selftest")) return selfTest();
  const f = [...all(load()), ...base([])];
  if (f.length) { console.error(`${LABEL}: FAIL\n  - ${f.join("\n  - ")}`); return 1; }
  console.log(`${LABEL}: PASS — a linked sister pair is never merged (service refuses, every caller skips or answers); relations link, never merge`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
