/** ROUND 150.3 — the nightly emit and the sender checks (scripts/perfume-research/nightly.py, sender.py) run with the backend tests. */
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasPython)("nightly.py --emit and sender.py", () => {
  it("checksum manifest, stale decide refused, re-send idempotent, resume posts nothing twice", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_nightly_emit.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  });
});

describe("the nightly job and the sender hold no secret", () => {
  // ROUND 152.3: nightly.py may send on the engine's OWN login (--post), through engine_session.py only. Neither file reads a browser
  // session, holds a service secret or a password, sets a row-level-security bypass, or opens a connection itself.
  const banned = [/cookie/i, /service_token/i, /authorization/i, /bearer/i, /bypass/i, /urllib\.request/, /http\.client/, /database_url/i, /password/i];
  for (const file of ["nightly.py", "sender.py"]) {
    it(`${file} has no secret, bypass or connection`, () => {
      const src = readFileSync(path.join(root, "scripts/perfume-research", file), "utf8");
      for (const re of [...banned, ...(file === "sender.py" ? [/--post/, /--apply/, /engine_session/] : [])]) expect(src, `${file} matches ${re}`).not.toMatch(re);
    });
  }
});
