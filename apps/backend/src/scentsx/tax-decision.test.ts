/**
 * Owner 2026-11-29 14:59 + 17:14 CT — sales tax per STORE, automatic per customer. Every rule of taxDecision on real Postgres, rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { taxDecision, ScentsxTaxRefused } from "./sales-tax.service.js";
import { updateSite } from "../perfume/inventory.service.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/db-fixture.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("ScentsX sales tax per store (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own, state, tax_jurisdiction, sales_tax_rate_pct) VALUES
      ('TD-LRD', 'TD Laredo', 981, true, 'store', true, 'TX', 'Laredo, TX', 8.25),
      ('TD-CA', 'TD Calexico', 982, true, 'store', true, 'CA', 'Calexico, CA', 7.75),
      ('TD-NORATE', 'TD No rate', 983, true, 'store', true, NULL, NULL, NULL)`);
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own) VALUES ('TD-DF', 'TD Duty free', 984, true, 'border_duty_free', true)`);
  });
  afterAll(async () => { await db.query("ROLLBACK"); await db.end(); });

  const company = async (state: string | null, country: string | null, customerType: string | null = null) =>
    (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source, state, country, customer_type) VALUES ($1, 'test', $2, $3, $4) RETURNING id::text`,
      [`Tax decision ${state ?? "-"} ${country ?? "-"} ${Math.random()}`, state, country, customerType])).rows[0]!.id;

  it("the store's rate; duty-free store / export / out of country / other state / duty-free customer → none; no rate → refused", async () => {
    // walk-in at Laredo: Laredo's 8.25 %; at Calexico: Calexico's 7.75 % — never one constant
    expect(await taxDecision(db as never, null, { exportProof: false, locationCode: "TD-LRD" })).toMatchObject({ taxable: true, rate_bps: 825 });
    expect(await taxDecision(db as never, null, { exportProof: false, locationCode: "TD-CA" })).toMatchObject({ taxable: true, rate_bps: 775 });
    // duty-free store (owner 18:10 CT): the sale must name export / stays in the USA; for export → none
    await expect(taxDecision(db as never, null, { exportProof: false, locationCode: "TD-DF" })).rejects.toThrow(/For export or Stays in the USA/);
    expect(await taxDecision(db as never, null, { exportProof: false, locationCode: "TD-DF", forExport: true })).toMatchObject({ taxable: false, rate_bps: 0 });
    // a regular store cannot sell "for export" at the counter
    await expect(taxDecision(db as never, null, { exportProof: false, locationCode: "TD-LRD", forExport: true })).rejects.toThrow(/not a duty-free store/);
    // export proof
    expect((await taxDecision(db as never, await company("TX", "US"), { exportProof: true, locationCode: "TD-LRD" })).taxable).toBe(false);
    // out of country / out of state (relative to the STORE's state) / duty-free customer type
    expect((await taxDecision(db as never, await company("Nuevo León", "MX"), { exportProof: false, locationCode: "TD-LRD" })).reason).toMatch(/out of the country/);
    expect((await taxDecision(db as never, await company("Oklahoma", "USA"), { exportProof: false, locationCode: "TD-LRD" })).reason).toMatch(/out of state \(OK/);
    expect((await taxDecision(db as never, await company("CA", "US"), { exportProof: false, locationCode: "TD-CA" })).taxable).toBe(true);
    expect((await taxDecision(db as never, await company("TX", "US", "Border duty free"), { exportProof: false, locationCode: "TD-LRD" })).reason).toMatch(/Duty-free customer/);
    // a Texas customer at Laredo, by full state name
    expect(await taxDecision(db as never, await company("Texas", "United States"), { exportProof: false, locationCode: "TD-LRD" })).toMatchObject({ taxable: true, rate_bps: 825 });
    // a store without its rate: a taxed sale is refused, with where to set it
    await expect(taxDecision(db as never, null, { exportProof: false, locationCode: "TD-NORATE" })).rejects.toThrow(ScentsxTaxRefused);
    await expect(taxDecision(db as never, null, { exportProof: false, locationCode: "TD-NORATE" })).rejects.toThrow(/Inventory › Sites/);
  });

  it("Inventory › Sites: a rate needs state + source + date; then the store charges it (7.375 % keeps its 4 decimals)", async () => {
    await expect(updateSite(db as never, TEST_OWNER_USER_ID, "TD-NORATE", { sales_tax_rate_pct: 7.375 })).rejects.toThrow(/state, the source/);
    await updateSite(db as never, TEST_OWNER_USER_ID, "TD-NORATE", { state: "CA", tax_jurisdiction: "Test, CA", sales_tax_rate_pct: 7.375,
      tax_rate_source: "CDTFA rate lookup (test)", tax_rate_verified_on: "2026-11-29" });
    const d = await taxDecision(db as never, null, { exportProof: false, locationCode: "TD-NORATE" });
    expect(d).toMatchObject({ taxable: true, rate_bps: 737.5 });
    expect(d.reason).toContain("7.375%");
    // a duty-free store keeps its rate: for export → none, stays in the USA → its rate
    await updateSite(db as never, TEST_OWNER_USER_ID, "TD-NORATE", { kind: "border_duty_free" });
    expect(await taxDecision(db as never, null, { exportProof: false, locationCode: "TD-NORATE", forExport: true })).toMatchObject({ taxable: false, rate_bps: 0 });
    expect(await taxDecision(db as never, null, { exportProof: false, locationCode: "TD-NORATE", forExport: false })).toMatchObject({ taxable: true, rate_bps: 737.5 });
  });
});
