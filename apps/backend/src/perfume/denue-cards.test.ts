/** ROUND 150.1 — the unassigned Mexican phone cards against DENUE by phone number (scripts/perfume-research/denue_cards.py) run with the backend tests. */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasPython)("denue_cards.py", () => {
  it("only Mexican numbers, phone-only match, one / several / none, evidence copy, people phones of companies with no address", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_denue_cards.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 60_000);
});
