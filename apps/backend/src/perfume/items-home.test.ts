import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { itemsHome } from "./items-home.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("itemsHome — combined CTE replaces 4 serial queries (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("returns all required fields with correct types", async () => {
    const h = await itemsHome(db as never);
    expect(h.as_of).toBeTruthy();
    // kpis
    expect(typeof h.kpis.total).toBe("number");
    expect(typeof h.kpis.in_stock).toBe("number");
    expect(typeof h.kpis.no_cost).toBe("number");
    expect(typeof h.kpis.no_brand).toBe("number");
    expect(typeof h.kpis.missing_data).toBe("number");
    expect(typeof h.kpis.no_upc).toBe("number");
    expect(typeof h.kpis.families).toBe("number");
    expect(h.kpis.in_stock).toBeGreaterThanOrEqual(0);
    expect(h.kpis.total).toBeGreaterThanOrEqual(h.kpis.in_stock);
    // by_brand
    expect(Array.isArray(h.by_brand)).toBe(true);
    expect(h.by_brand.length).toBeLessThanOrEqual(15);
    if (h.by_brand.length > 0) {
      expect(typeof h.by_brand[0]!.brand).toBe("string");
      expect(typeof h.by_brand[0]!.items).toBe("number");
      expect(typeof h.by_brand[0]!.in_stock).toBe("number");
    }
    // by_family
    expect(Array.isArray(h.by_family)).toBe(true);
    expect(h.by_family.length).toBeLessThanOrEqual(12);
    if (h.by_family.length > 0) {
      expect(typeof h.by_family[0]!.family).toBe("string");
      expect(typeof h.by_family[0]!.items).toBe("number");
    }
    // recent_items
    expect(Array.isArray(h.recent_items)).toBe(true);
    expect(h.recent_items.length).toBeLessThanOrEqual(20);
    if (h.recent_items.length > 0) {
      expect(typeof h.recent_items[0]!.id).toBe("string");
      expect(typeof h.recent_items[0]!.display_name).toBe("string");
      expect(typeof h.recent_items[0]!.created_at).toBe("string");
    }
  });

  it("no_cost + no_upc are non-negative and ≤ total", async () => {
    const h = await itemsHome(db as never);
    expect(h.kpis.no_cost).toBeGreaterThanOrEqual(0);
    expect(h.kpis.no_upc).toBeGreaterThanOrEqual(0);
    expect(h.kpis.no_cost).toBeLessThanOrEqual(h.kpis.total);
    expect(h.kpis.no_upc).toBeLessThanOrEqual(h.kpis.total);
  });
});
