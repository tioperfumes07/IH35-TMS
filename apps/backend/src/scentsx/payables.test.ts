/**
 * SCENTSX payables (read only): A/P aging by vendor and the vendor account tie to the books' own A/P aging reconstruction
 * (accounting/ap-aging.service.ts AP_AGING_OPEN_BILLS_SQL) to the cent — through a real bill (createBillInClientTx) and a real
 * partial payment (payBillInClientTx). Real Postgres, rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createBillInClientTx, payBillInClientTx } from "../accounting/bills.service.js";
import { AP_AGING_OPEN_BILLS_SQL } from "../accounting/ap-aging.service.js";
import { postSourceTransactionInClientTx } from "../accounting/posting-engine.service.js";
import { createVendorCreditInClientTx } from "../accounting/vendor-credits.service.js";
import { apBucketOf, payablesAging, ScentsxVendorNotOnBooks, vendorAccount } from "./payables.service.js";
import { isBillPaymentGlPostingEnabled } from "../accounting/bill-payment-gl.service.js";
import { applyVendorBillPaymentBatch } from "../accounting/vendor-bill-payments.routes.js";

describe("A/P bucket (the books' ladder: days past due)", () => {
  it("not yet due is Current; 1–30, 31–60, 61–90, 90+", () => {
    expect([-5, 0, 1, 30, 31, 60, 61, 90, 91].map(apBucketOf)).toEqual(["current", "current", "d1_30", "d1_30", "d31_60", "d31_60", "d61_90", "d61_90", "d90_plus"]);
  });
});

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
describeIntegration("ScentsX payables (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;
  const u = TEST_OWNER_USER_ID;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    co = (await db.query<{ id: string }>(`SELECT id::text FROM org.companies WHERE code = 'SCENTSX'`)).rows[0]!.id;
  });
  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("aging by vendor and the vendor account tie to the books' A/P aging; a partial payment leaves the rest open", async () => {
    const asOf = "2026-11-27";
    const vendor = (await db.query<{ id: string }>(`INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'AP test vendor', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    const acct = (await db.query<{ id: string }>(`SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = '6990'`, [co])).rows[0]!.id;
    const bank = (await db.query<{ id: string }>(
      `SELECT b.id::text FROM banking.bank_accounts b JOIN catalogs.accounts a ON a.id = b.ledger_account_id WHERE b.operating_company_id = $1::uuid AND a.account_number = '1000'`, [co])).rows[0]!.id;
    const mk = async (no: string, billDate: string, due: string, cents: number) => (await createBillInClientTx(db as never, {
      operatingCompanyId: co, source: "manual", vendorId: vendor, billNumber: no, autoDisplayId: true, billDate, dueDate: due, amountCents: cents,
      lines: [{ amountCents: cents, accountId: acct, description: no }] }, u)).id;
    // The bill's A/P leg posts through the one engine (the route does this via postBillGlIfEnabled, flag ON for ScentsX live).
    const post = async (billId: string) => { await postSourceTransactionInClientTx(db as never, { operating_company_id: co, source_transaction_type: "bill", source_transaction_id: billId }, { userId: u }); return billId; };
    const notDue = await post(await mk("AP-1", "2026-11-20", "2026-12-20", 10000)); // Current
    const late45 = await post(await mk("AP-2", "2026-09-01", "2026-10-13", 25000)); // 45 days past due → 31–60
    await payBillInClientTx(db as never, { operatingCompanyId: co, billId: late45, paymentDate: "2026-11-25", amountCents: 5000, paymentMethod: "ach", fromBankAccountId: bank, referenceNumber: "ACH 1" }, u);

    const aging = await payablesAging(db, { as_of: asOf });
    const mine = aging.vendors.find((v) => v.vendor_id === vendor)!;
    expect(mine).toMatchObject({ current: 10000, d31_60: 20000, total: 30000, bills: 2, oldest_past_due: 45 });

    // Ties to the books' A/P aging SQL to the cent — every ScentsX vendor and the grand total.
    const books = await db.query<{ vendor_id: string | null; outstanding_cents: string }>(AP_AGING_OPEN_BILLS_SQL, [co, asOf]);
    const booksTotal = books.rows.reduce((s, r) => s + Number(r.outstanding_cents), 0);
    expect(aging.totals.total).toBe(booksTotal);
    expect(books.rows.filter((r) => r.vendor_id === vendor).reduce((s, r) => s + Number(r.outstanding_cents), 0)).toBe(30000);

    const acc = await vendorAccount(db, vendor, { as_of: asOf });
    expect(acc.buckets).toMatchObject({ current: 10000, d31_60: 20000, total: 30000 });
    expect(acc.open_bills.map((b) => [b.id, b.open_cents, b.past_due])).toEqual([[late45, 20000, 45], [notDue, 10000, -23]]);
    expect(acc.payments).toEqual([expect.objectContaining({ bill_id: late45, amount_cents: 5000, method: "ach", reference_number: "ACH 1", paid_from: "Operating Checking", voided: false })]);
    expect(acc.bank_accounts.map((b) => b.account_number)).toContain("1000");

    // As of before the payment: the full $250.00 is open on AP-2.
    expect((await vendorAccount(db, vendor, { as_of: "2026-11-24" })).buckets.total).toBe(35000);

    // LEAD item 26: an open vendor credit shows on the vendor account with what is left to apply (applied through the one engine).
    const vc = await createVendorCreditInClientTx(db as never, { operatingCompanyId: co, vendorId: vendor, issueDate: "2026-11-26", amountCents: 4000, accountId: acct, notes: "returned 2 units", userId: u });
    const withCredit = await vendorAccount(db, vendor, { as_of: asOf });
    expect(withCredit.credits).toEqual([expect.objectContaining({ id: String(vc.id), amount_cents: 4000, applied_cents: 0, unapplied_cents: 4000, notes: "returned 2 units" })]);
  });

  it("L.72.6: 2 bills paid by one check → both bills closed, every JE balanced; duplicate check number on same bank refused", async () => {
    const vendor2 = (await db.query<{ id: string }>(`INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'L72.6 multi-bill vendor', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    const acct = (await db.query<{ id: string }>(`SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = '6990'`, [co])).rows[0]!.id;
    const bank = (await db.query<{ id: string }>(
      `SELECT b.id::text FROM banking.bank_accounts b JOIN catalogs.accounts a ON a.id = b.ledger_account_id WHERE b.operating_company_id = $1::uuid AND a.account_number = '1000'`, [co])).rows[0]!.id;
    const mk2 = async (no: string, billDate: string, due: string, cents: number) => (await createBillInClientTx(db as never, {
      operatingCompanyId: co, source: "manual", vendorId: vendor2, billNumber: no, autoDisplayId: true, billDate, dueDate: due, amountCents: cents,
      lines: [{ amountCents: cents, accountId: acct, description: no }] }, u)).id;
    const post2 = async (billId: string) => { await postSourceTransactionInClientTx(db as never, { operating_company_id: co, source_transaction_type: "bill", source_transaction_id: billId }, { userId: u }); return billId; };
    const b1 = await post2(await mk2("MULTI-1", "2026-11-01", "2026-11-30", 15000));
    const b2 = await post2(await mk2("MULTI-2", "2026-11-05", "2026-12-05", 20000));

    const result = await applyVendorBillPaymentBatch(db as never, co, vendor2, u, {
      paid_at: "2026-11-27", amount_cents: 35000, payment_method: "check",
      bank_account_id: bank, check_number: "2099",
      applications: [{ bill_id: b1, amount_cents: 15000 }, { bill_id: b2, amount_cents: 20000 }],
    });
    expect(result).toMatchObject({ code: 201 });
    if ("error" in result) throw new Error(result.error);
    expect(result.data.bill_payment_ids).toHaveLength(2);

    // Both bills fully paid — vendor has no open balance
    const acc2 = await vendorAccount(db, vendor2, { as_of: "2026-11-27" });
    expect(acc2.open_bills).toHaveLength(0);
    expect(acc2.payments.reduce((s, p) => s + p.amount_cents, 0)).toBe(35000);

    // Every JE posted for these bill payments exists and balances (Dr = Cr) — the postings carry the source document.
    const jes = await db.query<{ je: string; dr: string; cr: string }>(
      `SELECT p.journal_entry_uuid::text AS je,
              sum(p.amount_cents) FILTER (WHERE p.debit_or_credit = 'debit')::text AS dr,
              sum(p.amount_cents) FILTER (WHERE p.debit_or_credit = 'credit')::text AS cr
         FROM accounting.journal_entry_postings p
        WHERE p.operating_company_id = $1::uuid AND p.source_transaction_type = 'bill_payment' AND p.source_transaction_id = ANY($2::text[])
        GROUP BY p.journal_entry_uuid`, [co, result.data.bill_payment_ids]);
    // Posting follows the entity's BILL_PAYMENT_GL_POSTING_ENABLED (ON for ScentsX on prod): when on, both payments post and tie
    // to the check; either way nothing unbalanced is ever written.
    if (await isBillPaymentGlPostingEnabled(co, u)) {
      expect(jes.rows.length).toBe(2);
      expect(jes.rows.reduce((t, r) => t + Number(r.dr), 0)).toBe(35000);
    }
    expect(jes.rows.every((r) => r.dr === r.cr)).toBe(true);
    const unbalanced = { rows: jes.rows.filter((r) => r.dr !== r.cr) };
    expect(unbalanced.rows).toHaveLength(0);

    // One check, two bills: both rows carry check 2099 and the same batch (migration 202617660100).
    const rowsOfCheck = await db.query<{ n: string; batches: string }>(
      `SELECT count(*)::text AS n, count(DISTINCT payment_batch_id)::text AS batches FROM accounting.bill_payments
        WHERE operating_company_id = $1::uuid AND from_bank_account_id = $2::uuid AND check_number = '2099' AND revoked_at IS NULL`, [co, bank]);
    expect(rowsOfCheck.rows[0]).toEqual({ n: "2", batches: "1" });

    // The same check number on the same bank in ANOTHER payment is refused by the engine's table (exclusion constraint) —
    // a check number cannot be issued twice. Savepoint so the refusal does not abort the test transaction.
    const b3 = await post2(await mk2("MULTI-3", "2026-11-10", "2026-12-10", 5000));
    await db.query("SAVEPOINT reuse");
    const reuse = await applyVendorBillPaymentBatch(db as never, co, vendor2, u, {
      paid_at: "2026-11-28", amount_cents: 5000, payment_method: "check", bank_account_id: bank, check_number: "2099",
      applications: [{ bill_id: b3, amount_cents: 5000 }],
    }).catch((e: Error & { code?: string }) => e);
    await db.query("ROLLBACK TO SAVEPOINT reuse");
    expect(reuse).toBeInstanceOf(Error);
    expect((reuse as Error & { code?: string }).code).toBe("23P01");
  });

  it("L.72.6b: applying a vendor credit to an open bill reduces the bill's open_cents and the credit's unapplied_cents; over-apply is refused", async () => {
    const vendor3 = (await db.query<{ id: string }>(`INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'L72.6b credit vendor', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    const acct = (await db.query<{ id: string }>(`SELECT id::text FROM catalogs.accounts WHERE operating_company_id = $1::uuid AND account_number = '6990'`, [co])).rows[0]!.id;

    // A $300 bill and a $120 vendor credit (returned units)
    const bill = await (async () => {
      const b = await createBillInClientTx(db as never, { operatingCompanyId: co, source: "manual", vendorId: vendor3, billNumber: "CRDT-1", autoDisplayId: true, billDate: "2026-11-01", dueDate: "2026-11-30", amountCents: 30000, lines: [{ amountCents: 30000, accountId: acct, description: "CRDT-1" }] }, u);
      await postSourceTransactionInClientTx(db as never, { operating_company_id: co, source_transaction_type: "bill", source_transaction_id: b.id }, { userId: u });
      return b.id;
    })();
    const vc = await createVendorCreditInClientTx(db as never, { operatingCompanyId: co, vendorId: vendor3, issueDate: "2026-11-05", amountCents: 12000, accountId: acct, notes: "returned 4 units", userId: u });

    // Before apply — bill fully open, credit fully unapplied
    const before = await vendorAccount(db, vendor3, { as_of: "2026-11-27" });
    expect(before.open_bills[0]!.open_cents).toBe(30000);
    expect(before.credits[0]!.unapplied_cents).toBe(12000);

    // Apply $80 of the $120 credit to the bill (simulate the route's SQL — same INSERT + UPDATE the route uses).
    // applied_at is set to the AS-OF date so the settled-SQL window includes it.
    await db.query(
      `INSERT INTO accounting.vendor_credit_applications (operating_company_id, credit_id, bill_id, applied_cents, applied_by_user_id, applied_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6::timestamptz)`,
      [co, vc.id, bill, 8000, u, "2026-11-10T00:00:00Z"]
    );
    await db.query(
      `UPDATE accounting.vendor_credits SET amount_applied_cents = amount_applied_cents + $2 WHERE id = $1`,
      [vc.id, 8000]
    );

    // After apply — bill open_cents drops by 8000; credit unapplied drops from 12000 to 4000
    const after = await vendorAccount(db, vendor3, { as_of: "2026-11-27" });
    expect(after.open_bills[0]!.open_cents).toBe(22000);
    expect(after.credits[0]!.unapplied_cents).toBe(4000);
    expect(after.credits[0]!.applied_cents).toBe(8000);

    // Over-apply: attempting to apply 5000 when only 4000 remains is detected by the engine
    // (the route checks totalApplying > amount_unapplied_cents). We test the data invariant here:
    // amount_applied_cents can never exceed amount_cents (DB CHECK constraint).
    await db.query("SAVEPOINT over_apply");
    const overErr = await db.query(
      `UPDATE accounting.vendor_credits SET amount_applied_cents = amount_cents + 1 WHERE id = $1`,
      [vc.id]
    ).catch((e: Error) => e);
    await db.query("ROLLBACK TO SAVEPOINT over_apply");
    expect(overErr).toBeInstanceOf(Error);
    expect((overErr as Error).message).toMatch(/check.*constraint|violates check/i);
  });

  it("L.37 red: a supplier's own id opens its linked ScentsX vendor; an unlinked supplier is refused as not on the books (never a bare error)", async () => {
    const v = (await db.query<{ id: string }>(`INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'AP linked vendor', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    const linked = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('AP linked supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    await db.query(`INSERT INTO scentsx.vendor_links (operating_company_id, perfume_vendor_id, vendor_id) VALUES ($1::uuid, $2::uuid, $3::uuid)`, [co, linked, v]);
    const bySupplier = await vendorAccount(db, linked, { as_of: "2026-11-27" });
    expect(bySupplier.vendor).toMatchObject({ id: v, perfume_vendor_id: linked });

    const unlinked = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('AP unlinked supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    const err = await vendorAccount(db, unlinked, { as_of: "2026-11-27" }).catch((e) => e);
    expect(err).toBeInstanceOf(ScentsxVendorNotOnBooks);
    expect((err as ScentsxVendorNotOnBooks).supplierName).toBe("AP unlinked supplier");
  });
});
