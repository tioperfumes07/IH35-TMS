/**
 * Items with no brand (owner 2026-11-28 17:24 CT): grouped by the short form the name starts with; the owner names the brand
 * once → remembered as a brand alias, each item gets the brand with its own history event; an item that would collide with
 * an item already on file is left and listed. Real Postgres, one transaction rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { applyBrandToPrefix, noBrandGroups } from "./items-brand.service.js";
import { ItemInvalid } from "./items.service.js";
import { canonicalizeItemBrands } from "./desk.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("items with no brand (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  const item = async (brand: string, name: string) => (await db.query<{ id: string }>(
    `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name) VALUES ($1, $2, 100, 'EDP', 'W', $3, 'x', $4) RETURNING id::text`,
    [brand, name, `${brand}|${name}|100|EDP|W|`, `${brand ? brand + " · " : ""}${name} · 100 ml`])).rows[0]!.id;

  it("groups by short form, names the brand once, remembers it, history per item, collisions listed not changed", async () => {
    const a = await item("", "ZZQB FLOWER EDP");
    const b = await item("", "ZZQB NIGHT EDP");
    await db.query(`INSERT INTO perfume.item_costs (item_id, avg_cost_cents) VALUES ($1::uuid, 1200)`, [a]);

    const g = (await noBrandGroups(db as never)).groups.find((x) => x.prefix === "ZZQB")!;
    expect(g).toMatchObject({ items: 2, on_inventory: 1, alias_brand: null });
    expect(g.samples.length).toBe(2);

    // A third, brandless item whose identity under the chosen brand is already an item on file → left alone and listed.
    await item("ZZQ BRANDCO", "ZZQB RAIN EDP");
    const c = await item("", "ZZQB RAIN EDP");

    const r = await applyBrandToPrefix(db as never, TEST_OWNER_USER_ID, { prefix: "zzqb", brand: "zzq brandco", remember: true });
    expect(r.updated).toBe(2);
    expect(r.already_an_item.map((x) => x.id)).toEqual([c]);
    const brands = (await db.query(`SELECT id::text, brand FROM perfume.items WHERE id = ANY($1::uuid[]) ORDER BY id`, [[a, b, c]])).rows;
    expect(Object.fromEntries(brands.map((x) => [x.id, x.brand]))).toEqual({ [a]: "ZZQ BRANDCO", [b]: "ZZQ BRANDCO", [c]: "" });
    expect((await db.query(`SELECT brand FROM perfume.brand_aliases WHERE alias = 'ZZQB'`)).rows[0].brand).toBe("ZZQ BRANDCO");
    const ev = (await db.query(`SELECT count(*)::int n FROM perfume.item_events WHERE item_id = $1::uuid`, [a])).rows[0].n;
    expect(ev).toBeGreaterThanOrEqual(1);

    // Group now holds only the collision; remember=false never writes an alias; nothing left → refused.
    expect((await noBrandGroups(db as never)).groups.find((x) => x.prefix === "ZZQB")).toMatchObject({ items: 1, alias_brand: "ZZQ BRANDCO" });
    await item("", "ZZQEAU MIST");
    await applyBrandToPrefix(db as never, TEST_OWNER_USER_ID, { prefix: "ZZQEAU", brand: "ZZQ OTHER", remember: false });
    expect((await db.query(`SELECT count(*)::int n FROM perfume.brand_aliases WHERE alias = 'ZZQEAU'`)).rows[0].n).toBe(0);
    await expect(applyBrandToPrefix(db as never, TEST_OWNER_USER_ID, { prefix: "ZZQEAU", brand: "ZZQ OTHER", remember: false })).rejects.toBeInstanceOf(ItemInvalid);
  });

  it("owner 19:19 CT: a brand-spelling merge carries the merged item's avg cost to the survivor (never left on the merged item)", async () => {
    const good = await item("ZZQ HOUSE", "ZZQCOST ONE EDP");
    const twin = await item("ZZQ H0USE", "ZZQCOST ONE EDP");
    await db.query(`INSERT INTO perfume.item_costs (item_id, avg_cost_cents) VALUES ($1::uuid, 4321)`, [twin]);
    await db.query(`INSERT INTO perfume.brand_aliases (alias, brand) VALUES ('ZZQ H0USE', 'ZZQ HOUSE')`);
    const r = await canonicalizeItemBrands(db as never);
    expect(r.merged).toBeGreaterThanOrEqual(1);
    expect((await db.query(`SELECT merged_into_id::text m FROM perfume.items WHERE id = $1::uuid`, [twin])).rows[0].m).toBe(good);
    expect((await db.query(`SELECT avg_cost_cents::int c FROM perfume.item_costs WHERE item_id = $1::uuid`, [good])).rows[0].c).toBe(4321);
  });
});
