/**
 * L.46.1 CC1 — "on the books" auto-link guard.
 *
 * ASSERTS (real Postgres, rolled back):
 *   CUSTOMER:
 *   • Approved company → createQuote → scentsx.customer_links row created.
 *   • Lead (approved_at NULL) → createQuote → no link created (ScentsxLeadRefused swallowed).
 *   • Second quote for same approved company → still exactly one link (idempotent).
 *   VENDOR:
 *   • Approved vendor (company_id set + company approved) → createPurchaseOrder → scentsx.vendor_links row created.
 *   • Vendor with no company_id → createPurchaseOrder → no link created (skipped, no crash).
 *   • Second PO for same vendor → still exactly one link (idempotent).
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createQuote } from "../perfume/quotes.service.js";
import { createPurchaseOrder } from "../perfume/purchases.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("on-the-books auto-link (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;
  const u = TEST_OWNER_USER_ID;

  const customerLinks = async (companyId: string) =>
    (await db.query<{ n: string }>(
      `SELECT count(*)::text n FROM scentsx.customer_links WHERE contact_company_id = $1::uuid AND voided_at IS NULL`, [companyId])).rows[0]!.n;

  const vendorLinks = async (vendorId: string) =>
    (await db.query<{ n: string }>(
      `SELECT count(*)::text n FROM scentsx.vendor_links WHERE perfume_vendor_id = $1::uuid AND voided_at IS NULL`, [vendorId])).rows[0]!.n;

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    co = (await db.query<{ id: string }>(`SELECT id::text FROM org.companies WHERE code = 'SCENTSX'`)).rows[0]!.id;
    await db.query(`SELECT set_config('app.operating_company_id', $1, true)`, [co]);
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  /* ---- CUSTOMER -------------------------------------------------- */
  it("approved company → first quote → customer link created", async () => {
    const cc = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, approved_at, archived_at) VALUES ('OTB-Test-Approved', 'test', now(), null) RETURNING id::text`)).rows[0]!.id;
    expect(await customerLinks(cc)).toBe("0");
    await createQuote(db as unknown as pg.PoolClient, u, { company_id: cc, currency: "USD" });
    expect(await customerLinks(cc)).toBe("1");
  });

  // Owner 2026-11-28 17:49 CT ("once a company … is assigned it should not appear in the leads section anymore … guaranteed",
  // migration 202617370100): a quote approves the lead in the same transaction, so the first quote also puts it on the books.
  it("lead (approved_at NULL) → first quote → approved as customer AND on the ScentsX books", async () => {
    const cc = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, approved_at, archived_at) VALUES ('OTB-Test-Lead', 'test', null, null) RETURNING id::text`)).rows[0]!.id;
    await createQuote(db as unknown as pg.PoolClient, u, { company_id: cc, currency: "USD" });
    expect((await db.query(`SELECT approved_at IS NOT NULL a FROM perfume.contact_companies WHERE id = $1::uuid`, [cc])).rows[0].a).toBe(true);
    expect(await customerLinks(cc)).toBe("1");
  });

  it("second quote for same approved company → still one link", async () => {
    const cc = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, approved_at, archived_at) VALUES ('OTB-Test-Idempotent', 'test', now(), null) RETURNING id::text`)).rows[0]!.id;
    await createQuote(db as unknown as pg.PoolClient, u, { company_id: cc, currency: "USD" });
    await createQuote(db as unknown as pg.PoolClient, u, { company_id: cc, currency: "USD" });
    expect(await customerLinks(cc)).toBe("1");
  });

  /* ---- VENDOR ---------------------------------------------------- */
  it("approved vendor (with company_id) → first PO → vendor link created", async () => {
    const cc = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, approved_at, archived_at) VALUES ('OTB-Vendor-Approved-Co', 'test', now(), null) RETURNING id::text`)).rows[0]!.id;
    const v = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind, company_id) VALUES ('OTB-Vendor-Approved', 'buy', $1::uuid) RETURNING id::text`, [cc])).rows[0]!.id;
    expect(await vendorLinks(v)).toBe("0");
    await createPurchaseOrder(db as unknown as pg.PoolClient, u, { vendor_id: v, currency: "USD" }, null);
    expect(await vendorLinks(v)).toBe("1");
  });

  it("vendor with no company_id → PO → no link created (skipped cleanly)", async () => {
    const v = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind) VALUES ('OTB-Vendor-NoCo', 'buy') RETURNING id::text`)).rows[0]!.id;
    await createPurchaseOrder(db as unknown as pg.PoolClient, u, { vendor_id: v, currency: "USD" }, null);
    expect(await vendorLinks(v)).toBe("0");
  });

  it("second PO for same approved vendor → still one link", async () => {
    const cc = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source, approved_at, archived_at) VALUES ('OTB-Vendor-Idem-Co', 'test', now(), null) RETURNING id::text`)).rows[0]!.id;
    const v = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind, company_id) VALUES ('OTB-Vendor-Idem', 'buy', $1::uuid) RETURNING id::text`, [cc])).rows[0]!.id;
    await createPurchaseOrder(db as unknown as pg.PoolClient, u, { vendor_id: v, currency: "USD" }, null);
    await createPurchaseOrder(db as unknown as pg.PoolClient, u, { vendor_id: v, currency: "USD" }, null);
    expect(await vendorLinks(v)).toBe("1");
  });
});
