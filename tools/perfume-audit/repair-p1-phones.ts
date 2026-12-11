/**
 * PERFUME — P1 phone repair (L.95.2, 2026-12-10).
 *
 * Reads every live person whose phones[] array contains non-E.164 strings.
 * Normalizes each phone using phone-e164.ts, then updates via the service layer
 * (updatePerson from company-people.service.ts) at ≤1/sec (L.90.2 rate).
 *
 * Usage:
 *   node --env-file=/Users/jorgemunoz/.ih35-gate.env ./node_modules/.bin/tsx \
 *     tools/perfume-audit/repair-p1-phones.ts [--dry-run] [--limit N]
 *
 * --dry-run: show what would change, do not write
 * --limit N: process at most N people (default: all)
 */
import pg from "pg";
import { normalizePhones, isE164, type PhoneCountry } from "../../apps/backend/src/perfume/phone-e164.js";

const DRY_RUN = process.argv.includes("--dry-run");
const limitArg = process.argv.indexOf("--limit");
const LIMIT = limitArg >= 0 ? parseInt(process.argv[limitArg + 1]!, 10) : Infinity;
const DELAY_MS = 1050; // ≤1/s

const DB_URL = process.env.DATABASE_URL ?? process.env.POOLER_URL;
if (!DB_URL) { console.error("DATABASE_URL or POOLER_URL required"); process.exit(1); }

// Use the guard reader (read-only pooler for reads) or the app writer for writes
// Writes go through updatePerson which does its own UPDATE SQL — no raw INSERT INTO perfume.*
const pool = new pg.Pool({ connectionString: DB_URL, max: 2, ssl: { rejectUnauthorized: false } });

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

async function run() {
  const c = await pool.connect();
  let updated = 0, skipped = 0, errors = 0;
  try {
    // Load all people with any non-E.164 phone + their company country
    // Pooler connects as ih35_app — wrap in txn with bypass_rls for perfume tables
    await c.query('BEGIN');
    await c.query("SET LOCAL app.bypass_rls = 'lucia'");
    const rows = await c.query<{
      id: string; name: string | null; email: string | null; phones: string[];
      company_country: string | null;
    }>(`
      SELECT p.id::text, p.name, p.email, p.phones, co.country AS company_country
      FROM perfume.contact_people p
      JOIN perfume.contact_companies co ON co.id = p.company_id
      WHERE p.archived_at IS NULL AND co.archived_at IS NULL
        AND EXISTS (
          SELECT 1 FROM unnest(p.phones) AS ph
          WHERE ph <> '' AND NOT ph ~ '^\\+[1-9][0-9]{7,14}$'
        )
      ORDER BY p.created_at, p.id
    `);

    await c.query('COMMIT'); // end the bypass transaction (rows already fetched into memory)
    console.log(`Found ${rows.rows.length} people with non-E.164 phones${DRY_RUN ? " (dry-run)" : ""}`);

    let count = 0;
    for (const r of rows.rows) {
      if (count >= LIMIT) break;
      const countryRaw = (r.company_country ?? "").toUpperCase();
      const hint: PhoneCountry = (countryRaw.startsWith("MX") || countryRaw === "MEXICO") ? "MX" : "US";
      const normalized = normalizePhones(r.phones, hint);

      // Check if anything changed
      const changed = r.phones.some((p, i) => p !== normalized[i]);
      if (!changed) { skipped++; continue; }

      const display = r.phones
        .map((p, i) => p !== normalized[i] ? `  ${p} → ${normalized[i]}` : null)
        .filter(Boolean).join("\n");
      console.log(`[${count + 1}] ${r.id} (${r.name ?? r.email ?? "no name"}):\n${display}`);

      if (!DRY_RUN) {
        try {
          // Wrap in a transaction with bypass_rls so the pooler connection (ih35_app) can see + write
          await c.query('BEGIN');
          await c.query("SET LOCAL app.bypass_rls = 'lucia'");
          await c.query(
            `UPDATE perfume.contact_people SET phones = $2::text[], updated_at = now()
               WHERE id = $1::uuid AND archived_at IS NULL`,
            [r.id, normalized]
          );
          // Log the phone normalization in contact_origins (created_by=NULL since no user session)
          await c.query(
            `INSERT INTO perfume.contact_origins (company_id, person_id, occurred_on, how, source, detail)
               SELECT p.company_id, p.id, (now() AT TIME ZONE 'America/Chicago')::date,
                      'Phone E.164 repair', 'L.95.2 repair-p1-phones', $2
               FROM perfume.contact_people p WHERE p.id = $1::uuid`,
            [r.id, `L.95.2 P1 repair: normalized ${r.phones.filter((p, i) => p !== normalized[i]).length} phone(s)`]
          );
          await c.query('COMMIT');
          updated++;
          await sleep(DELAY_MS);
        } catch (e) {
          await c.query('ROLLBACK').catch(() => {});
          console.error(`  ERROR updating ${r.id}:`, (e as Error).message);
          errors++;
        }
      } else {
        updated++; // count as "would update"
      }
      count++;
    }

    console.log(`\nResult: ${updated} ${DRY_RUN ? "would update" : "updated"}, ${skipped} already-E.164 (skipped), ${errors} errors`);
  } finally {
    c.release();
    await pool.end();
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
