/** ROUND 153.1 — leaked-list emails that exchanged mail with the owner (scripts/perfume-research/mail_leaked.py) run with the backend tests. */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasPython)("mail_leaked.py", () => {
  it("direct mail either way per leaked email, co-recipient mail apart, the count line", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_mail_leaked.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 60_000);
});
