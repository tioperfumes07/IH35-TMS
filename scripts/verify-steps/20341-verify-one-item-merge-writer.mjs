#!/usr/bin/env node
/**
 * verify-one-item-merge-writer (step 20341, CC-1)
 * Rule: exactly ONE non-test function writes "UPDATE perfume.items SET merged_into_id = " (the merge
 * write, in mergeItemInto) and exactly ONE writes "merged_into_id = NULL" (the split, in splitMergedItem).
 * No desk.service.ts or other non-test file may have an inline UPDATE outside items.service.ts.
 */
import { execSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "../..");
const target = path.join(root, "apps/backend/src/perfume");

function grepFixed(pattern) {
  try {
    return execSync(`grep -rFn "${pattern}" "${target}"`, { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

if (process.argv.includes("--selftest")) {
  const hits = grepFixed("export async function mergeItemInto");
  if (!hits.includes("items.service.ts")) {
    console.error("SELFTEST FAIL — mergeItemInto not found in items.service.ts");
    process.exit(1);
  }
  console.log("SELFTEST PASS — mergeItemInto exists in items.service.ts");
  process.exit(0);
}

let fail = false;

// All "UPDATE perfume.items SET merged_into_id" writes in non-test files
const allHits = grepFixed("UPDATE perfume.items SET merged_into_id")
  .split("\n")
  .filter(Boolean)
  .filter((l) => !l.includes(".test.ts") && !l.includes(".test.js"));

const mergeHits = allHits.filter((l) => !l.includes("= NULL"));
const splitHits = allHits.filter((l) => l.includes("= NULL"));

if (mergeHits.length !== 1) {
  console.error(`FAIL — expected exactly 1 merge write of merged_into_id, found ${mergeHits.length}:`);
  mergeHits.forEach((h) => console.error("  " + h));
  fail = true;
} else if (!mergeHits[0].includes("items.service.ts")) {
  console.error(`FAIL — merge write is not in items.service.ts: ${mergeHits[0]}`);
  fail = true;
} else {
  console.log(`PASS — merge: ${mergeHits[0].trim()}`);
}

if (splitHits.length !== 1) {
  console.error(`FAIL — expected exactly 1 split write of merged_into_id = NULL, found ${splitHits.length}:`);
  splitHits.forEach((h) => console.error("  " + h));
  fail = true;
} else if (!splitHits[0].includes("items.service.ts")) {
  console.error(`FAIL — split write is not in items.service.ts: ${splitHits[0]}`);
  fail = true;
} else {
  console.log(`PASS — split: ${splitHits[0].trim()}`);
}

process.exit(fail ? 1 : 0);
