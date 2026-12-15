#!/usr/bin/env node
/**
 * L1 — A LANE REPORTS THE MAILABLE DELTA (TIO contact-research law, ROUND 174.2).
 * The only measure of a contact lane is how many more legitimate perfume businesses the owner can send a price list to.
 * Pages fetched and candidates queued are NOT progress. Every lane result file — docs/perfume/lane-results/*.json in the
 * repo, and applists/*lane-result*.json on the research Mac — must carry all four numbers, measured on live engine exports:
 * mailable_before, mailable_after, complete_before, complete_after (non-negative integers), written by
 * scripts/perfume-research/lane_result.py. A "projected" figure is never one of the four.
 * Fails when: a lane result file lacks any of the four or carries a non-integer; the folder is empty; or lane_result.py stops
 * measuring from two exports.
 * Run: node scripts/verify-lane-reports-mailable-delta.mjs [--selftest]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, finish, has } from "./lib/tio-research-law.mjs";

const LABEL = "verify-lane-reports-mailable-delta";
const KEYS = ["mailable_before", "mailable_after", "complete_before", "complete_after"];

export function audit(name, obj) {
  const miss = KEYS.filter((k) => !Number.isInteger(obj?.[k]) || obj[k] < 0);
  return miss.length ? [`${name}: missing or not a live count: ${miss.join(", ")}`] : [];
}

const p = [];
if (process.argv.includes("--selftest")) {
  const good = { mailable_before: 1919, mailable_after: 1920, complete_before: 1027, complete_after: 1030 };
  if (audit("good", good).length) p.push("selftest: a complete result was refused");
  if (!audit("pages", { pages_fetched: 300, candidates_queued: 42 }).length) p.push("selftest: pages/candidates passed as progress");
  if (!audit("half", { mailable_before: 1, mailable_after: 2 }).length) p.push("selftest: a result without complete_* passed");
  if (!audit("float", { ...good, mailable_after: 1243.5 }).length) p.push("selftest: a non-integer passed");
  finish(LABEL, p);
} else {
  if (!has("scripts/perfume-research/lane_result.py", /measure\(json\.load\(open\(a\.before[\s\S]*measure\(json\.load\(open\(a\.after/)) p.push("lane_result.py no longer measures before AND after from engine exports");
  const dir = path.join(ROOT, "docs", "perfume", "lane-results");
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => path.join(dir, f)) : [];
  if (!files.length) p.push("docs/perfume/lane-results/ holds no lane result");
  const local = path.join(process.env.TIO_APPLISTS || path.join(os.homedir(), "Downloads/_claude-work/applists"));
  if (fs.existsSync(local)) files.push(...fs.readdirSync(local).filter((f) => /lane-result.*\.json$/.test(f)).map((f) => path.join(local, f)));
  for (const f of files) {
    try { p.push(...audit(path.relative(ROOT, f), JSON.parse(fs.readFileSync(f, "utf8")))); }
    catch (e) { p.push(`${f}: not JSON (${e.message})`); }
  }
  console.log(`  ${files.length} lane result file(s) checked`);
  finish(LABEL, p);
}
