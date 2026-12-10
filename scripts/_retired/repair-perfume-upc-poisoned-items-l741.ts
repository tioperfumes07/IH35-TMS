// RETIRED by LEAD L.90.2: direct prod writes are not allowed; this was a one-off L.74.1 repair already applied
/**
 * L.74.1 audited repair: remove UPCs from items that only acquired them through non-authoritative
 * match methods (name/alias — not upc/confirmed/key). Writes item_events for each change.
 * No deletes of items or rows; only item_upcs rows are removed (the wrong barcode assignments).
 *
 * Run with: DATABASE_URL=... npx tsx scripts/repair-perfume-upc-poisoned-items-l741.ts [--dry-run]
 */
import pg from "pg";

const DRY_RUN = process.argv.includes("--dry-run");
const { DATABASE_URL } = process.env;
if (!DATABASE_URL) { console.error("DATABASE_URL required"); process.exit(1); }

const pool = new pg.Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } });

async function main() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Find item_upcs rows whose UPC was ONLY ever seen on matched rows via name/alias methods — never
    // via upc/confirmed/key. These are the poisoned assignments from RC1 (wrong method learning).
    const { rows: poisoned } = await client.query<{
      upc: string; item_id: string; display_name: string; brand: string;
    }>(`
      SELECT u.upc, u.item_id::text, i.display_name, i.brand
        FROM perfume.item_upcs u
        JOIN perfume.items i ON i.id = u.item_id
       WHERE NOT EXISTS (
         SELECT 1 FROM perfume.price_list_rows r
           JOIN perfume.price_lists l ON l.id = r.list_id AND l.voided_at IS NULL
          WHERE r.upc = u.upc
            AND r.item_id = u.item_id
            AND r.match_method IN ('upc', 'confirmed', 'key')
       )
         AND EXISTS (
         SELECT 1 FROM perfume.price_list_rows r2
           JOIN perfume.price_lists l2 ON l2.id = r2.list_id AND l2.voided_at IS NULL
          WHERE r2.upc = u.upc
            AND r2.item_id = u.item_id
            AND r2.match_method IN ('name', 'alias')
       )
      ORDER BY i.brand, i.display_name
    `);

    console.log(`Found ${poisoned.length} poisoned UPC assignments`);
    if (DRY_RUN) {
      for (const r of poisoned) console.log(`  DRY-RUN: ${r.upc} on "${r.display_name}" (${r.brand})`);
      await client.query("ROLLBACK");
      return;
    }

    const SYSTEM_UID = "00000000-0000-0000-0000-000000000000";
    let removed = 0;
    for (const r of poisoned) {
      await client.query(
        `DELETE FROM perfume.item_upcs WHERE upc = $1 AND item_id = $2::uuid`, [r.upc, r.item_id]);
      await client.query(
        `INSERT INTO perfume.item_events (item_id, kind, detail, created_by)
         VALUES ($1::uuid, 'upc_removed', $2::jsonb, $3::uuid)`,
        [r.item_id, JSON.stringify({ upc: r.upc, reason: "RC1-repair-l741", method: "name/alias" }), SYSTEM_UID]);
      removed++;
      console.log(`  REMOVED: ${r.upc} from "${r.display_name}"`);
    }

    await client.query("COMMIT");
    console.log(`\nRC1 repair complete: ${removed} poisoned UPC assignments removed, item_events written.`);
  } catch (e) {
    await client.query("ROLLBACK");
    console.error("ROLLBACK:", e);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
