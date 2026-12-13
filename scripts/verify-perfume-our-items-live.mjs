#!/usr/bin/env node
/**
 * Live data test: our Nov / Dec items (HK inventory, HK sales, TIO lists) are linked to ONE correct item, and every vendor price
 * in the app is the price on the vendor's own file. Read-only. Exit 1 when any defect is found.
 *
 * Owner 12-13-2026 16:01 CT: "continue testing and checking each of my items from nov and December lists inventory and sales and
 * everything and make sure they are correctly matched with vendors and prices real etc and there are no mistakes. Create tests and
 * verify I want 100% real and accurate".
 *
 * Run:  DATABASE_URL=<read-only prod url> node scripts/verify-perfume-our-items-live.mjs
 *
 * Tests (all on non-voided HK reports dated 2026-11-01 or later; merged items resolve to the item they were merged into):
 *   T1  HK fragrance stock lines (item group 03) with no item.
 *   T2  One HK item number pointing at more than one item (Nov vs Dec report must agree).
 *   T3  HK invoiced sales lines whose item is not the item the HK inventory gives that HK number.
 *   T4  HK sales periods whose item is not the item the HK inventory gives that HK number.
 *   T5  TIO My inventory / My offer list lines (current) whose item is not the item the HK inventory gives their HK number.
 *   T6  TIO lines (current) with no item although their HK number has one.
 *   T7  Current vendor / competitor lines on an item whose price is not a value in the line as read from the vendor's file
 *       (lines the owner re-priced by hand — raw.price_edits — and lists read from PDF text are checked separately).
 *   T8  HK stock / sales lines still sitting on a merged item (stock and sales reports read live items only).
 *   T9  Current vendor lines still sitting on a merged item.
 */
import pg from "pg";

const SNAP = `SELECT id FROM perfume.inventory_snapshots WHERE voided_at IS NULL AND as_of >= '2026-11-01'`;
// Every item id -> the live item it ends at (merge chains of any depth) and how deep it sits.
const CH = `ch(id, live, depth) AS (SELECT id, id, 0 FROM perfume.items WHERE merged_into_id IS NULL
  UNION ALL SELECT i.id, ch.live, ch.depth + 1 FROM perfume.items i JOIN ch ON i.merged_into_id = ch.id WHERE ch.depth < 20)`;
const INV = `inv AS (SELECT x.item_number, min(ch.live::text)::uuid AS item FROM perfume.inventory_snapshot_lines x JOIN ch ON ch.id = x.item_id
  WHERE x.snapshot_id IN (${SNAP}) GROUP BY 1 HAVING count(DISTINCT ch.live) = 1)`;

export const TESTS = [
  ["T1 HK fragrance stock lines with no item", `SELECT count(*)::int n FROM perfume.inventory_snapshot_lines x
     WHERE x.snapshot_id IN (${SNAP}) AND x.item_id IS NULL AND x.item_group = '03' AND x.product_name <> 'AVAILABLE TO USE'`],
  ["T2 HK item number on more than one item", `WITH RECURSIVE ${CH} SELECT count(*)::int n FROM (SELECT x.item_number
     FROM perfume.inventory_snapshot_lines x JOIN ch ON ch.id = x.item_id WHERE x.snapshot_id IN (${SNAP}) GROUP BY 1
     HAVING count(DISTINCT ch.live) > 1) z`],
  ["T3 HK sales lines on another item than the HK inventory", `WITH RECURSIVE ${CH}, ${INV} SELECT count(*)::int n FROM perfume.hk_sales_lines s
     JOIN inv USING (item_number) LEFT JOIN ch ON ch.id = s.item_id WHERE ch.live IS DISTINCT FROM inv.item`],
  ["T4 HK sales periods on another item than the HK inventory", `WITH RECURSIVE ${CH}, ${INV} SELECT count(*)::int n FROM perfume.item_sales_periods p
     JOIN inv USING (item_number) LEFT JOIN ch ON ch.id = p.item_id WHERE p.snapshot_id IN (${SNAP}) AND ch.live IS DISTINCT FROM inv.item`],
  ["T5 TIO list lines on another item than the HK inventory", `WITH RECURSIVE ${CH}, ${INV} SELECT count(*)::int n FROM perfume.price_list_rows r
     JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id JOIN inv ON inv.item_number = r.sku
     JOIN ch ON ch.id = r.item_id WHERE v.name LIKE 'TIO ·%' AND l.is_current AND l.voided_at IS NULL AND ch.live <> inv.item`],
  ["T6 TIO list lines with no item (HK number has one)", `WITH RECURSIVE ${CH}, ${INV} SELECT count(*)::int n FROM perfume.price_list_rows r
     JOIN perfume.price_lists l ON l.id = r.list_id JOIN perfume.vendors v ON v.id = l.vendor_id JOIN inv ON inv.item_number = r.sku
     WHERE v.name LIKE 'TIO ·%' AND l.is_current AND l.voided_at IS NULL AND r.item_id IS NULL`],
  ["T7 vendor prices not on the vendor's file", `SELECT count(*)::int n FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
     WHERE l.is_current AND l.voided_at IS NULL AND l.source_kind <> 'pdf_text' AND r.price_cents IS NOT NULL AND r.item_id IS NOT NULL
     AND jsonb_typeof(r.raw) = 'object' AND NOT (r.raw ? 'price_edits')
     AND NOT EXISTS (SELECT 1 FROM jsonb_each_text(r.raw) e WHERE regexp_replace(e.value, '[$, ]', '', 'g') ~ '^-?[0-9]+(\\.[0-9]+)?$'
       AND abs(round(regexp_replace(e.value, '[$, ]', '', 'g')::numeric * 100) - r.price_cents) <= 1)`],
  ["T8 HK stock / sales lines left on a merged item (reports read live items only)", `WITH RECURSIVE ${CH} SELECT (
     (SELECT count(*) FROM perfume.inventory_snapshot_lines x JOIN ch ON ch.id = x.item_id WHERE x.snapshot_id IN (${SNAP}) AND ch.depth > 0)
   + (SELECT count(*) FROM perfume.hk_sales_lines s JOIN ch ON ch.id = s.item_id WHERE ch.depth > 0)
   + (SELECT count(*) FROM perfume.item_sales_periods p JOIN ch ON ch.id = p.item_id WHERE p.snapshot_id IN (${SNAP}) AND ch.depth > 0))::int n`],
  ["T9 current vendor lines left on a merged item", `SELECT count(*)::int n FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
     JOIN perfume.items i ON i.id = r.item_id WHERE l.is_current AND l.voided_at IS NULL AND i.merged_into_id IS NOT NULL`],
];

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is required (read-only production URL)."); process.exit(2); }
  const c = new pg.Client({ connectionString: url, ssl: url.includes("localhost") ? undefined : { rejectUnauthorized: false } });
  await c.connect();
  let bad = 0;
  try {
    await c.query("BEGIN READ ONLY");
    await c.query("SET LOCAL app.bypass_rls = 'lucia'");
    for (const [name, sql] of TESTS) {
      const n = (await c.query(sql)).rows[0].n;
      bad += n;
      console.log(`${n === 0 ? "PASS" : "FAIL"}  ${name}: ${n}`);
    }
    await c.query("COMMIT");
  } finally { await c.end(); }
  console.log(bad === 0 ? "ALL PASS" : `DEFECTS: ${bad}`);
  process.exit(bad === 0 ? 0 : 1);
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(2); });
