#!/usr/bin/env node
/**
 * Guard: scripts/ (outside scripts/_retired/) and tools/ must not write directly to perfume.*
 * via raw pg Pool/Client — all production writes go through the app API.
 *
 * L.90.2 (2026-12-10): production writes go through the app API at no more than 1/s.
 * L.95.1b (2026-12-10): extended to tools/ — a tools/** file that imports a perfume *.service
 * write function (repairK5, repairK7LinkVendor, or any future repair* export) together with a
 * raw pg Pool/Client is the same violation.
 *
 * Two violation kinds:
 *   SCRIPTS — a scripts/ file with (INSERT INTO perfume.* or UPDATE perfume.*) + pg Pool/Client + DATABASE_URL
 *   TOOLS   — a tools/ file with (import.*repair.*company-integrity or similar service write import) + pg Pool/Client
 *
 * DONE line (re-measurable):
 *   grep -rlE "INSERT INTO perfume\.|UPDATE perfume\." scripts --include=*.ts | grep -v _retired
 *   grep -rn "repairK5\|repairK7" tools --include=*.ts | grep -v ".test.ts"
 * both print 0 results.
 *
 * Usage: node tools/guards/no-direct-perfume-writes.mjs [--selftest]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const LABEL = "verify-no-direct-perfume-writes";

// --- scripts/ violation: direct SQL + pg Pool/Client ---
const SQL_WRITE_RE = /(?:INSERT\s+INTO|UPDATE)\s+perfume\./i;
const POOL_RE = /new\s+(?:pg\.Pool|pg\.Client|Pool|Client)\s*\(/;
const DATABASE_URL_RE = /DATABASE_URL/;

// --- tools/ violation: imports a perfume service write fn + pg Pool/Client ---
// Matches: import { repairK5, repairK7LinkVendor } from "...company-integrity.service..."
// Or any import of a repair* function from a perfume *.service file
const PERFUME_SVC_WRITE_IMPORT_RE = /from\s+['"][^'"]*perfume\/[^'"]*\.service[^'"]*['"]/;
const REPAIR_FN_RE = /\brepair[A-Z][A-Za-z0-9]*/;

const SCRIPTS_DIR = path.join(ROOT, "scripts");
const RETIRED_DIR = path.join(SCRIPTS_DIR, "_retired");
const TOOLS_DIR = path.join(ROOT, "tools");
const TOOLS_GUARDS_DIR = path.join(TOOLS_DIR, "guards");

function walk(dir, exclude = [], out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (exclude.includes(p)) continue;
      walk(p, exclude, out);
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
    // Skip guard files themselves (they contain the patterns as strings in selftests)
    if (f.startsWith(TOOLS_GUARDS_DIR)) continue;
    // Skip *.test.ts — integration tests are allowed to call service write fns under a rolled-back txn
    if (f.endsWith(".test.ts")) continue;
    const hasPool = POOL_RE.test(src) && DATABASE_URL_RE.test(src);
    if (!hasPool) continue;
    // scripts/ kind: direct SQL write
    const isSqlWrite = SQL_WRITE_RE.test(src);
    // tools/ kind: imports a perfume service write function
    const isServiceWrite = PERFUME_SVC_WRITE_IMPORT_RE.test(src) && REPAIR_FN_RE.test(src);
    if (isSqlWrite || isServiceWrite) {
      hits.push(path.relative(ROOT, f));
    }
  }
  return hits;
}

if (process.argv.includes("--selftest")) {
  // walk() skips _retired/ — verify by checking that the real _retired seed is not in the walked set
  const walkedScripts = walk(SCRIPTS_DIR, [RETIRED_DIR]);
  const retiredPath = path.join(RETIRED_DIR, "seed-perfume-brand-fixes-l84-2.ts");
  if (walkedScripts.includes(retiredPath)) {
    console.error(`${LABEL} --selftest FAILED: walk() included _retired/ file: ${retiredPath}`);
    process.exit(1);
  }

  // scripts/ kind: SQL write + Pool should trigger
  const badHits = findViolations(["scripts/bad-example.ts"], () =>
    `INSERT INTO perfume.items (id) VALUES ($1);\nnew pg.Pool({ connectionString: process.env.DATABASE_URL })`,
  );
  if (badHits.length !== 1) {
    console.error(`${LABEL} --selftest FAILED: expected 1 hit for direct SQL write + Pool`, badHits);
    process.exit(1);
  }

  // tools/ kind: import of perfume service repair fn + Pool should trigger
  const toolsBadHits = findViolations(["tools/perfume-audit/bad-repair.ts"], () =>
    `import { repairK5 } from "../../apps/backend/src/perfume/company-integrity.service.js";\nnew pg.Client({ connectionString: process.env.DATABASE_URL })`,
  );
  if (toolsBadHits.length !== 1) {
    console.error(`${LABEL} --selftest FAILED: expected 1 hit for tools/ service-write import + Client`, toolsBadHits);
    process.exit(1);
  }

  // tools/ *.test.ts with same pattern should NOT trigger (integration tests are allowed)
  const testHits = findViolations(["tools/guards/some.test.ts"], () =>
    `import { repairK5 } from "../../apps/backend/src/perfume/company-integrity.service.js";\nnew pg.Client({ connectionString: process.env.DATABASE_URL })`,
  );
  if (testHits.length !== 0) {
    console.error(`${LABEL} --selftest FAILED: *.test.ts with repair import should NOT trigger`, testHits);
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

const scriptsFiles = walk(SCRIPTS_DIR, [RETIRED_DIR]);
const toolsFiles = walk(TOOLS_DIR);
const hits = findViolations([...scriptsFiles, ...toolsFiles]);
if (hits.length) {
  console.error(`${LABEL}: FAIL — ${hits.length} file(s) write directly to perfume.* (bypassing app API):`);
  for (const h of hits) console.error(`  ${h}`);
  console.error(`  For scripts/: move to scripts/_retired/. For tools/: remove repair fn import + use POST /api/v1/perfume/companies/integrity.`);
  process.exit(1);
}
console.log(`${LABEL}: PASS — 0 files write directly to perfume.* outside _retired/`);
