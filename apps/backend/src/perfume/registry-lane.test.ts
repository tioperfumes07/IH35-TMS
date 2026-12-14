/** ROUND 145.3 — the registry lane's rules (scripts/perfume-research/registry_lane.py) run with the backend tests. */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { METHOD_OF } from "./research-status.sql.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasPython)("registry_lane.py", () => {
  it("list, match, inactive and blocked rules", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_registry_lane.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  });
});

describe("registry attempts in the ledger", () => {
  it("a read registry counts as the registry method; a blocked one counts for nothing", () => {
    expect(METHOD_OF.registry).toBe("registry");
    expect(METHOD_OF.registry_blocked).toBeUndefined();
  });
});
