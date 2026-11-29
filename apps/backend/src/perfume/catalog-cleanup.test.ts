/** Owner 17:35 CT: product types without genders; customer types without overlaps. Preview, then Apply moves carriers + history. */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { applyCleanup, CLEANUP_PLAN, mergeCatalogValue, previewCleanup } from "./catalog-cleanup.service.js";
import { addCatalogValue } from "./leads.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("catalog cleanup (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect(); await db.query("BEGIN"); await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("Tester Man → Tester keeps the gender, archives the old value, writes item history; customer type merges", async () => {
    for (const [k, v] of [["product_type", "Tester Man"], ["product_type", "Tester"], ["customer_type", "Perfume shop"]]) {
      await db.query(`INSERT INTO perfume.catalog_values (kind, value) SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values WHERE kind = $1 AND value = $2 AND archived_at IS NULL)`, [k, v]);
    }
    const item = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, product_type, identity_key, loose_key, display_name)
       VALUES ('ZQC', 'CLEAN', 100, 'EDT', 'M', 'Tester Man', 'ZQC|CLEAN|100|EDT|M|', 'x', 'ZQC · CLEAN') RETURNING id::text`)).rows[0]!.id;
    const co = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role, customer_type) VALUES ('Zqc Shop', 'test', 'customer', 'Perfume shop') RETURNING id::text`)).rows[0]!.id;
    const pv = await previewCleanup(db);
    const row = pv.rows.find((r) => r.key === "product_type:Tester Man")!;
    expect(row.to).toBe("Tester");
    expect(row.carriers).toBeGreaterThanOrEqual(1);
    const keys = CLEANUP_PLAN.filter((r) => r.key === "product_type:Tester Man" || r.key === "customer_type:Perfume shop").map((r) => r.key);
    const r = await applyCleanup(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, keys);
    expect(r.applied).toBe(2);
    expect((await db.query(`SELECT product_type, gender FROM perfume.items WHERE id = $1::uuid`, [item])).rows[0]).toEqual({ product_type: "Tester", gender: "M" });
    expect((await db.query(`SELECT customer_type FROM perfume.contact_companies WHERE id = $1::uuid`, [co])).rows[0].customer_type).toBe("Perfume retail");
    expect((await db.query(`SELECT count(*)::int n FROM perfume.catalog_values WHERE kind = 'product_type' AND value = 'Tester Man' AND archived_at IS NULL`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT count(*)::int n FROM perfume.catalog_values WHERE kind = 'product_type' AND value IN ('Regular', 'Kids', 'Dupe', 'Sample', 'Vial') AND archived_at IS NULL`)).rows[0].n).toBe(5);
    expect((await db.query(`SELECT detail->>'via' AS via FROM perfume.item_events WHERE item_id = $1::uuid ORDER BY created_at DESC LIMIT 1`, [item])).rows[0].via).toBe("catalog_cleanup");
    expect((await previewCleanup(db)).rows.find((x) => x.key === "product_type:Tester Man")!.done).toBe(true);
    // Business type slug → English name (owner 17:35 CT "type and sub type").
    await db.query(`INSERT INTO perfume.catalog_values (kind, value) SELECT 'segment', 'cervezas' WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values WHERE kind = 'segment' AND value = 'cervezas' AND archived_at IS NULL)`);
    const beer = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source, segment) VALUES ('Zqc Cervezas', 'test', 'cervezas') RETURNING id::text`)).rows[0]!.id;
    expect((await applyCleanup(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, ["segment:cervezas"])).applied).toBe(1);
    expect((await db.query(`SELECT segment FROM perfume.contact_companies WHERE id = $1::uuid`, [beer])).rows[0].segment).toBe("Beer depot");
  });

  it("merge one value into another of the same list: carriers move, merged value archived; other list refused", async () => {
    const add = async (kind: string, value: string) => (await db.query<{ id: string }>(`INSERT INTO perfume.catalog_values (kind, value) VALUES ($1, $2) RETURNING id::text`, [kind, value])).rows[0]!.id;
    const a = await add("vendor_type", "Zqm Trader Co"), b = await add("vendor_type", "Zqm Traders"), other = await add("customer_type", "Zqm Other");
    const co = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source, role, vendor_type) VALUES ('Zqm Vendor', 'test', 'vendor', 'Zqm Trader Co') RETURNING id::text`)).rows[0]!.id;
    await expect(mergeCatalogValue(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, a, other)).rejects.toThrow(/same list/);
    const r = await mergeCatalogValue(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, a, b);
    expect(r).toEqual({ moved: 1, into: "Zqm Traders" });
    expect((await db.query(`SELECT vendor_type FROM perfume.contact_companies WHERE id = $1::uuid`, [co])).rows[0].vendor_type).toBe("Zqm Traders");
    expect((await db.query(`SELECT archived_at IS NOT NULL AS gone FROM perfume.catalog_values WHERE id = $1::uuid`, [a])).rows[0].gone).toBe(true);
  });

  it("contact category split: Phone note → review tag, (Market Directory) → relationship + tag, relationship out of industries", async () => {
    const mk = async (main: string | null, cats: string[]) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, main_category, categories) VALUES ('Zqs ' || gen_random_uuid(), 'test', $1, $2::text[]) RETURNING id::text`, [main, cats])).rows[0]!.id;
    const a = await mk("Phone: Mexico - review", ["Phone: Mexico - review", "Perfume"]);
    const b = await mk(null, ["Potential customer (Market Directory)", "Beer"]);
    const d = await mk(null, ["Supplier / Brand", "Cosmetics"]);
    const keys = ["split:tag:Phone: Mexico - review", "split:dir:Potential customer (Market Directory)", "split:rel:Supplier / Brand"];
    await applyCleanup(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, keys);
    const row = async (id: string) => (await db.query(`SELECT main_category, categories, review_tags FROM perfume.contact_companies WHERE id = $1::uuid`, [id])).rows[0];
    expect(await row(a)).toEqual({ main_category: null, categories: ["Perfume"], review_tags: ["Phone: Mexico - review"] });
    expect(await row(b)).toEqual({ main_category: "Potential customer", categories: ["Beer"], review_tags: ["Market Directory"] });
    expect(await row(d)).toEqual({ main_category: "Supplier / Brand", categories: ["Cosmetics"], review_tags: [] });
    expect((await db.query(`SELECT count(*)::int n FROM perfume.lead_events WHERE entity_id = $1::uuid AND action = 'category_split'`, [b])).rows[0].n).toBe(1);
  });

  it("plan v2 (owner 19:28 CT): a product type that is an item category moves to the category; owner 19:58 CT: no row moves Duty free between lists", async () => {
    await db.query(`INSERT INTO perfume.catalog_values (kind, value) SELECT 'product_type', 'Body Mist' WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values WHERE kind = 'product_type' AND value = 'Body Mist' AND archived_at IS NULL)`);
    await db.query(`INSERT INTO perfume.catalog_values (kind, value) SELECT 'industry', 'Duty free' WHERE NOT EXISTS (SELECT 1 FROM perfume.catalog_values WHERE kind = 'industry' AND value = 'Duty free' AND archived_at IS NULL)`);
    const mk = async (name: string, cat: string | null) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, product_type, category, identity_key, loose_key, display_name)
       VALUES ('ZQV', $1, 250, 'EDT', 'W', 'Body Mist', $2, 'ZQV|' || $1 || '|250|EDT|W|', 'x', 'ZQV · ' || $1) RETURNING id::text`, [name, cat])).rows[0]!.id;
    const a = await mk("MIST A", "Perfume"); const b = await mk("MIST B", null); const k = await mk("MIST C", "Hair care");
    const co = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, categories) VALUES ('Zqv Duty', 'test', ARRAY['Duty free', 'Perfume']) RETURNING id::text`)).rows[0]!.id;
    const pv = await previewCleanup(db);
    expect(pv.rows.find((r) => r.key === "split:type:Body Mist")).toMatchObject({ list: "Item categories", done: false });
    await applyCleanup(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, ["split:type:Body Mist", "split:ind:Duty free"]);
    // Owner 19:58 CT: the Duty free row is gone — the company keeps Duty free where he put it.
    const item = async (id: string) => (await db.query(`SELECT product_type, category FROM perfume.items WHERE id = $1::uuid`, [id])).rows[0];
    expect(await item(a)).toEqual({ product_type: "Regular", category: "Body Mist" });
    expect(await item(b)).toEqual({ product_type: "Regular", category: "Body Mist" });
    expect(await item(k)).toEqual({ product_type: "Regular", category: "Hair care" });
    expect((await db.query(`SELECT detail FROM perfume.item_events WHERE item_id = $1::uuid ORDER BY created_at DESC LIMIT 1`, [a])).rows[0].detail)
      .toMatchObject({ from: { product_type: "Body Mist", category: "Perfume" }, to: { product_type: "Regular", category: "Body Mist" } });
    expect((await db.query(`SELECT count(*)::int n FROM perfume.catalog_values WHERE kind = 'product_type' AND value = 'Body Mist' AND archived_at IS NULL`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT categories FROM perfume.contact_companies WHERE id = $1::uuid`, [co])).rows[0]).toEqual({ categories: ["Duty free", "Perfume"] });
    expect(pv.rows.some((r) => r.key === "split:ind:Duty free")).toBe(false);
  });

  it("country of origin list holds the items' 2-letter codes (migration 202617210100); a name is refused", async () => {
    const codes = (await db.query<{ value: string }>(`SELECT value FROM perfume.catalog_values WHERE kind = 'origin_country' AND archived_at IS NULL`)).rows.map((r) => r.value);
    expect(codes).toEqual(expect.arrayContaining(["FR", "IT", "US", "AE"]));
    expect(codes.every((x) => /^[A-Z]{2}$/.test(x))).toBe(true);
    await expect(addCatalogValue(db as unknown as pg.PoolClient, TEST_OWNER_USER_ID, { kind: "origin_country", value: "Peru" })).rejects.toThrow(/2-letter code/);
  });
});
