/**
 * SCENTSX B3c — a shipped sales order is invoiced in ScentsX's books, each shipped unit exactly once. Real Postgres, rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createLink, ScentsxLinkInvalid } from "./links.service.js";
import { billableLines, invoiceSalesOrder } from "./sales-invoice.service.js";
import { addExportProof, loadSanctionsList, screenParty } from "./sanctions.service.js";
import { fixtureFetcher } from "./__fixtures__/ofac-fixture.js";

describe("ScentsX sales-order invoicing (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    // A sale is sourced from a store (owner 17:14 — the rate is per location): a Texas test site at Laredo's combined 8.25 %.
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own, state, tax_jurisdiction, sales_tax_rate_pct) VALUES ('TX-TEST', 'TX test store', 979, true, 'store', true, 'TX', 'Laredo, TX (test)', 8.25) ON CONFLICT (code) DO UPDATE SET state = 'TX', sales_tax_rate_pct = 8.25`);
  });
  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("bills shipped units only, once each, on ScentsX's wholesale revenue account", async () => {
    const co = await db.query<{ id: string }>(`INSERT INTO perfume.contact_companies (name, source, state, country) VALUES ('Invoice test buyer', 'test', 'OK', 'US') RETURNING id::text`);
    const so = await db.query<{ id: string }>(
      `INSERT INTO perfume.sales_orders (company_id, customer_name, location_code) VALUES ($1::uuid, 'Invoice test buyer', 'TX-TEST') RETURNING id::text`, [co.rows[0]!.id]
    );
    // The item carries its trade data (migration 202617060100): an export invoice line names HS code + origin; a domestic one does not.
    const item = await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, display_name, identity_key, loose_key, hs_code, origin_country) VALUES ('ZZI', 'Test EDP', 'Test EDP 100ml', 'zzi-test-edp', 'zzi-test-edp', '330300', 'FR') RETURNING id::text`);
    await db.query(
      `INSERT INTO perfume.sales_order_lines (order_id, line_no, item_id, description, qty, qty_shipped, unit_price_cents) VALUES ($1::uuid, 1, $2::uuid, 'Test EDP 100ml', 10, 4, 2500)`,
      [so.rows[0]!.id, item.rows[0]!.id]
    );
    await db.query("SAVEPOINT nolink");
    await expect(invoiceSalesOrder(db, TEST_OWNER_USER_ID, so.rows[0]!.id)).rejects.toBeInstanceOf(ScentsxLinkInvalid);
    await db.query("ROLLBACK TO SAVEPOINT nolink");

    const cust = await db.query<{ id: string }>(
      `INSERT INTO mdata.customers (customer_name, operating_company_id, is_sample_data) VALUES ('Invoice test buyer', scentsx.company_id(), true) RETURNING id::text`
    );
    await createLink(db, TEST_OWNER_USER_ID, "customer", co.rows[0]!.id, cust.rows[0]!.id);

    // OFAC: an unscreened customer cannot be invoiced; once screened clear, it can.
    await loadSanctionsList(db, TEST_OWNER_USER_ID, fixtureFetcher);
    await db.query("SAVEPOINT unscreened");
    await expect(invoiceSalesOrder(db, TEST_OWNER_USER_ID, so.rows[0]!.id)).rejects.toThrow(/not been screened/);
    await db.query("ROLLBACK TO SAVEPOINT unscreened");
    expect((await screenParty(db, TEST_OWNER_USER_ID, { kind: "customer", id: cust.rows[0]!.id })).result).toBe("clear");

    const first = await invoiceSalesOrder(db, TEST_OWNER_USER_ID, so.rows[0]!.id);
    expect(first).toMatchObject({ lines: 1, units: 4 });
    const inv = await db.query<{ co: string; status: string; total_cents: string; acct: string; qty: string }>(
      `SELECT c.code AS co, i.status, i.total_cents::text, a.account_number AS acct, il.quantity::text AS qty
         FROM accounting.invoices i JOIN org.companies c ON c.id = i.operating_company_id
         JOIN accounting.invoice_lines il ON il.invoice_id = i.id JOIN catalogs.accounts a ON a.id = il.account_id
        WHERE i.id = $1::uuid`, [first.invoice_id]
    );
    expect(inv.rows[0]).toMatchObject({ co: "SCENTSX", status: "draft", total_cents: "10000", acct: "4000" });
    expect(Number(inv.rows[0]!.qty)).toBe(4);

    await db.query("SAVEPOINT nothing");
    await expect(invoiceSalesOrder(db, TEST_OWNER_USER_ID, so.rows[0]!.id)).rejects.toThrow(/left to invoice/);
    await db.query("ROLLBACK TO SAVEPOINT nothing");

    await db.query(`UPDATE perfume.sales_order_lines SET qty_shipped = 10 WHERE order_id = $1::uuid`, [so.rows[0]!.id]);
    expect((await billableLines(db, so.rows[0]!.id))[0]).toMatchObject({ shipped: 10, billed: 4, to_bill: 6 });
    // Export is refused without proof the goods left the US; with a pedimento on file it bills on 4020.
    await db.query("SAVEPOINT noproof");
    await expect(invoiceSalesOrder(db, TEST_OWNER_USER_ID, so.rows[0]!.id, "export")).rejects.toThrow(/no export proof/);
    await db.query("ROLLBACK TO SAVEPOINT noproof");
    const f = await db.query<{ id: string }>(
      `INSERT INTO docs.files (operating_company_id, original_filename, mime_type, size_bytes, r2_key, uploader_user_id)
       VALUES (scentsx.company_id(), 'pedimento-test.pdf', 'application/pdf', 1, 'test/pedimento-invoice-test.pdf', $1::uuid) RETURNING id::text`, [TEST_OWNER_USER_ID]
    );
    await addExportProof(db, TEST_OWNER_USER_ID, { sales_order_id: so.rows[0]!.id, proof_kind: "foreign_import_papers", document_number: "26 24 3999 6001234", file_id: f.rows[0]!.id });
    const second = await invoiceSalesOrder(db, TEST_OWNER_USER_ID, so.rows[0]!.id, "export");
    expect(second).toMatchObject({ units: 6 });
    const acct2 = await db.query<{ acct: string }>(
      `SELECT a.account_number AS acct FROM accounting.invoice_lines il JOIN catalogs.accounts a ON a.id = il.account_id WHERE il.invoice_id = $1::uuid`, [second.invoice_id]
    );
    expect(acct2.rows[0]!.acct).toBe("4020");
    const desc = async (invoiceId: string) => (await db.query<{ d: string }>(`SELECT description AS d FROM accounting.invoice_lines WHERE invoice_id = $1::uuid`, [invoiceId])).rows[0]!.d;
    expect(await desc(second.invoice_id)).toContain("HS 330300 · Origin FR");
    expect(await desc(first.invoice_id)).not.toContain("HS ");
  });
});
