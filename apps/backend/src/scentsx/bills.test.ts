/**
 * ScentsX Bills read model (owner 2026-11-29 22:52 CT) — real Postgres, rolled back. A bill made from a PO and paid by check through the
 * one bill engine must come back with every link: vendor, PO, its lines + accounts, the payment (bank, method, check no.) and the
 * transaction journal (bill: Dr inventory-clearing / Cr A/P; payment: Dr A/P / Cr bank) — each entry balanced. Filters and counts tie.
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
import { billPurchaseOrder } from "./purchase-bill.service.js";
import { payBillInClientTx } from "../accounting/bills.service.js";
import { postPendingStockMoves } from "./stock-move-poster.service.js";
import { getScentsxBill, listScentsxBillAccounts, listScentsxBills, listScentsxBookVendors } from "./bills.service.js";
import { getScentsxJournalEntry } from "./journal-entries.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("ScentsX bills read model (real Postgres, rolled back)", () => {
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
    await db.query(`SELECT set_config('app.operating_company_id', $1, true)`, [co]);
    await db.query(
      `INSERT INTO lib.feature_flag_overrides (flag_key, operating_company_id, enabled, set_by_user_uuid)
       SELECT f.flag_key, $1::uuid, true, $2::uuid FROM lib.feature_flags f WHERE f.flag_key = ANY ($3::text[])
       ON CONFLICT (flag_key, operating_company_id) WHERE user_uuid IS NULL AND operating_company_id IS NOT NULL DO UPDATE SET enabled = true`,
      [co, u, ["GL_POSTING_ENABLED", "BILL_GL_POSTING_ENABLED", "BILL_PAYMENT_GL_POSTING_ENABLED", "SCENTSX_STOCK_MOVE_GL_POSTING_ENABLED"]]);
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("a PO bill paid by check carries vendor, PO, lines, payment (bank + check) and a balanced journal; filters and counts tie", async () => {
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own) VALUES ('BIL-WH', 'Bills Test WH', 975, true, 'warehouse', true) ON CONFLICT (code) DO UPDATE SET active = true`);
    const item = (await db.query<{ id: string }>(`INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key)
      VALUES ('BIL-EDP', 'Bill Brand', 'Bill EDP', 'Bill EDP 100ml', 'bill-edp-test', 'bill-edp-test') RETURNING id::text`)).rows[0]!.id;
    const pv = (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('Bills Test Supplier', 'buy') RETURNING id::text`)).rows[0]!.id;
    const mv = (await db.query<{ id: string }>(`INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type, is_sample_data)
      VALUES ($1::uuid, 'Bills Test Supplier', 'Other', false) RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "vendor", pv, mv);
    await loadSanctionsList(db, u, fixtureFetcher);
    await screenParty(db, u, { kind: "vendor", id: mv });
    const bank = (await db.query<{ id: string }>(`SELECT b.id::text FROM banking.bank_accounts b JOIN catalogs.accounts a ON a.id = b.ledger_account_id
      WHERE b.operating_company_id = $1::uuid AND a.account_number = '1000' AND b.deactivated_at IS NULL LIMIT 1`, [co])).rows[0]!.id;
    const po = (await db.query<{ id: string; number: string }>(`INSERT INTO perfume.purchase_orders (vendor_id, location_code, terms) VALUES ($1::uuid, 'BIL-WH', 'Net 30') RETURNING id::text, number`, [pv])).rows[0]!;
    const poLine = (await db.query<{ id: string }>(`INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents)
      VALUES ($1::uuid, 1, $2::uuid, 'Bill EDP 100ml', 4, 2500) RETURNING id::text`, [po.id, item])).rows[0]!.id;
    await receivePurchase(db as never, u, po.id, {});
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    const today = (await db.query<{ d: string }>(`SELECT (now() AT TIME ZONE 'America/Chicago')::date::text d`)).rows[0]!.d;
    const billed = await billPurchaseOrder(db as never, u, po.id, { vendor_invoice_number: "BIL-INV-9", bill_date: today,
      lines: [{ po_line_id: poLine, qty: 4, unit_price_cents: 2500 }], charges: [] });

    let list = await listScentsxBills(db as never, { status: "open", vendor_id: mv, vendor_ids: [] });
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ id: billed.bill_id, bill_number: "BIL-INV-9", vendor_id: mv, vendor: expect.stringMatching(/bills test supplier/i),
      perfume_vendor_id: pv, amount_cents: 10000, paid_cents: 0, open_cents: 10000, status: "open", purchase_order_id: po.id, po_number: po.number });

    await payBillInClientTx(db as never, { operatingCompanyId: co, billId: billed.bill_id, paymentDate: today, amountCents: 6000, paymentMethod: "check",
      fromBankAccountId: bank, checkNumber: "7001" }, u);
    list = await listScentsxBills(db as never, { status: "all", vendor_id: mv, vendor_ids: [] });
    expect(list.rows[0]).toMatchObject({ paid_cents: 6000, open_cents: 4000, status: "partial" });
    expect(list.counts).toMatchObject({ all: 1, open: 1, paid: 0, voided: 0 });
    expect((await listScentsxBills(db as never, { status: "paid", vendor_id: mv, vendor_ids: [] })).rows).toHaveLength(0);
    expect((await listScentsxBills(db as never, { status: "all", search: "BIL-INV-9", vendor_ids: [] })).rows.map((r) => r.id)).toContain(billed.bill_id);
    // Several vendors at once (the list's multi-select): this vendor + another → still found; another vendor only → not.
    const other = (await db.query<{ id: string }>(`INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type, is_sample_data)
      VALUES ($1::uuid, 'Bills Other Vendor', 'Other', false) RETURNING id::text`, [co])).rows[0]!.id;
    expect((await listScentsxBills(db as never, { status: "all", vendor_ids: [other, mv] })).rows.map((r) => r.id)).toContain(billed.bill_id);
    expect((await listScentsxBills(db as never, { status: "all", vendor_ids: [other] })).rows).toHaveLength(0);

    const d = await getScentsxBill(db as never, billed.bill_id);
    expect(d.bill).toMatchObject({ purchase_order_id: po.id, po_number: po.number, amount_cents: 10000, open_cents: 4000 });
    expect(d.lines.reduce((t, l) => t + l.amount_cents, 0)).toBe(10000);
    expect(d.lines.every((l) => l.account_id)).toBe(true);
    expect(d.payments).toEqual([expect.objectContaining({ amount_cents: 6000, method: "check", check_number: "7001", bank_account_id: bank, voided: false })]);
    expect(d.payments[0]!.paid_from).toBeTruthy();
    // The transaction journal: the bill's entry and the payment's entry, each balanced; together they credit A/P by 10,000 − 6,000.
    expect(d.journal.map((j) => j.kind).sort()).toEqual(["bill", "payment"]);
    for (const j of d.journal) {
      expect(j.lines.length).toBeGreaterThan(1);
      expect(j.lines.reduce((t, l) => t + l.debit_cents, 0)).toBe(j.lines.reduce((t, l) => t + l.credit_cents, 0));
    }
    const pay = d.journal.find((j) => j.kind === "payment")!;
    expect(pay.lines.reduce((t, l) => t + l.debit_cents, 0)).toBe(6000);

    // The journal entry page (Books › Journal entries › open=<id>): balanced, every line has its account, and it links back to the
    // bill's perfume page — the payment's entry links to the same bill (never /accounting/*).
    const billJe = await getScentsxJournalEntry(db as never, d.journal.find((j) => j.kind === "bill")!.id);
    expect(billJe.entry).toMatchObject({ balanced: true, debit_cents: 10000, voided: false });
    expect(billJe.lines.every((l) => l.account_id)).toBe(true);
    expect(billJe.sources).toEqual([expect.objectContaining({ type: "bill", id: billed.bill_id, path: `/perfume?tab=bills&open=${billed.bill_id}` })]);
    const payJe = await getScentsxJournalEntry(db as never, pay.id);
    expect(payJe.sources).toEqual([expect.objectContaining({ type: "bill_payment", path: `/perfume?tab=bills&open=${billed.bill_id}` })]);
    expect(payJe.entry.debit_cents).toBe(6000);

    // The creator's pickers: the vendor is on the list; bill accounts never include A/P or a bank account.
    expect((await listScentsxBookVendors(db as never)).map((v) => v.id)).toContain(mv);
    const accts = await listScentsxBillAccounts(db as never);
    const nums = new Set(accts.map((a) => a.account_number));
    expect(nums.has("2000")).toBe(false);
    expect(nums.has("1000")).toBe(false);
    expect(accts.length).toBeGreaterThan(5);
  });
});
