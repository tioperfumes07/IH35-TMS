/**
 * Direct invoice (owner 2026-11-30 11:11 CT: "sales does not have to go through sales order, we can just invoice, it should have the
 * same effect on inventory"). Real Postgres, rolled back: stock out at the store, COGS at cost, A/R open for the total, revenue and
 * sales tax posted, books balanced, every subledger tie-out 0 — and the refusals (short stock, export outside a duty-free store,
 * an unapproved customer) roll the whole invoice back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createLink } from "./links.service.js";
import { loadSanctionsList, screenParty } from "./sanctions.service.js";
import { fixtureFetcher } from "./__fixtures__/ofac-fixture.js";
import { receivePurchase } from "../perfume/purchases.service.js";
import { postPendingStockMoves } from "./stock-move-poster.service.js";
import { createDirectInvoice } from "./direct-invoice.service.js";
import { allSubledgerTieOuts } from "./subledger-tieout.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("ScentsX direct invoice — no sales order on screen, same inventory effect (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;
  const u = TEST_OWNER_USER_ID;
  const TODAY = "2026-11-29";

  /* debit-positive net for an account number */
  const net = async (num: string) =>
    Number((await db.query<{ n: string }>(
      `SELECT COALESCE(SUM(CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE -p.amount_cents END), 0)::text n
         FROM accounting.journal_entry_postings p
         JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
         JOIN catalogs.accounts a ON a.id = p.account_id
        WHERE j.operating_company_id = $1::uuid AND a.account_number = $2`, [co, num])).rows[0]!.n);

  const tbSnapshot = async () => {
    const r = await db.query<{ dr: string; cr: string }>(
      `SELECT
         COALESCE(SUM(CASE WHEN p.debit_or_credit = 'debit' THEN p.amount_cents ELSE 0 END), 0)::text dr,
         COALESCE(SUM(CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE 0 END), 0)::text cr
       FROM accounting.journal_entry_postings p
       JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
       WHERE j.operating_company_id = $1::uuid`, [co]);
    return { dr: Number(r.rows[0]!.dr), cr: Number(r.rows[0]!.cr) };
  };

  const acct = async (num: string) =>
    (await db.query<{ id: string }>(
      `SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = $2 AND deactivated_at IS NULL`, [co, num])).rows[0]!.id;

  /* total qty of non-voided stock moves for an item at a location (negative = outflow) */
  const stockQty = async (itemId: string, locationCode: string) =>
    Number((await db.query<{ n: string }>(
      `SELECT COALESCE(SUM(qty), 0)::text n FROM perfume.stock_moves WHERE item_id = $1::uuid AND location_code = $2`, [itemId, locationCode])).rows[0]!.n);

  /* pending (not yet posted) move count for an item (stock-move-poster tags each JE line) */
  const pendingMoves = async (itemId: string) =>
    Number((await db.query<{ n: string }>(
      `SELECT count(*)::text n FROM perfume.stock_moves
        WHERE item_id = $1::uuid
          AND id::text NOT IN (
            SELECT p.source_transaction_id
            FROM accounting.journal_entry_postings p
            WHERE p.source_transaction_type = 'perfume_stock_move'
          )`, [itemId])).rows[0]!.n);

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    co = (await db.query<{ id: string }>(`SELECT id::text FROM org.companies WHERE code = 'SCENTSX'`)).rows[0]!.id;
    await db.query(`SELECT set_config('app.operating_company_id', $1, true)`, [co]);
    await db.query(
      `INSERT INTO lib.feature_flag_overrides (flag_key, operating_company_id, enabled, set_by_user_uuid)
       SELECT f.flag_key, $1::uuid, true, $2::uuid FROM lib.feature_flags f
        WHERE f.flag_key = ANY ($3::text[])
       ON CONFLICT (flag_key, operating_company_id) WHERE user_uuid IS NULL AND operating_company_id IS NOT NULL DO UPDATE SET enabled = true`,
      [co, u, [
        "GL_POSTING_ENABLED", "BILL_GL_POSTING_ENABLED", "BILL_PAYMENT_GL_POSTING_ENABLED",
        "INVOICE_AR_GL_POSTING_ENABLED", "CUSTOMER_PAYMENT_GL_POSTING_ENABLED",
        "SCENTSX_STOCK_MOVE_GL_POSTING_ENABLED",
      ]]);
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("invoices 2 bottles straight from the store: stock 5 → 3, COGS $144 at cost, A/R open for the total, books tie", async () => {
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own, state, tax_jurisdiction, sales_tax_rate_pct)
                    VALUES ('DI-STORE', 'DI Store', 974, true, 'store', true, 'TX', 'Laredo, TX (test)', 8.25) ON CONFLICT (code) DO UPDATE SET active = true`);
    const itemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key)
       VALUES ('DI-EDP', 'DI Brand', 'DI EDP', 'DI EDP 100ml', 'di-edp-direct', 'di-edp-direct') RETURNING id::text`)).rows[0]!.id;
    const pVendor = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('DI Supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    const mVendor = (await db.query<{ id: string }>(
      `INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'DI Supplier', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "vendor", pVendor, mVendor);
    await loadSanctionsList(db, u, fixtureFetcher);
    await screenParty(db, u, { kind: "vendor", id: mVendor });
    const po = (await db.query<{ id: string }>(`INSERT INTO perfume.purchase_orders (vendor_id, location_code, terms) VALUES ($1::uuid, 'DI-STORE', 'Net 30') RETURNING id::text`, [pVendor])).rows[0]!;
    await db.query(`INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents) VALUES ($1::uuid, 1, $2::uuid, 'DI EDP 100ml', 5, 7200)`, [po.id, itemId]);
    await receivePurchase(db as never, u, po.id, {});
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    expect(await stockQty(itemId, "DI-STORE")).toBe(5);

    // A registered wholesale customer (approved), no resale certificate on file → Texas tax at the store's 8.25 %.
    const cust = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, role, status, source, approved_at, created_by) VALUES ('DI Buyer LLC', 'customer', 'active', 'test', now(), $1::uuid) RETURNING id::text`, [u])).rows[0]!.id;

    const before = { ar: await net("1100"), rev: await net("4000"), tax: await net("2100"), cogs: await net("5000"), inv: await net("1200") };
    const r = await createDirectInvoice(db as never, u, { contact_company_id: cust, location_code: "DI-STORE", channel: "wholesale",
      lines: [{ item_id: itemId, qty: 2, unit_price_cents: 15000 }], memo: "Phone order" });
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    // ECONOMIC: 2 × $150.00 = $300.00 + 8.25 % ($24.75) = $324.75
    expect(r).toMatchObject({ total_cents: 32475, tax_cents: 2475 });
    // MECHANICAL: the stock left the store — the same shipment engine as an order (5 → 3)
    expect(await stockQty(itemId, "DI-STORE")).toBe(3);
    // FINANCIAL: A/R +324.75 open, wholesale revenue 4000 −300.00, sales tax 2100 −24.75, COGS +144.00, inventory −144.00
    expect(await net("1100") - before.ar).toBe(32475);
    expect(await net("4000") - before.rev).toBe(-30000);
    expect(await net("2100") - before.tax).toBe(-2475);
    expect(await net("5000") - before.cogs).toBe(14400);
    expect(await net("1200") - before.inv).toBe(-14400);
    // The invoice is posted and OPEN (no payment) and links to its sales record.
    const inv = (await db.query<{ status: string; due: string | null }>(`SELECT status, due_date::text AS due FROM accounting.invoices WHERE id = $1::uuid`, [r.invoice_id])).rows[0]!;
    expect(inv.status).toBe("sent");
    expect((await db.query(`SELECT 1 FROM scentsx.document_links WHERE invoice_id = $1::uuid AND sales_order_id = $2::uuid`, [r.invoice_id, r.order_id])).rowCount).toBe(1);
    const tb = await tbSnapshot();
    expect(tb.dr).toBe(tb.cr);
    const tie = await allSubledgerTieOuts(db as never);
    for (const x of tie.rows) expect({ key: x.key, diff: x.difference_cents }).toEqual({ key: x.key, diff: 0 });

    // REFUSALS roll the whole invoice back — nothing half-made.
    const invoicesBefore = Number((await db.query<{ n: string }>(`SELECT count(*)::text n FROM accounting.invoices WHERE operating_company_id = $1::uuid`, [co])).rows[0]!.n);
    for (const [bad, why] of [
      [{ contact_company_id: cust, location_code: "DI-STORE", channel: "wholesale" as const, lines: [{ item_id: itemId, qty: 99, unit_price_cents: 15000 }] }, /./],
      [{ contact_company_id: cust, location_code: "DI-STORE", channel: "wholesale" as const, for_export: true, lines: [{ item_id: itemId, qty: 1, unit_price_cents: 15000 }] }, /duty-free/],
    ] as const) {
      await db.query("SAVEPOINT di");
      await expect(createDirectInvoice(db as never, u, bad as never)).rejects.toThrow(why);
      await db.query("ROLLBACK TO SAVEPOINT di");
    }
    const lead = (await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source) VALUES ('DI Not Approved Lead', 'test') RETURNING id::text`)).rows[0]!.id;
    await db.query("SAVEPOINT di");
    await expect(createDirectInvoice(db as never, u, { contact_company_id: lead, location_code: "DI-STORE", channel: "wholesale", lines: [{ item_id: itemId, qty: 1, unit_price_cents: 15000 }] })).rejects.toThrow();
    await db.query("ROLLBACK TO SAVEPOINT di");
    expect(Number((await db.query<{ n: string }>(`SELECT count(*)::text n FROM accounting.invoices WHERE operating_company_id = $1::uuid`, [co])).rows[0]!.n)).toBe(invoicesBefore);
    expect(await stockQty(itemId, "DI-STORE")).toBe(3);
  });
});
