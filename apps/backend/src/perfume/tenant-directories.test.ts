/** ROUND 145.1 — the tenant-directory job's rules (scripts/perfume-research/tenant_directories.py) run with the backend tests. */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasPython)("tenant_directories.py", () => {
  it("list, match by email or name + city, name-only rejected, blocked directory is not an attempt", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_tenant_directories.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 60_000);
});
