#!/usr/bin/env node
/**
 * Guard: scripts/ (outside scripts/_retired/) must not contain direct perfume DB writes.
 *
 * L.90.2 (2026-12-10): production writes go through the app API at no more than 1/s.
 * A script that holds both (a) INSERT INTO perfume.* or UPDATE perfume.* AND (b) a raw
 * pg Pool/Client constructed from DATABASE_URL bypasses the API rate limit and writes
 * directly to production. The _retired/ folder is explicitly excluded so the retired seed
 * script does not trigger this guard.
 *
 * DONE line (re-measurable):
 *   grep -rlE "INSERT INTO perfume\.|UPDATE perfume\." scripts --include=*.ts | grep -v _retired
 * prints 0 files.
 *
 * Usage: node tools/guards/no-direct-perfume-writes.mjs [--selftest]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LABEL = "verify-no-direct-perfume-writes";

const WRITE_RE = /(?:INSERT\s+INTO|UPDATE)\s+perfume\./i;
const POOL_RE = /new\s+(?:pg\.Pool|pg\.Client|Pool|Client)\s*\(/;
const DATABASE_URL_RE = /DATABASE_URL/;

const SCRIPTS_DIR = path.join(ROOT, "scripts");
const RETIRED_DIR = path.join(SCRIPTS_DIR, "_retired");

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (p === RETIRED_DIR) continue; // skip _retired entirely
      walk(p, out);
    } else if (/\.(ts|mts|mjs|js)$/.test(ent.name)) {
      out.push(p);
    }
  }
  return out;
}

export function findViolations(files, read = (f) => fs.readFileSync(f, "utf8")) {
  const hits = [];
  for (const f of files) {
    const src = read(f);
    const hasWrite = WRITE_RE.test(src);
    const hasPool = POOL_RE.test(src) && DATABASE_URL_RE.test(src);
    if (hasWrite && hasPool) {
      hits.push(path.relative(ROOT, f));
    }
  }
  return hits;
}

if (process.argv.includes("--selftest")) {
  // walk() skips _retired/ — verify by checking that the real _retired seed is not in the walked set
  const walkedFiles = walk(SCRIPTS_DIR);
  const retiredPath = path.join(RETIRED_DIR, "seed-perfume-brand-fixes-l84-2.ts");
  if (walkedFiles.includes(retiredPath)) {
    console.error(`${LABEL} --selftest FAILED: walk() included _retired/ file: ${retiredPath}`);
    process.exit(1);
  }

  // A non-retired file with both write + Pool should trigger
  const badHits = findViolations(["scripts/bad-example.ts"], () =>
    `INSERT INTO perfume.items (id) VALUES ($1);\nnew pg.Pool({ connectionString: process.env.DATABASE_URL })`,
  );
  if (badHits.length !== 1) {
    console.error(`${LABEL} --selftest FAILED: expected 1 hit for direct write + Pool`, badHits);
    process.exit(1);
  }

  // A file with write but no Pool should NOT trigger
  const writeOnlyHits = findViolations(["scripts/write-only.ts"], () =>
    `INSERT INTO perfume.items (id) VALUES ($1);`,
  );
  if (writeOnlyHits.length !== 0) {
    console.error(`${LABEL} --selftest FAILED: write without Pool should not trigger`, writeOnlyHits);
    process.exit(1);
  }

  // A file with Pool but no perfume write should NOT trigger
  const poolOnlyHits = findViolations(["scripts/pool-only.ts"], () =>
    `new pg.Pool({ connectionString: process.env.DATABASE_URL });`,
  );
  if (poolOnlyHits.length !== 0) {
    console.error(`${LABEL} --selftest FAILED: Pool without perfume write should not trigger`, poolOnlyHits);
    process.exit(1);
  }

  console.log(`${LABEL} --selftest PASS`);
  process.exit(0);
}

const files = walk(SCRIPTS_DIR);
const hits = findViolations(files);
if (hits.length) {
  console.error(`${LABEL}: FAIL — ${hits.length} script(s) outside _retired/ write directly to perfume.*:`);
  for (const h of hits) console.error(`  ${h}`);
  console.error(`  Move to scripts/_retired/ and add "RETIRED by LEAD L.90.2: direct prod writes are not allowed"`);
  process.exit(1);
}
console.log(`${LABEL}: PASS — 0 scripts outside _retired/ write directly to perfume.*`);
