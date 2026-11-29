/**
 * Owner 2026-11-29 14:59 CT — automatic sales tax per customer. Every branch of taxDecision on real Postgres, rolled back:
 * export proof · out of country · out of state · Texas · no address (store sale) → only the last two are taxed.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { taxDecision } from "./sales-tax.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("ScentsX automatic sales tax decision (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db.query("ROLLBACK"); await db.end(); });

  const company = async (state: string | null, country: string | null) =>
    (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source, state, country) VALUES ($1, 'test', $2, $3) RETURNING id::text`,
      [`Tax decision ${state ?? "-"} ${country ?? "-"} ${Math.random()}`, state, country])).rows[0]!.id;

  it("taxes Texas and unknown-address buyers; exempts export, out of country and out of state", async () => {
    expect((await taxDecision(db as never, await company("TX", "US"), { exportProof: true })).taxable).toBe(false);
    expect((await taxDecision(db as never, await company(null, "Mexico"), { exportProof: false }))).toMatchObject({ taxable: false });
    expect((await taxDecision(db as never, await company("Nuevo León", "MX"), { exportProof: false })).reason).toMatch(/out of the country/);
    expect((await taxDecision(db as never, await company("OK", "USA"), { exportProof: false })).reason).toMatch(/out of state/);
    expect((await taxDecision(db as never, await company("Texas", "United States"), { exportProof: false })).taxable).toBe(true);
    expect((await taxDecision(db as never, await company(null, null), { exportProof: false })).taxable).toBe(true);
    expect((await taxDecision(db as never, null, { exportProof: false })).taxable).toBe(true);
  });
});
