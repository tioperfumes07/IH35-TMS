/**
 * Items with no brand (owner 2026-11-28 17:24 CT "wire all the data from the files … items … description engine correctly").
 *
 * Live 2026-11-28: 2,373 items have no brand, 735 of them on the owner's own inventory (HK inventory aging file has no brand
 * column; its names start with HK short forms — NR, MO, CL, TF, VSA …). The brand is never guessed: the owner picks it once per
 * short form, here. Picking it
 *  - saves the short form in perfume.brand_aliases (the same table the desk already reads — every future list line with that
 *    short form gets the brand by itself), unless the owner unticks "remember" (words like THE / EAU / PARIS are not a brand);
 *  - sets the brand on each item through updateItemFile, so each item gets its own history event and identity check.
 * An item that would become an item already on file under that brand is left as it is and listed (merge it there instead).
 */
import type pg from "pg";
import { z } from "zod";
import { ItemInvalid, updateItemFile } from "./items.service.js";

const PREFIX_SQL = `upper(split_part(btrim(i.name), ' ', 1))`;

export async function noBrandGroups(c: pg.PoolClient) {
  const groups = (await c.query<{ prefix: string; items: number; on_inventory: number; samples: string[]; alias_brand: string | null }>(
    `WITH g AS (
       SELECT ${PREFIX_SQL} AS prefix, count(*)::int AS items,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM perfume.item_costs ic WHERE ic.item_id = i.id))::int AS on_inventory,
              (array_agg(i.display_name ORDER BY i.display_name))[1:4] AS samples
         FROM perfume.items i
        WHERE i.merged_into_id IS NULL AND btrim(coalesce(i.brand, '')) = '' AND btrim(coalesce(i.name, '')) <> ''
        GROUP BY 1)
     SELECT g.*, (SELECT a.brand FROM perfume.brand_aliases a WHERE upper(a.alias) = g.prefix LIMIT 1) AS alias_brand
       FROM g ORDER BY g.on_inventory DESC, g.items DESC, g.prefix`)).rows;
  const total = groups.reduce((s, g) => s + g.items, 0);
  const on_inventory = groups.reduce((s, g) => s + g.on_inventory, 0);
  return { total, on_inventory, groups };
}

export const brandPrefixSchema = z.object({
  prefix: z.string().trim().min(1).max(40),
  brand: z.string().trim().min(1).max(80),
  remember: z.boolean().default(true),
  ids: z.array(z.string().uuid()).max(5000).optional(),
});

export async function applyBrandToPrefix(c: pg.PoolClient, uid: string, x: z.infer<typeof brandPrefixSchema>) {
  const prefix = x.prefix.toUpperCase();
  const brand = x.brand.toUpperCase();
  const items = (await c.query<{ id: string; display_name: string }>(
    `SELECT i.id::text, i.display_name FROM perfume.items i
      WHERE i.merged_into_id IS NULL AND btrim(coalesce(i.brand, '')) = '' AND ${PREFIX_SQL} = $1
        AND ($2::uuid[] IS NULL OR i.id = ANY($2::uuid[]))
      ORDER BY i.display_name`, [prefix, x.ids?.length ? x.ids : null])).rows;
  if (!items.length) throw new ItemInvalid(`No item without a brand starts with ${prefix}.`);
  if (x.remember) {
    await c.query(`INSERT INTO perfume.brand_aliases (alias, brand) VALUES ($1, $2) ON CONFLICT (alias) DO UPDATE SET brand = EXCLUDED.brand`, [prefix, brand]);
  }
  let updated = 0;
  const already_an_item: Array<{ id: string; display_name: string; reason: string }> = [];
  for (const it of items) {
    await c.query("SAVEPOINT brand_one");
    try {
      await updateItemFile(c, uid, it.id, { brand });
      await c.query("RELEASE SAVEPOINT brand_one");
      updated++;
    } catch (e) {
      await c.query("ROLLBACK TO SAVEPOINT brand_one");
      if (!(e instanceof ItemInvalid)) throw e;
      already_an_item.push({ ...it, reason: e.message });
    }
  }
  return { prefix, brand, remembered: x.remember, updated, already_an_item };
}
