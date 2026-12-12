#!/usr/bin/env tsx
/**
 * scripts/seed-l107-1-brand-aliases-and-unlink.ts — L.107.1 (CC-2 12-12-2026)
 *
 * 1. Adds brand aliases: VICTORINOX → SWISS ARMY, FRAGRANCE WORLD → FRENCH AVENUE.
 *    These 61 "wrong-brand" rows are actually correct (same bottle, alias brand) — not unlinked.
 * 2. Unlinks the 452 non-alias WRONG-class rows:
 *    sets match_status='review', item_id=NULL, match_method=NULL, recomputes suggestions.
 *    Rows linked by UPC get a upc_moved_out item_event so the barcode is no longer trusted.
 *
 * Usage:
 *   node --env-file=/abs/path.env scripts/seed-l107-1-brand-aliases-and-unlink.ts --dry-run
 *   node --env-file=/abs/path.env scripts/seed-l107-1-brand-aliases-and-unlink.ts --apply
 */
import pg from "pg";
import { readFileSync } from "fs";
import { matchLine } from "../apps/backend/src/perfume/matching.js";
import { looseKey } from "../apps/backend/src/perfume/normalize.js";
import { loadIndex } from "../apps/backend/src/perfume/desk.service.js";

const isDryRun = !process.argv.includes("--apply");
if (!process.env.DATABASE_URL) { console.error("DATABASE_URL not set"); process.exit(1); }

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

const BRAND_ALIASES: Array<{ alias: string; canonical: string }> = [
  { alias: "VICTORINOX",      canonical: "SWISS ARMY"     },
  { alias: "FRAGRANCE WORLD", canonical: "FRENCH AVENUE"  },
];

// Row IDs to unlink (452 non-alias WRONG rows from match-audit-12-12-classified.json)
const UNLINK_IDS: string[] = JSON.parse(
  readFileSync("/private/tmp/claude-501/s/081033657642/scratchpad/unlink-row-ids.json", "utf8")
);

async function main() {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL app.bypass_rls = 'on'");

    console.log(`Mode: ${isDryRun ? "DRY-RUN" : "APPLY"}\n`);

    // ── Step 1: Brand aliases ──────────────────────────────────────────────────
    for (const { alias, canonical } of BRAND_ALIASES) {
      const ex = await c.query<{ brand: string }>(
        `SELECT brand FROM perfume.brand_aliases WHERE upper(alias) = upper($1)`, [alias]);
      if (ex.rows.length) {
        const existing = ex.rows[0]!.brand;
        console.log(`ALIAS exists: "${alias}" → "${existing}"${existing.toUpperCase() === canonical.toUpperCase() ? " (match, skip)" : " (CONFLICT — leaving)"}`);
      } else {
        console.log(`ALIAS add: "${alias}" → "${canonical}"`);
        if (!isDryRun) await c.query(`INSERT INTO perfume.brand_aliases (alias, brand) VALUES (upper($1), upper($2))`, [alias, canonical]);
      }
    }

    // ── Step 2: Unlink WRONG rows ──────────────────────────────────────────────
    console.log(`\nUnlinking ${UNLINK_IDS.length} rows …`);
    const ix = await loadIndex(c);

    const rows = await c.query<{
      id: string; vendor_id: string; upc: string | null; sku: string | null;
      brand: string | null; description: string; size_text: string | null;
      gender_override: string | null; match_method: string | null; item_id: string | null;
    }>(`SELECT r.id, l.vendor_id, r.upc, r.sku, r.brand, r.description, r.size_text,
              r.gender_override, r.match_method, r.item_id::text
         FROM perfume.price_list_rows r JOIN perfume.price_lists l ON l.id = r.list_id
        WHERE r.id = ANY($1::uuid[])`, [UNLINK_IDS]);

    let unlinked = 0, upcMoved = 0, skipped = 0;
    for (const r of rows.rows) {
      const m = matchLine(ix, r.vendor_id,
        { upc: r.upc, sku: r.sku, description: r.description, brand: r.brand, size_text: r.size_text, gender: r.gender_override ?? null },
        { allowNewItem: false });

      if (isDryRun) {
        console.log(`  DRY unlink ${r.id} (${r.description.slice(0, 55)}) method=${r.match_method ?? "?"} → review; sug[0]=${m.suggestions[0]?.display_name ?? "none"}`);
        unlinked++;
        if (r.match_method === "upc" && r.upc && r.item_id) upcMoved++;
        continue;
      }

      if (r.match_method === "upc" && r.upc && r.item_id) {
        await c.query(
          `INSERT INTO perfume.item_events (item_id, kind, detail, created_by) VALUES ($1, 'upc_moved_out', $2::jsonb, NULL)`,
          [r.item_id, JSON.stringify({ upc: r.upc, row_id: r.id, reason: "l107_1_unlink_contradiction" })]);
        upcMoved++;
      }
      await c.query(
        `UPDATE perfume.price_list_rows SET item_id = NULL, match_method = NULL, match_status = 'review', suggestions = $2::jsonb, identity_key = $3, loose_key = $4 WHERE id = $1`,
        [r.id, JSON.stringify(m.suggestions), m.identity.key, looseKey(m.identity)]);
      unlinked++;
    }
    skipped = UNLINK_IDS.length - rows.rows.length;

    console.log(`\nResult: unlinked=${unlinked}, upc_moved_out=${upcMoved}, not_found=${skipped}`);

    if (isDryRun) {
      await c.query("ROLLBACK");
      console.log("\nDRY-RUN — rolled back. Re-run with --apply to write.");
    } else {
      await c.query("COMMIT");
      console.log("\nCOMMITTED.");
    }
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
