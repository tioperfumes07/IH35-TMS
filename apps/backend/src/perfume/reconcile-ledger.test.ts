/** ROUND 147.1 — the ledger reconcile job (scripts/perfume-research/reconcile_ledger.py) run with the backend tests. */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasPython)("reconcile_ledger.py", () => {
  it("already written = applied (ledger only), merged or archived = rejected, stale people are asked for", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_reconcile_ledger.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 60_000);
});
