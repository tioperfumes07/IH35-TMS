/**
 * L.60.5 — "Add Texas sales tax" proof test.
 *
 * A ScentsX invoice for $75.00 (no resale cert) → addTexasSalesTax → tax line 619 ¢ (8.25% of 7500,
 * Math.round(618.75) = 619). Invoice posted → 2100 (sales_tax_payable) credited 619.
 * Refused if customer has a resale cert.
 * Real Postgres, rolled back — no GL state left behind.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createExpandedInvoice } from "../accounting/invoices.service.js";
import { createInvoiceLineInClientTx } from "../accounting/invoice-line-create.js";
import { postInvoiceGlIfEnabled } from "../accounting/invoice-gl.service.js";
import { addTexasSalesTax, ScentsxTaxRefused, TX_RATE_BPS } from "./sales-tax.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("ScentsX invoice-tax: add Texas sales tax (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;

  const acct = async (num: string) =>
    (await db.query<{ id: string }>(`SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = $2 AND deactivated_at IS NULL LIMIT 1`, [co, num])).rows[0]!.id;

  const taxBalance = async () => {
    const id = await acct("2100");
    return Number((await db.query<{ b: string }>(
      `SELECT coalesce(sum(CASE WHEN p.debit_or_credit = 'credit' THEN p.amount_cents ELSE -p.amount_cents END), 0)::text AS b
         FROM accounting.journal_entry_postings p JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
        WHERE j.operating_company_id = $1::uuid AND p.account_id = $2::uuid AND j.voided_at IS NULL`, [co, id])).rows[0]!.b);
  };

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
       SELECT f.flag_key, $1::uuid, true, $2::uuid FROM lib.feature_flags f WHERE f.flag_key = ANY ($3::text[])
       ON CONFLICT (flag_key, operating_company_id) WHERE user_uuid IS NULL AND operating_company_id IS NOT NULL DO UPDATE SET enabled = true`,
      [co, TEST_OWNER_USER_ID, ["GL_POSTING_ENABLED", "INVOICE_AR_GL_POSTING_ENABLED"]]
    );
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("8.25% of $75.00 = 619 ¢ tax line; posts to 2100; refused with resale cert", async () => {
    const u = TEST_OWNER_USER_ID;
    const day = (await db.query<{ d: string }>(`SELECT (now() AT TIME ZONE 'America/Chicago')::date::text AS d`)).rows[0]!.d;

    // Math check: TX_RATE_BPS / 10000 = 0.0825; 7500 * 825 / 10000 = 618.75 → round = 619
    expect(Math.round(7500 * TX_RATE_BPS / 10000)).toBe(619);

    const cust = (await db.query<{ id: string }>(
      `INSERT INTO mdata.customers (customer_name, operating_company_id, is_sample_data) VALUES ('Tax proof buyer', $1::uuid, false) RETURNING id::text`, [co])).rows[0]!.id;

    const inv = await createExpandedInvoice(db as never, {
      operatingCompanyId: co, userId: u, invoiceType: "manual",
      customerId: cust, billToEntityType: "customer", billToEntityId: cust,
    });

    // $75.00 revenue line on 4000
    await createInvoiceLineInClientTx(db, {
      operatingCompanyId: co, invoiceId: inv.id, line_type: "other",
      description: "EDP 100ml", quantity: 1, unit_amount_cents: 7500, account_id: await acct("4000"),
    }, u);

    // addTexasSalesTax → 619 ¢ tax line
    const result = await addTexasSalesTax(db, u, inv.id, { rate_bps: 825, jurisdiction: "Laredo, TX (test)" });
    expect(result.tax_cents).toBe(619);
    expect(result.rate).toBe("8.25%");
    expect(result.subtotal_cents).toBe(7500);

    // invoice header tax_cents updated
    const hdr = (await db.query<{ tax_cents: string; total_cents: string }>(
      `SELECT tax_cents::text, total_cents::text FROM accounting.invoices WHERE id = $1::uuid`, [inv.id])).rows[0]!;
    expect(Number(hdr.tax_cents)).toBe(619);
    expect(Number(hdr.total_cents)).toBe(8119); // 7500 + 619

    // second call refused (already has tax line)
    await expect(addTexasSalesTax(db, u, inv.id)).rejects.toBeInstanceOf(ScentsxTaxRefused);

    // post → 2100 credited 619
    const beforeBalance = await taxBalance();
    await db.query(`UPDATE accounting.invoices SET status = 'sent', sent_at = now(), issue_date = $2::date WHERE id = $1::uuid`, [inv.id, day]);
    expect(await postInvoiceGlIfEnabled(db, co, inv.id, { userId: u })).toMatchObject({ posted: true });
    expect(await taxBalance() - beforeBalance).toBe(619);
    // already posted → adding tax again is refused (the poster would not re-post; books and sub-ledger would split)
    await expect(addTexasSalesTax(db, u, inv.id)).rejects.toBeInstanceOf(ScentsxTaxRefused);

    // resale cert → refused — contact_company_id FKs to perfume.contact_companies
    const certCo = (await db.query<{ id: string }>(
      `INSERT INTO perfume.contact_companies (name, source) VALUES ('Resale buyer LLC', 'manual') RETURNING id::text`)).rows[0]!.id;
    const certCust = (await db.query<{ id: string }>(
      `INSERT INTO mdata.customers (customer_name, operating_company_id, is_sample_data) VALUES ('Resale buyer', $1::uuid, false) RETURNING id::text`, [co])).rows[0]!.id;
    await db.query(
      `INSERT INTO scentsx.customer_links (operating_company_id, contact_company_id, customer_id, created_by) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid)`,
      [co, certCo, certCust, u]
    );
    // insert a docs.files row (required by resale_certificates FK) then the cert itself
    const fileId = (await db.query<{ id: string }>(
      `INSERT INTO docs.files (operating_company_id, original_filename, mime_type, size_bytes, r2_key, uploader_user_id) VALUES ($1::uuid, 'cert.pdf', 'application/pdf', 1024, 'test/cert', $2::uuid) RETURNING id::text`,
      [co, u])).rows[0]!.id;
    await db.query(
      `INSERT INTO scentsx.resale_certificates (operating_company_id, contact_company_id, customer_id, form_code, signed_on, file_id, created_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, '01-339', $4::date, $5::uuid, $6::uuid)`,
      [co, certCo, certCust, day, fileId, u]
    );
    const invCert = await createExpandedInvoice(db as never, {
      operatingCompanyId: co, userId: u, invoiceType: "manual",
      customerId: certCust, billToEntityType: "customer", billToEntityId: certCust,
    });
    await createInvoiceLineInClientTx(db, {
      operatingCompanyId: co, invoiceId: invCert.id, line_type: "other",
      description: "EDP 100ml", quantity: 1, unit_amount_cents: 7500, account_id: await acct("4000"),
    }, u);
    await expect(addTexasSalesTax(db, u, invCert.id, { rate_bps: 825, jurisdiction: "Laredo, TX (test)" })).rejects.toBeInstanceOf(ScentsxTaxRefused);
  });
});
