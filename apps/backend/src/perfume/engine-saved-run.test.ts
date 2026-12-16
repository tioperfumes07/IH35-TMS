/** ROUND 152.3 — the saved-evidence run of the research engine (scripts/perfume-research/engine_saved_run.py) and the runners guard, run with the backend tests. */
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const hasPython = (() => { try { execFileSync("python3", ["--version"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!hasPython)("engine_saved_run.py", () => {
  it("reads only saved evidence, sends only as the engine, writes only through the engine's routes", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_engine_saved_run.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 120_000);
});

describe.skipIf(!hasPython)("google_place_lane.py (ROUND 162.3)", () => {
  it("looks up businesses only, in the round's order, under the cap, and fills only after the server accepted the listing", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_google_place_lane.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 120_000);
});

describe.skipIf(!hasPython)("email_directory_lane.py (ROUND 174.3)", () => {
  it("takes a name only from a page holding the exact address, never one read off the address; refuses people-search hosts", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_email_directory_lane.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 120_000);
});

describe.skipIf(!hasPython)("mail_fill_extractor.py (ROUND 178.4)", () => {
  it("sends only values printed in their quoted lines, company phones only from an office line, never a footer link; the index is a copy", () => {
    const r = spawnSync("python3", ["-I", "scripts/perfume-research/tests/test_mail_fill_extractor.py"], { cwd: root, encoding: "utf8" });
    expect(`${r.stderr}`).toMatch(/Ran \d+ tests[\s\S]*OK/);
    expect(r.status).toBe(0);
  }, 120_000);
});

describe("verify-research-runners-evidence-only", () => {
  it("passes on the tree and refuses every planted regression (own login, no shared secret, no person's session)", () => {
    for (const args of [[], ["--selftest"]]) {
      const r = spawnSync("node", ["scripts/verify-research-runners-evidence-only.mjs", ...args], { cwd: root, encoding: "utf8" });
      expect(`${r.stdout}${r.stderr}`).not.toMatch(/FAILED/);
      expect(r.status).toBe(0);
    }
  }, 120_000);
});
