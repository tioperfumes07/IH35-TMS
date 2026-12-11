/**
 * PERFUME — P4 phone_contact key dedup (L.95.2, 2026-12-10).
 *
 * Calls the existing mergeDuplicatePhoneContacts service function which handles
 * union-find over shared phone keys + name matching, keeps the best record,
 * and archives the rest with a reason. Rate limit: 1 call (which may process
 * multiple merges internally).
 *
 * Usage:
 *   node --env-file=/Users/jorgemunoz/.ih35-gate.env ./node_modules/.bin/tsx \
 *     tools/perfume-audit/repair-p4-phone-contacts.ts [--dry-run]
 */
import pg from "pg";
import { mergeDuplicatePhoneContacts } from "../../apps/backend/src/perfume/phone-contacts.service.js";

const DRY_RUN = process.argv.includes("--dry-run");
const DB_URL = process.env.DATABASE_URL ?? process.env.POOLER_URL;
if (!DB_URL) { console.error("DATABASE_URL or POOLER_URL required"); process.exit(1); }

const pool = new pg.Pool({ connectionString: DB_URL, max: 2, ssl: { rejectUnauthorized: false } });

async function run() {
  const c = await pool.connect();
  try {
    if (DRY_RUN) {
      // Show what would be merged without writing
      const rows = (await c.query<{ id: string; name: string | null; phone_keys: string[] }>(
        `SELECT id::text, name, phone_keys FROM perfume.phone_contacts WHERE archived_at IS NULL AND cardinality(phone_keys) > 0 ORDER BY imported_at, id`)).rows;
      const byKey = new Map<string, Array<{ id: string; name: string | null }>>();
      for (const r of rows) for (const k of new Set(r.phone_keys)) if (k.length >= 10) byKey.set(k, [...(byKey.get(k) ?? []), r]);
      let dupCount = 0;
      for (const [key, group] of byKey) {
        if (group.length < 2) continue;
        dupCount++;
        console.log(`Key ${key}: ${group.map((r) => `${r.id.slice(0, 8)} "${r.name ?? ""}" `).join(", ")}`);
      }
      console.log(`\nDRY-RUN: ${dupCount} duplicate key groups found`);
    } else {
      const result = await mergeDuplicatePhoneContacts(c as Parameters<typeof mergeDuplicatePhoneContacts>[0], null);
      console.log("Merge complete:", result);
    }
  } finally {
    c.release();
    await pool.end();
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
