/**
 * Contact research law guards owned by CC-3 (ROUND 174.3): L7 no row-count drop, L8 no company number on a person,
 * L10 sister link not merge, L11 lane yield gate. Each must pass and its self-test must catch every plant — in CI.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const GUARDS = [
  ["L7", "scripts/verify-no-row-count-drop.mjs"],
  ["L8", "scripts/verify-no-company-number-on-person.mjs"],
  ["L10", "scripts/verify-sister-link-not-merge.mjs"],
  ["L11", "scripts/verify-lane-yield-gate.mjs"],
  ["R175-3", "scripts/verify-company-name-candidate-targets-legal-name.mjs"],
  ["R178-3", "scripts/verify-person-name-not-department.mjs"],
  ["R178-4", "scripts/verify-mail-fill-evidence-quotes-source.mjs"],
  ["R179-10", "scripts/verify-address-state-case-insensitive.mjs"],
] as const;
describe("contact research law guards (L7 L8 L10 L11, 175.3, 178.3, 178.4, 179.10)", () => {
  for (const [law, script] of GUARDS) {
    it(`${law} ${path.basename(script)} passes and its self-test catches every plant`, () => {
      for (const args of [[], ["--selftest"]]) {
        const r = spawnSync(process.execPath, [path.join(ROOT, script), ...args], { cwd: ROOT, encoding: "utf8", timeout: 170_000 });
        expect(r.status, r.stderr || r.stdout).toBe(0);
      }
    }, 180_000);
  }
});
