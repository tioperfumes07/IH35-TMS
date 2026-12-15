/** ROUND 171.3 — guard verify-no-company-number-on-person passes and its self-test catches every plant. */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
describe("phone source law (ROUND 171.3)", () => {
  it("no seat copies a company number onto a person; company numbers on people are labelled, never deleted", () => {
    for (const args of [[], ["--selftest"]]) {
      const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/verify-no-company-number-on-person.mjs"), ...args], { cwd: ROOT, encoding: "utf8" });
      expect(r.status, r.stderr || r.stdout).toBe(0);
    }
  }, 60_000);
});
