#!/usr/bin/env node
/**
 * F21 guard: confirmRow must NOT move a barcode onto a tester/set/mini/refill item when the
 * regular item holds it. Checks that desk.service.ts contains the F21 guard pattern.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LABEL = "verify-confirm-keeps-regular-upc-on-tester-relink";

const TARGET = path.join(ROOT, "apps/backend/src/perfume/desk.service.ts");

function check() {
  if (!fs.existsSync(TARGET)) return [`${TARGET} not found`];
  const src = fs.readFileSync(TARGET, "utf8");
  const errs = [];
  if (!src.includes("confirm-keeps-regular-upc-on-tester-relink") &&
      !src.includes("upcKeptOn")) {
    errs.push(`desk.service.ts missing F21 guard (upcKeptOn / confirm-keeps-regular-upc-on-tester-relink)`);
  }
  if (!/tester\|set\|mini\|refill/i.test(src)) {
    errs.push(`desk.service.ts missing non-regular-kind regex (tester|set|mini|refill)`);
  }
  return errs;
}

if (process.argv.includes("--selftest")) {
  const live = check();
  if (live.length) { console.error(`${LABEL} --selftest FAILED: live tree should pass`, live); process.exit(1); }
  console.log(`${LABEL} --selftest PASS`);
  process.exit(0);
}

const errs = check();
if (errs.length) {
  console.error(`${LABEL} FAIL — ${errs.length} problem(s):`);
  for (const e of errs) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`${LABEL} OK`);
