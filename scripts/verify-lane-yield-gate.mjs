#!/usr/bin/env node
/**
 * L11 — A LANE BELOW 10% VERIFIED YIELD PER 100 ATTEMPTS STOPS (contact research law; the owner has said twice: stop low-yield
 * lanes, do not burn his credits). Stopped by his order and NOT to be restarted without a new written order: Facebook company
 * search (17 companies, 0 matches), paid name / website search (2 websites in 445), Google by phone number (caller-ID pages are not
 * evidence), Google Places address lane.
 *
 * Fails when:
 *   1. scripts/perfume-research/lane_gate.py loses its floor (10%, checked by 100 attempts), its owner-order check, or a stopped lane;
 *   2. a lane (scripts/perfume-research/*_lane.py) has no YieldGate and is not a stopped lane behind require_owner_order — except a
 *      bulk-file lane listed in BULK (no per-company attempt, no spend);
 *   3. a stopped lane runs without the owner-order check (google_place_lane.py, name_research_lane.py, runners/name_place_search.py);
 *   4. any research script searches a phone number on a search engine, or searches Facebook for a company, without the owner-order check;
 *   5. a lane passes a weaker floor (min_yield under 0.10, check_at over 100) to YieldGate.
 * Run: node scripts/verify-lane-yield-gate.mjs [--selftest]   (exit 0 = clean)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LABEL = "verify-lane-yield-gate";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = "scripts/perfume-research";
// A bulk-file lane reads files downloaded once (no per-company attempt, no spend): it has nothing to gate.
export const BULK = { "denue_lane.py": "matches the INEGI DENUE bulk files on disk; no per-company request" };
export const STOPPED_FILES = { "google_place_lane.py": "google_place_lane", "name_research_lane.py": "name_place_search", "runners/name_place_search.py": "name_place_search" };
const stripPy = (s) => s.replace(/(^|\s)#[^\n]*/g, "$1").replace(/"""[\s\S]*?"""/g, "");

export function checkGate(gate) {
  const s = stripPy(gate);
  const f = [];
  if (!/MIN_YIELD\s*=\s*0\.10\b/.test(s)) f.push(`${DIR}/lane_gate.py: MIN_YIELD must be 0.10`);
  if (!/CHECK_AT\s*=\s*100\b/.test(s)) f.push(`${DIR}/lane_gate.py: CHECK_AT must be 100`);
  if (!/min\(int\(check_at\), CHECK_AT\)/.test(s) || !/max\(float\(min_yield\), MIN_YIELD\)/.test(s)) f.push(`${DIR}/lane_gate.py: a lane can weaken the floor`);
  for (const k of ["google_place_lane", "name_place_search", "facebook_company_search", "google_phone_search"]) if (!new RegExp(`"${k}"\\s*:`).test(s)) f.push(`${DIR}/lane_gate.py: stopped lane ${k} is missing`);
  if (!/OWNER_ORDER_FILE/.test(s)) f.push(`${DIR}/lane_gate.py: the owner-order check is missing`);
  return f;
}
export function checkLanes(files) {
  const f = [];
  for (const [name, raw] of Object.entries(files)) {
    const base = name.slice(DIR.length + 1);
    const s = stripPy(raw);
    if (STOPPED_FILES[base]) {
      if (!new RegExp(`(require_owner_order|owner_order)\\(\\s*(?:"${STOPPED_FILES[base]}"|METHOD)`).test(s)) f.push(`${name}: a stopped lane runs without the owner's order`);
      continue;
    }
    if (/_lane\.py$/.test(base) && !BULK[base] && !/lane_gate\.YieldGate\(/.test(s)) f.push(`${name}: a lane without the yield gate (lane_gate.YieldGate)`);
    for (const m of s.matchAll(/YieldGate\(([^)]*)\)/g)) {
      const nums = m[1].split(",").slice(1).map((x) => Number(x.trim()));
      if ((nums[0] !== undefined && nums[0] > 100) || (nums[1] !== undefined && nums[1] < 0.1)) f.push(`${name}: weakens the yield floor (${m[1]})`);
    }
    const said = s.replace(/["']tel:["']/g, '""');   // the "tel:" link prefix a crawler skips is not a phone search (ROUND 179.10)
    const gated = /require_owner_order\(|owner_order\(/.test(s);
    if (!gated && /(google|bing)\.[a-z.]+\/search[^\n]*(phone|tel)|search\w*\([^\n]*\b(phone|tel)\b[^\n]*\)|"\{phone\}"|f'"\{p(hone)?\}"'/i.test(said)) f.push(`${name}: searches a phone number (caller-ID pages are not evidence) — stopped`);
    if (!gated && /site:facebook\.com|facebook\.com\/search|facebook[^\n]{0,40}(company|business)[^\n]{0,40}search/i.test(s)) f.push(`${name}: searches Facebook for companies — stopped`);
  }
  return f;
}

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
function load() {
  const files = {};
  for (const d of [DIR, `${DIR}/runners`]) for (const n of fs.readdirSync(path.join(ROOT, d))) if (n.endsWith(".py") && n !== "lane_gate.py") files[`${d}/${n}`] = read(`${d}/${n}`);
  return { gate: read(`${DIR}/lane_gate.py`), files };
}
const all = (x) => [...checkGate(x.gate), ...checkLanes(x.files)];

function selfTest() {
  const x = load();
  const plants = [
    ["the floor lowered", { ...x, gate: x.gate.replace("MIN_YIELD = 0.10", "MIN_YIELD = 0.02") }],
    ["a stopped lane forgotten", { ...x, gate: x.gate.replace('"facebook_company_search":', '"x":') }],
    ["Places restarted", { ...x, files: { ...x.files, [`${DIR}/google_place_lane.py`]: x.files[`${DIR}/google_place_lane.py`].replace('lane_gate.require_owner_order("google_place_lane")', "pass") } }],
    ["the paid name search ungated", { ...x, files: { ...x.files, [`${DIR}/runners/name_place_search.py`]: x.files[`${DIR}/runners/name_place_search.py`].replace("lane_gate.owner_order(METHOD)", "True") } }],
    ["a new lane with no gate", { ...x, files: { ...x.files, [`${DIR}/new_lane.py`]: "for c in companies:\n    search(c)\n" } }],
    ["a lane weakens the floor", { ...x, files: { ...x.files, [`${DIR}/x_lane.py`]: 'g = lane_gate.YieldGate("x", 400, 0.01)\n' } }],
    ["Google by phone", { ...x, files: { ...x.files, [`${DIR}/phone_hunt.py`]: "for p in phones:\n    leads = ctx.paid_search(cid, f'\"{p}\"')\n" } }],
    ["Facebook company search", { ...x, files: { ...x.files, [`${DIR}/fb.py`]: "q = f'site:facebook.com \"{name}\"'\n" } }],
  ];
  const missed = plants.filter(([, p]) => all(p).length === 0).map(([n]) => n);
  if (missed.length) { console.error(`${LABEL} --selftest FAILED — not caught: ${missed.join("; ")}`); return 1; }
  console.log(`${LABEL} --selftest OK — ${plants.length} plants caught`);
  return 0;
}
export function main() {
  if (process.argv.includes("--selftest")) return selfTest();
  const x = load();
  const f = all(x);
  if (f.length) { console.error(`${LABEL}: FAIL\n  - ${f.join("\n  - ")}`); return 1; }
  const lanes = Object.keys(x.files).filter((n) => /_lane\.py$/.test(n)).length;
  console.log(`${LABEL}: PASS — ${lanes} lanes: gated at 10% per 100, stopped lanes behind the owner's order, no phone / Facebook search`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) process.exit(main());
