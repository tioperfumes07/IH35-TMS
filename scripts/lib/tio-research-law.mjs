/**
 * Shared runner for the TIO contact-research law guards (ROUND 174.2: L1, L2, L3, L4, L9).
 * Each guard = (1) static wiring checks on the repo's Python research code, (2) the canonical Python case table
 * (research_law.py --selftest), (3) DATA MODE over the local research folder when it exists (the owner's Mac);
 * CI has no research folder, so there (3) reports "skipped" and (1)+(2) carry the law.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PR = path.join(ROOT, "scripts", "perfume-research");

export function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

export function python(args) {
  const r = spawnSync("python3", ["-W", "ignore", ...args], { cwd: PR, encoding: "utf8", timeout: 600_000 });
  if (r.error) return { code: 2, out: "", err: String(r.error) };
  return { code: r.status ?? 1, out: r.stdout || "", err: r.stderr || "" };
}

export function selftest() {
  const r = python(["research_law.py", "--selftest"]);
  return r.code === 0 ? [] : [`research_law.py --selftest failed:\n${r.out}${r.err}`];
}

export function dataScan(law, extra = []) {
  const r = python(["research_law_scan.py", "--law", law, ...extra]);
  let rep = {};
  try { rep = JSON.parse(r.out.trim().split("\n").pop()); } catch { return [`research_law_scan ${law} printed no report: ${r.err.slice(0, 400)}`]; }
  if (rep.skipped) { console.log(`  data mode: ${rep.skipped}`); return []; }
  console.log(`  data mode: ${rep.checked} checked, ${rep.violations} violation(s)`);
  return (rep.first || []).map((x) => `${law} data: ${JSON.stringify(x)}`).concat(rep.violations > (rep.first || []).length ? [`... ${rep.violations} in all`] : []);
}

export function finish(label, problems) {
  if (problems.length) {
    console.error(`${label}: FAIL (${problems.length})`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`${label}: PASS`);
}

export const has = (rel, re) => re.test(read(rel));
