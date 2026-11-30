#!/usr/bin/env node
/**
 * L.64.3 — no text-center / justify-center in ParityTable cellClass on perfume/scentsx screens.
 * Owner law: all column labels left-aligned everywhere on perfume and scentsx pages.
 * Exception: icon-only or button-only columns may still use centering in className (not cellClass).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LABEL = "verify-perfume-label-left-align";
const SELFTEST = process.argv.includes("--selftest");

const DIRS = [
  path.join(ROOT, "apps/frontend/src/pages/perfume"),
  path.join(ROOT, "apps/frontend/src/pages/scentsx"),
];

const CELL_CLASS_CENTER_RE = /cellClass\s*:\s*["'`][^"'`]*(?:text-center|justify-center)[^"'`]*["'`]/g;

function collectViolations() {
  const errs = [];
  for (const dir of DIRS) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(tsx|ts)$/.test(entry.name)) continue;
      const file = path.join(dir, entry.name);
      const src = fs.readFileSync(file, "utf8");
      const lines = src.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (CELL_CLASS_CENTER_RE.test(lines[i])) {
          const rel = path.relative(ROOT, file).replace(/\\/g, "/");
          errs.push(`${rel}:${i + 1}: cellClass contains text-center/justify-center`);
        }
        CELL_CLASS_CENTER_RE.lastIndex = 0;
      }
    }
  }
  return errs;
}

if (SELFTEST) {
  const cases = [
    // should flag
    { src: `cellClass: "text-center"`, expect: true },
    { src: `cellClass: "text-center w-[60px]"`, expect: true },
    { src: `cellClass: "w-[60px] text-center"`, expect: true },
    { src: `cellClass: "justify-center"`, expect: true },
    // should not flag
    { src: `className: "text-center"`, expect: false },
    { src: `cellClass: "text-left"`, expect: false },
    { src: `cellClass: ""`, expect: false },
    { src: `cellClass: "w-[60px]"`, expect: false },
  ];
  let pass = 0;
  for (const { src, expect } of cases) {
    CELL_CLASS_CENTER_RE.lastIndex = 0;
    const got = CELL_CLASS_CENTER_RE.test(src);
    CELL_CLASS_CENTER_RE.lastIndex = 0;
    if (got !== expect) {
      console.error(`${LABEL} SELFTEST FAIL: "${src}" expected=${expect} got=${got}`);
      process.exit(1);
    }
    pass++;
  }
  console.log(`${LABEL} SELFTEST OK — ${pass} cases`);
  process.exit(0);
}

const errs = collectViolations();
if (errs.length > 0) {
  console.error(`${LABEL} FAIL — ${errs.length} violation(s):`);
  for (const e of errs) console.error("  " + e);
  process.exit(1);
}
console.log(`${LABEL} PASS — 0 cellClass text-center/justify-center violations`);
