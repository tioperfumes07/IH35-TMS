#!/usr/bin/env tsx
// RETIRED by LEAD L.90.2: direct prod writes are not allowed; superseded by matching.ts namePrefixHouses
/**
 * scripts/seed-perfume-brand-fixes-l84-2.ts — Brand alias corrections (L.84.2 item 3)
 *
 * Adds the following brand_aliases so the matching engine routes vendor lines to the
 * canonical brand, and updates existing items whose stored brand is an alias:
 *
 *   TUBBEES  → GRANDEUR          (TUBBEES is a GRANDEUR product line)
 *   VENTANA MARINE → STERLING     (sub-brand of Sterling Parfums)
 *   CURVE → LIZ CLAIBORNE         (CURVE is a Liz Claiborne fragrance line)
 *
 * Also fixes empty-brand item "LAPIDUS 100ml EDT M" → brand = TED LAPIDUS.
 *
 * Items that would become a twin of an existing canonical-brand item are listed in
 * "skipped" and left for the owner to merge manually.
 *
 * Usage (dry-run first, then apply):
 *   node --env-file=/Users/jorgemunoz/.ih35-gate.env scripts/seed-perfume-brand-fixes-l84-2.ts --dry-run
 *   node --env-file=/Users/jorgemunoz/.ih35-gate.env scripts/seed-perfume-brand-fixes-l84-2.ts --apply
 */
import pg from "pg";
import { identify, looseKey } from "../apps/backend/src/perfume/normalize.js";

const isDryRun = !process.argv.includes("--apply");

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set. Use --env-file=/Users/jorgemunoz/.ih35-gate.env");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });

const USMCA_OCI = "5c854333-6ea5-4faa-af31-67cb272fef80";

const ALIAS_FIXES: Array<{ alias: string; canonical: string }> = [
  { alias: "TUBBEES", canonical: "GRANDEUR" },
  { alias: "VENTANA MARINE", canonical: "STERLING" },
  { alias: "CURVE", canonical: "LIZ CLAIBORNE" },
];

async function main() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL app.bypass_rls = 'on'");

    const ownerRes = await client.query<{ id: string }>(
      `SELECT u.id::text FROM identity.users u
         JOIN org.operating_company_users ocu ON ocu.user_id = u.id
                                             AND ocu.operating_company_id = $1::uuid
        WHERE ocu.role = 'Owner' LIMIT 1`,
      [USMCA_OCI]
    );
    const ownerUid = ownerRes.rows[0]?.id;
    if (!ownerUid) throw new Error("No Owner user found for USMCA company");

    console.log(`Mode: ${isDryRun ? "DRY-RUN" : "APPLY"}\n`);

    // Step 1: Register brand aliases
    for (const { alias, canonical } of ALIAS_FIXES) {
      const existing = await client.query<{ brand: string }>(
        `SELECT brand FROM perfume.brand_aliases WHERE upper(alias) = upper($1)`, [alias]
      );
      if (existing.rows.length) {
        console.log(`ALIAS exists: "${alias}" → "${existing.rows[0]!.brand}" (want "${canonical}") — ${existing.rows[0]!.brand === canonical ? "matches, skip" : "CONFLICT — leaving as-is"}`);
      } else {
        console.log(`ALIAS add: "${alias}" → "${canonical}"`);
        if (!isDryRun) {
          await client.query(
            `INSERT INTO perfume.brand_aliases (alias, brand) VALUES (upper($1), upper($2))`,
            [alias, canonical]
          );
        }
      }
    }

    // Step 2: Move items whose brand is an alias to the canonical brand
    for (const { alias, canonical } of ALIAS_FIXES) {
      const items = await client.query<{ id: string; brand: string; name: string; size_ml: string | null; conc: string | null; gender: string | null; flags: string[] | null; identity_key: string; display_name: string }>(
        `SELECT id::text, brand, name, size_ml::text, conc, gender, flags, identity_key, display_name
           FROM perfume.items WHERE upper(brand) = upper($1) AND merged_into_id IS NULL
           ORDER BY display_name`,
        [alias]
      );
      if (!items.rows.length) {
        console.log(`\n"${alias}" items to rebrand: 0 (none found)`);
        continue;
      }
      console.log(`\n"${alias}" items to rebrand to "${canonical}": ${items.rows.length}`);

      let rebranded = 0;
      const skipped: string[] = [];

      for (const it of items.rows) {
        const flags = it.flags ?? [];
        const id2 = identify({
          description: [it.name, it.size_ml != null ? `${it.size_ml}ML` : "", it.conc ?? "", flags.join(" ")].filter(Boolean).join(" "),
          brand: canonical,
          gender: it.gender,
        });
        const newKey = id2.key;
        const conflict = await client.query<{ display_name: string }>(
          `SELECT display_name FROM perfume.items WHERE identity_key = $1 AND merged_into_id IS NULL AND id <> $2::uuid`,
          [newKey, it.id]
        );
        if (conflict.rows.length) {
          console.log(`  SKIP (twin exists): "${it.display_name}" → conflict: "${conflict.rows[0]!.display_name}"`);
          skipped.push(it.display_name);
          continue;
        }
        console.log(`  REBRAND: "${it.display_name}" → brand="${canonical}" (new key ${newKey})`);
        if (!isDryRun) {
          await client.query(
            `UPDATE perfume.items
               SET brand = $2, identity_key = $3, loose_key = $4,
                   display_name = $5, updated_at = now()
             WHERE id = $1::uuid`,
            [it.id, id2.brand || canonical, newKey, looseKey(id2), id2.nameText ? `${id2.brand || canonical} · ${id2.nameText}${it.size_ml ? ` · ${it.size_ml} ml` : ""}${it.conc ? ` · ${it.conc}` : ""}${it.gender ? ` · ${it.gender === "M" ? "Men" : it.gender === "F" ? "Women" : "Unisex"}` : ""}` : `${id2.brand || canonical} · ${it.size_ml ?? "?"}ml`]
          );
          await client.query(
            `INSERT INTO perfume.item_events (item_id, kind, detail, created_by)
             VALUES ($1::uuid, 'brand_corrected', $2::jsonb, $3::uuid)`,
            [it.id, JSON.stringify({ old_brand: alias, new_brand: canonical, reason: "L.84.2 brand-alias correction" }), ownerUid]
          );
          rebranded++;
        } else {
          rebranded++;
        }
      }
      console.log(`  → rebranded=${rebranded}, skipped=${skipped.length}`);
    }

    // Step 3: Fix empty-brand item LAPIDUS → TED LAPIDUS
    const lapidus = await client.query<{ id: string; name: string; display_name: string }>(
      `SELECT id::text, name, display_name FROM perfume.items
        WHERE merged_into_id IS NULL AND btrim(coalesce(brand, '')) = ''
          AND upper(split_part(btrim(name), ' ', 1)) = 'LAPIDUS' LIMIT 10`
    );
    console.log(`\nEmpty-brand LAPIDUS items: ${lapidus.rows.length}`);
    for (const it of lapidus.rows) {
      console.log(`  "${it.display_name}" → brand=TED LAPIDUS`);
      if (!isDryRun) {
        await client.query(
          `UPDATE perfume.items
             SET brand = 'TED LAPIDUS', updated_at = now(),
                 identity_key = replace(identity_key, '|', 'TED LAPIDUS|')
           WHERE id = $1::uuid AND btrim(coalesce(brand, '')) = ''`,
          [it.id]
        );
        await client.query(
          `INSERT INTO perfume.item_events (item_id, kind, detail, created_by)
           VALUES ($1::uuid, 'brand_corrected', $2::jsonb, $3::uuid)`,
          [it.id, JSON.stringify({ old_brand: null, new_brand: "TED LAPIDUS", reason: "L.84.2 empty-brand fix" }), ownerUid]
        );
      }
    }

    if (isDryRun) {
      console.log("\nDRY-RUN complete — no changes written. Run with --apply to apply.");
      await client.query("ROLLBACK");
    } else {
      await client.query("COMMIT");
      console.log("\nCOMMIT complete.");
    }
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
