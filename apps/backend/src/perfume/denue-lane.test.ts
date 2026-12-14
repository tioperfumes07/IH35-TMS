/** ROUND 149.1 — the DENUE (INEGI) job for the Mexican companies (scripts/perfume-research/denue_lane.py) run with the backend tests. */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasPython)("denue_lane.py", () => {
  it("LADA table, the list, phone / email / name + municipality, ambiguous, hold when only the phone agrees", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_denue_lane.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 60_000);
});
