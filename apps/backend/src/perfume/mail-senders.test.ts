/** ROUND 151.1 — the perfume mailboxes sender list (scripts/perfume-research/mail_senders.py) run with the backend tests. */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasPython)("mail_senders.py", () => {
  it("subject classes, bulk senders, read-only copy of the index, match to the app, not-a-business flag", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_mail_senders.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 60_000);
});
