#!/usr/bin/env node
/**
 * TESTERS p10Q OFFER-ALIAS UNION (CC-1 Round 102.2c, 2026-12-10).
 *
 * Root cause: items whose offer alias item_id differs from the inventory alias item_id
 * (same SKU, divergent UUIDs) were priced as NEEDS because p10Q only queried by tester
 * item_id directly, missing prices stored on the offer alias's item_id.
 *
 * Fix: p10Q, aggQ, and lastQ each contain a UNION branch that walks
 *   inventory alias → (sku) → offer alias → price_list_rows / hk_sales_lines.
 *
 * This guard checks that all three UNION branches are present in desk.testers.service.ts.
 *   node scripts/verify-testers-p10q-offer-alias-union.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LABEL = "verify-testers-p10q-offer-alias-union";
const FILE = path.join(ROOT, "apps", "backend", "src", "perfume", "desk.testers.service.ts");

const src = fs.readFileSync(FILE, "utf8");

const checks = [
  {
    name: "p10Q: UNION subquery via p10_combined (offer-alias divergence fix)",
    test: () => src.includes("p10_combined"),
  },
  {
    name: "p10Q: inventory→offer alias cross-join (v_off.kind = 'offer')",
    test: () => src.includes("v_off.id = a_off.vendor_id AND v_off.kind = 'offer'"),
  },
  {
    name: "aggQ + lastQ: offer alias UNION path (at least 2 occurrences of offer join hk_sales_lines by sku)",
    test: () => {
      const needle = "v.kind = 'offer'";
      const lines = src.split("\n");
      let count = 0;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes(needle) && lines.slice(i, i + 4).join("\n").includes("hk_sales_lines l ON l.item_number = a.sku")) count++;
      }
      return count >= 2;
    },
  },
];

const failures = checks.filter((c) => !c.test());

if (failures.length) {
  for (const f of failures) console.error(`  FAIL: ${f.name}`);
  console.error(`${LABEL} FAIL — ${failures.length} of ${checks.length} check(s) missing`);
  process.exit(1);
}

console.log(`${LABEL} PASS — all ${checks.length} offer-alias UNION branches present in desk.testers.service.ts`);
