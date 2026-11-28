/**
 * L.43.1 CC1 — guard: sales history reports correctness.
 *
 * Fixtures: 3 purchase history rows — 2 customers (Company A, Company B), 2 currencies (USD, MXN).
 * Asserts:
 *   • by-month: USD totals exact, MXN totals exact, USD never includes MXN rows.
 *   • by-year: USD totals exact, MXN totals exact.
 *   • companyPurchaseHistory: returns only the requested company's rows.
 *   • grand_totals.total == sum of all rows.total (USD never added to MXN).
 * Real Postgres, rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { salesByCustomerByMonth, salesByCustomerByYear, companyPurchaseHistory } from "../perfume/customer-ranking.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("sales-history-reports (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let coA: string;
  let coB: string;
  const THIS_YEAR = new Date().getFullYear();
  const MONTH_A1 = `${THIS_YEAR}-01-01`;
  const MONTH_A2 = `${THIS_YEAR}-02-01`;
  const YEAR_MXN = `${THIS_YEAR}-01-01`;

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");

    // Two contact companies
    coA = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ('History Co A', 'test', 'customer') RETURNING id::text`)).rows[0]!.id;
    coB = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, role) VALUES ('History Co B', 'test', 'customer') RETURNING id::text`)).rows[0]!.id;

    // 3 purchase history rows:
    //   Row 1: Company A, USD, Jan THIS_YEAR, $200.00 (20000 cents)
    //   Row 2: Company A, USD, Feb THIS_YEAR, $300.00 (30000 cents)
    //   Row 3: Company B, MXN, Jan THIS_YEAR, 5000 MXN (500000 cents)
    await db.query(
      `INSERT INTO perfume.customer_purchase_history (source, customer_no, customer_name, company_id, period_kind, period_start, invoices, amount_cents, currency)
       VALUES
         ('usa_store', 'HA-001', 'History Co A', $1::uuid, 'month', $2::date, 2, 20000, 'USD'),
         ('usa_store', 'HA-001', 'History Co A', $1::uuid, 'month', $3::date, 3, 30000, 'USD'),
         ('mexico_file', 'HB-001', 'History Co B', $4::uuid, 'year', $5::date, 10, 500000, 'MXN')`,
      [coA, MONTH_A1, MONTH_A2, coB, YEAR_MXN]);
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("salesByCustomerByMonth USD — 2 rows, totals exact, MXN not included", async () => {
    const r = await salesByCustomerByMonth(db as unknown as pg.PoolClient, { year: THIS_YEAR, currency: "USD" });
    expect(r.currency).toBe("USD");
    expect(r.year).toBe(THIS_YEAR);
    // Company A: $200 Jan + $300 Feb = $500 total
    const coARow = r.rows.find((x) => x.company_id === coA);
    expect(coARow).toBeTruthy();
    expect(coARow!.total).toBe(50000); // 50000 cents = $500
    const janKey = `${THIS_YEAR}-01`;
    const febKey = `${THIS_YEAR}-02`;
    expect(coARow!.amounts[janKey]).toBe(20000);
    expect(coARow!.amounts[febKey]).toBe(30000);
    // MXN row must NOT appear
    const coBRow = r.rows.find((x) => x.company_id === coB);
    expect(coBRow).toBeUndefined();
    // Grand total = 50000
    expect(r.grand_totals.total).toBe(50000);
  });

  it("salesByCustomerByMonth MXN — 1 row (mexico_file/year), not in month pivot", async () => {
    // The mexico_file row has period_kind='year', so period_kind filter 'month' should exclude it
    const r = await salesByCustomerByMonth(db as unknown as pg.PoolClient, { year: THIS_YEAR, currency: "MXN" });
    expect(r.currency).toBe("MXN");
    // Company B's row is period_kind='year', not 'month' — should return 0 rows
    expect(r.rows).toHaveLength(0);
    expect(r.grand_totals.total).toBe(0);
  });

  it("salesByCustomerByYear USD — 2 USD rows summed, MXN not included", async () => {
    const r = await salesByCustomerByYear(db as unknown as pg.PoolClient, { currency: "USD" });
    expect(r.currency).toBe("USD");
    const coARow = r.rows.find((x) => x.company_id === coA);
    expect(coARow).toBeTruthy();
    expect(coARow!.total).toBe(50000);
    const coBRow = r.rows.find((x) => x.company_id === coB);
    expect(coBRow).toBeUndefined();
    expect(r.grand_totals.total).toBe(50000);
  });

  it("salesByCustomerByYear MXN — 1 MXN row, USD not included", async () => {
    const r = await salesByCustomerByYear(db as unknown as pg.PoolClient, { currency: "MXN" });
    expect(r.currency).toBe("MXN");
    const coBRow = r.rows.find((x) => x.company_id === coB);
    expect(coBRow).toBeTruthy();
    expect(coBRow!.total).toBe(500000);
    const coARow = r.rows.find((x) => x.company_id === coA);
    expect(coARow).toBeUndefined();
    expect(r.grand_totals.total).toBe(500000);
  });

  it("companyPurchaseHistory — returns only that company's rows", async () => {
    const rowsA = await companyPurchaseHistory(db as unknown as pg.PoolClient, coA);
    expect(rowsA).toHaveLength(2);
    for (const r of rowsA) expect(r.currency).toBe("USD");

    const rowsB = await companyPurchaseHistory(db as unknown as pg.PoolClient, coB);
    expect(rowsB).toHaveLength(1);
    expect(rowsB[0]!.currency).toBe("MXN");
    expect(rowsB[0]!.amount_cents).toBe(500000);
  });

  it("USD grand total never equals sum of MXN+USD (currencies are always separate)", async () => {
    const usd = await salesByCustomerByYear(db as unknown as pg.PoolClient, { currency: "USD" });
    const mxn = await salesByCustomerByYear(db as unknown as pg.PoolClient, { currency: "MXN" });
    // If the queries mixed currencies, usd.grand_totals.total would be 50000+500000 = 550000; it must be 50000.
    expect(usd.grand_totals.total).toBe(50000);
    expect(mxn.grand_totals.total).toBe(500000);
    expect(usd.grand_totals.total).not.toBe(usd.grand_totals.total + mxn.grand_totals.total);
  });
});
