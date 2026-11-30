/**
 * Direct brand domains (owner 2026-11-30 08:15 / 08:16 CT: "direct brands can only be vendors ... any email with direct brands such as the
 * house brands ... the same goes to chanel, bond"). The domains are the catalog kind 'direct_brand_domain' (perfume.catalog_values,
 * migration 202617600100) — the owner adds, edits and archives them on Catalogs › Direct brand domains. The import classifier reads the
 * live ones once per batch (CC3 L.70.2 logic, landed by P1).
 */
import type pg from "pg";

/** Live direct-brand domains, lower case — used by the import classifier. */
export async function activeBrandDomainSet(c: Pick<pg.PoolClient, "query">): Promise<Set<string>> {
  const rows = (await c.query<{ value: string }>(
    `SELECT value FROM perfume.catalog_values WHERE kind = 'direct_brand_domain' AND archived_at IS NULL`)).rows;
  return new Set(rows.map((r) => r.value.trim().toLowerCase().replace(/^www\./, "")));
}
