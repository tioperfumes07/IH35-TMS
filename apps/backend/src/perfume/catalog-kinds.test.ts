/**
 * Every catalog kind the database accepts (perfume.catalog_values CHECK) is one the Catalogs list knows — a kind the DB takes but
 * CATALOG_KINDS lacks made GET /api/v1/perfume/catalogs 500 on prod (shipping_method, migration 202617220100). Real Postgres.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { CATALOG_KINDS, listCatalogs, RETIRED_CATALOG_KINDS } from "./leads.service.js";
import { createItem } from "./items.service.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
describeIntegration("catalog kinds match the database (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("CATALOG_KINDS covers every kind in catalog_values_kind_check, and the list loads with a row of each", async () => {
    const def = (await db.query<{ d: string }>(
      `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conname = 'catalog_values_kind_check' AND conrelid = 'perfume.catalog_values'::regclass`)).rows[0]!.d;
    const dbKinds = [...def.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]!);
    expect(dbKinds.length).toBeGreaterThan(5);
    expect(dbKinds.filter((k) => !(CATALOG_KINDS as readonly string[]).includes(k))).toEqual([]);
    // …and the other way: every kind the code offers (Catalogs screen, item pickers) is one the database can hold.
    // L.68.2 shipped Brands + Packaging units in CATALOG_KINDS while the CHECK still refused them — 0 values could ever be saved.
    expect((CATALOG_KINDS as readonly string[]).filter((k) => !dbKinds.includes(k))).toEqual([]);
    for (const k of dbKinds) {
      await db.query(`INSERT INTO perfume.catalog_values (kind, value, sort) VALUES ($1, $2, 999) ON CONFLICT DO NOTHING`, [k, k === "origin_country" ? "ZZ" : `ZZ kind test ${k}`]);
    }
    const list = await listCatalogs(db as never);
    // Relationship (category) and Business type (segment) are retired (owner 2026-11-29 18:59 CT): never offered, every other kind is.
    expect(list.kinds.map((k) => k.kind)).toEqual(expect.arrayContaining(dbKinds.filter((k) => !RETIRED_CATALOG_KINDS.has(k))));
    expect(list.kinds.map((k) => k.kind).filter((k) => RETIRED_CATALOG_KINDS.has(k))).toEqual([]);
  });

  it("Concentration is a catalog: a value not in it is refused; once added it is written as picked; a new size joins Sizes", async () => {
    await expect(createItem(db as never, TEST_OWNER_USER_ID, { brand: "ZZCONC", name: "ELIXIR TEST", size_ml: 63, conc: "ELIXIR" } as never)).rejects.toThrow(/Catalogs → Concentration/);
    await db.query(`INSERT INTO perfume.catalog_values (kind, value, sort) VALUES ('concentration', 'ELIXIR', 70)`);
    const it = await createItem(db as never, TEST_OWNER_USER_ID, { brand: "ZZCONC", name: "ELIXIR TEST", size_ml: 63, conc: "elixir" } as never);
    const row = (await db.query<{ conc: string }>(`SELECT conc FROM perfume.items WHERE id = $1`, [it.id])).rows[0]!;
    expect(row.conc).toBe("ELIXIR");
    const size = (await db.query(`SELECT 1 FROM perfume.catalog_values WHERE kind = 'size' AND value = '63' AND archived_at IS NULL`)).rowCount;
    expect(size).toBe(1);
  });
});
