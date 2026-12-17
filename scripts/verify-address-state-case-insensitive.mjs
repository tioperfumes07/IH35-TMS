#!/usr/bin/env node
/**
 * ROUND 179.10 — A STATE IS A STATE IN ANY CASE. "Los Angeles, Ca 90015" lost its city, state and ZIP in every lane, silently,
 * because two copies of the address pattern took a state only as two capitals.
 *
 * Fails when:
 *   1. the shared reader (scripts/perfume-research/us_address.py), RUN on the printed lines below, drops one of them or takes a small
 *      word before a foreign postal code ("Centro, de 06350") as a state;
 *   2. the page reader (runners/extract.py — mail signatures, letterheads, site pages) or the own-site crawler stops reading through it;
 *   3. any file of scripts/perfume-research keeps its own capitals-only state + ZIP pattern;
 *   4. the state names in contact-match.rules.ts (is "California" the "CA" on file?) differ from the reader's.
 * Run: node scripts/verify-address-state-case-insensitive.mjs [--selftest]   (exit 0 = clean)
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-address-state-case-insensitive";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = "scripts/perfume-research";
const READER = `${DIR}/us_address.py`, PAGE = `${DIR}/runners/extract.py`, CRAWLER = `${DIR}/own_site_crawler_178.py`;
const RULES = "apps/backend/src/perfume/contact-match.rules.ts";
export const CASES = [
  ["Los Angeles, Ca 90015", ["Los Angeles", "CA", "90015"]],
  ["los angeles, ca 90015", ["los angeles", "CA", "90015"]],
  ["Los Angeles, California 90015", ["Los Angeles", "California", "90015"]],
  ["BROOKLYN, NEW YORK 11201", ["BROOKLYN", "New York", "11201"]],
  ["Irvine, CA 92618", ["Irvine", "CA", "92618"]],
  ["Roma, RM 00184", ["Roma", "RM", "00184"]],
  ["Centro, de 06350", null],
  ["Centro, la 45050", null],
];
const stripPy = (s) => s.replace(/"""[\s\S]*?"""/g, "").replace(/(^|\s)#[^\n]*/g, "$1");

/** Runs the reader's source on the cases. No Python on the host is a failure: an unread check is not a pass. */
export function runReader(src) {
  const prog = `import json,sys\ng={"__name__":"us_address"}\nd=json.load(sys.stdin)\nexec(compile(d["src"],"us_address.py","exec"),g)\nprint(json.dumps({"got":[g["city_state_zip"](t) for t in d["cases"]],"states":g["STATES"]}))`;
  const r = spawnSync("python3", ["-I", "-c", prog], { input: JSON.stringify({ src, cases: CASES.map((c) => c[0]) }), encoding: "utf8", timeout: 60_000 });
  if (r.status !== 0) return { error: (r.stderr || String(r.error ?? "python3 did not run")).trim().split("\n").pop() };
  return JSON.parse(r.stdout);
}
export function check(x) {
  const f = [];
  const run = runReader(x.files[READER] ?? "");
  if (run.error) f.push(`${READER}: could not be run: ${run.error}`);
  else {
    CASES.forEach(([text, want], i) => {
      if (JSON.stringify(run.got[i]) !== JSON.stringify(want)) f.push(`${READER}: "${text}" is read as ${JSON.stringify(run.got[i])}, must be ${JSON.stringify(want)}`);
    });
    const block = x.rules.match(/US_STATE_CODES[^=]*=\s*\{([\s\S]*?)\};/)?.[1] ?? "";
    const ts = [...block.matchAll(/(?:"([a-z ]+)"|\b([a-z]+)):\s*"([a-z]{2})"/g)].map((m) => `${m[1] ?? m[2]}=${m[3]}`).sort().join();
    const py = Object.entries(run.states).map(([c, n]) => `${n.toLowerCase()}=${c.toLowerCase()}`).sort().join();
    if (ts !== py) f.push(`${RULES}: US_STATE_CODES and the reader's STATES differ`);
  }
  if (!/kind === "state"\) return \(US_STATE_CODES\[x\]/.test(x.rules)) f.push(`${RULES}: a state by name must equal its code on file`);
  for (const p of [PAGE, CRAWLER]) {
    const s = stripPy(x.files[p] ?? "");
    if (!/from us_address import [^\n]*city_state_zip/.test(s) || !/= city_state_zip\(/.test(s)) f.push(`${p}: must read "City, State ZIP" through us_address.city_state_zip`);
  }
  for (const [p, src] of Object.entries(x.files)) {
    if (p === READER || p.includes("/tests/")) continue;
    for (const line of stripPy(src).split("\n")) {
      if (/\[A-Z\]\{2\}/.test(line) && /\\d\{(?:4,)?5\}/.test(line)) f.push(`${p}: its own capitals-only state + ZIP pattern — use us_address: ${line.trim().slice(0, 90)}`);
    }
  }
  return f;
}

function pyFiles(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "__pycache__" ? [] : pyFiles(`${dir}/${e.name}`)) : e.name.endsWith(".py") ? [`${dir}/${e.name}`] : []);
}
const load = () => ({ rules: fs.readFileSync(path.join(ROOT, RULES), "utf8"), files: Object.fromEntries(pyFiles(DIR).map((p) => [p, fs.readFileSync(path.join(ROOT, p), "utf8")])) });

function selfTest() {
  const x = load();
  const edit = (p, a, b) => {
    if (!x.files[p].includes(a)) throw new Error(`plant text not found in ${p}: ${a}`);
    return { ...x, files: { ...x.files, [p]: x.files[p].replace(a, b) } };
  };
  const plants = [
    ["capitals only again", edit(READER, "[A-Za-z]{{2}})", "[A-Z]{{2}})")],
    ["full names dropped", edit(READER, "(?i:{_FULL})|", "")],
    ["full names in one case only", edit(READER, "(?i:{_FULL})", "(?:{_FULL})")],
    ["the ZIP no longer checked", edit(READER, "if not code or not zip_fits(code, zip5):", "if not code:")],
    ["the page reader leaves the shared reader", edit(PAGE, "c = city_state_zip(", "c = own_reader(")],
    ["the crawler leaves the shared reader", { ...x, files: { ...x.files, [CRAWLER]: x.files[CRAWLER].replaceAll("= city_state_zip(", "= US_CITY_ZIP.search(") } }],
    ["a lane grows its own pattern", { ...x, files: { ...x.files, [`${DIR}/new_lane.py`]: 'Z = re.compile(r"(\\w+), ([A-Z]{2}) (\\d{5})")\n' } }],
    ["a state missing from the TS table", { ...x, rules: x.rules.replace('texas: "tx", ', "") }],
    ["name and code compared as different", { ...x, rules: x.rules.replace('if (kind === "state") return', 'if (kind === "never") return') }],
  ];
  const missed = plants.filter(([, p]) => check(p).length === 0).map(([n]) => n);
  if (missed.length) { console.error(`${LABEL} --selftest FAILED — not caught: ${missed.join("; ")}`); return 1; }
  console.log(`${LABEL} --selftest OK — ${plants.length} plants caught`);
  return 0;
}
export function main(argv = process.argv.slice(2)) {
  if (argv.includes("--selftest")) return selfTest();
  const f = check(load());
  if (f.length) { console.error(`${LABEL}: FAIL\n  - ${f.join("\n  - ")}`); return 1; }
  console.log(`${LABEL}: PASS — one address reader, ${CASES.length} printed lines read as expected, no lane keeps its own state pattern, names and codes agree`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
