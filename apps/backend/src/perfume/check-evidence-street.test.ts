/** ROUND 153.1 — leaked-list emails that exchanged mail with the owner (scripts/perfume-research/check_evidence_street.py) run with the backend tests. */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasPython)("check_evidence.py street rule", () => {
  it("a street name first passes only with its printed house number; a PO box or a city alone never", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_check_evidence_street.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 60_000);
});
