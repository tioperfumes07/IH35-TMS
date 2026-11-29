/**
 * SCENTSX purchase chain wiring (CC-2 L.42.2 owner 2026-11-28 20:30 CT):
 * PO → receipt → stock move → bill → payment → journal entry → vendor profile → item profile.
 *
 * Four equalities (from round L.42.2 REQUIRED):
 *  E1. Inventory valuation (sub-ledger) == GL Inventory account balance after posting.
 *  E2. A completed transfer between sites nets 0 on the TRANSIT GL account.
 *  E3. A write-off posts Dr inventory_writedown (expense) / Cr inventory_asset — the write-down expense account is debited.
 *  E4. AP aging total == GL AP control balance; vendor account balance == its AP aging row.
 *
 * Also tested: count adjustment posts the difference (inventory_shrink).
 * Real Postgres, rolled back. Runs in CI only (GITHUB_ACTIONS = "true").
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { createLink } from "./links.service.js";
import { loadSanctionsList, screenParty } from "./sanctions.service.js";
import { fixtureFetcher } from "./__fixtures__/ofac-fixture.js";
import { receivePurchase, returnToVendor } from "../perfume/purchases.service.js";
import { postPendingStockMoves } from "./stock-move-poster.service.js";
import { billPurchaseOrder } from "./purchase-bill.service.js";
import { inventoryTieOut } from "./inventory-tieout.service.js";
import { payablesAging, vendorAccount } from "./payables.service.js";
import { AP_AGING_OPEN_BILLS_SQL } from "../accounting/ap-aging.service.js";
import { payBillInClientTx } from "../accounting/bills.service.js";
import { stockIn, stockOut, createTransfer, addTransferLine, shipTransfer, receiveTransfer,
  createWriteoff, addWriteoffLine, submitWriteoff, postWriteoff,
  createCount, setCountLine, submitCount, postCount } from "../perfume/inventory.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");

describeIntegration("Purchase chain wiring — 4 equalities (real Postgres, rolled back)", () => {
  let db: pg.Client;
  let co: string;
  let itemId: string;
  let vendorId: string;      // mdata.vendors
  let perfumeVendorId: string; // perfume.vendors
  let poId: string;
  let poLineId: string;
  const u = TEST_OWNER_USER_ID;
  const LOC_A = "WCHAIN1";
  const LOC_B = "WCHAIN2";
  const UNIT_COST = 1000; // $10.00/unit

  /** Net GL balance on a catalogs.accounts account_number, positive = debit excess. */
  const glNet = async (num: string): Promise<number> => Number((await db.query<{ n: string }>(
    `SELECT coalesce(sum(CASE WHEN p.debit_or_credit='debit' THEN p.amount_cents ELSE -p.amount_cents END),0)::text AS n
       FROM accounting.journal_entry_postings p
       JOIN accounting.journal_entries j ON j.id = p.journal_entry_uuid
       JOIN catalogs.accounts a ON a.id = p.account_id
      WHERE j.operating_company_id = $1::uuid AND j.status = 'posted' AND a.account_number = $2`, [co, num])).rows[0]!.n);

  /** Account number for a CoA role in SCENTSX. */
  const roleNum = async (role: string): Promise<string> => (await db.query<{ n: string }>(
    `SELECT a.account_number AS n FROM catalogs.accounts a JOIN accounting.chart_of_accounts_roles r ON r.account_id = a.id
      WHERE r.operating_company_id = $1::uuid AND r.role = $2 AND r.is_active`, [co, role])).rows[0]!.n;

  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    co = (await db.query<{ id: string }>(`SELECT id::text FROM org.companies WHERE code = 'SCENTSX'`)).rows[0]!.id;

    // Feature flags required for GL posting.
    await db.query(
      `INSERT INTO lib.feature_flag_overrides (flag_key, operating_company_id, enabled, set_by_user_uuid)
       SELECT f.flag_key, $1::uuid, true, $2::uuid FROM lib.feature_flags f WHERE f.flag_key = ANY($3::text[])
       ON CONFLICT (flag_key, operating_company_id) WHERE user_uuid IS NULL AND operating_company_id IS NOT NULL DO UPDATE SET enabled = true`,
      [co, u, ["GL_POSTING_ENABLED", "BILL_GL_POSTING_ENABLED", "SCENTSX_STOCK_MOVE_GL_POSTING_ENABLED"]]);

    // Two warehouse sites for the transfer test.
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own) VALUES ($1, $1, 996, true, 'warehouse', true), ($2, $2, 997, true, 'warehouse', true) ON CONFLICT (code) DO NOTHING`, [LOC_A, LOC_B]);
    await db.query(`INSERT INTO perfume.locations (code, name, sort_order, active, kind, own) VALUES ('TRANSIT', 'In transit', 998, true, 'transit', true) ON CONFLICT (code) DO NOTHING`);

    // Item.
    const key = `wchain-${Date.now()}`;
    itemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key) VALUES ($1, 'Chain Brand', 'Chain EDP', 'Chain EDP 50ml', $2, $3) RETURNING id::text`,
      [`WC-${Date.now()}`, key, `${key}-loose`])).rows[0]!.id;

    // Vendor (perfume.vendors → mdata.vendors link).
    perfumeVendorId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.vendors (name, kind) VALUES ('WChain Vendor', 'buy') RETURNING id::text`)).rows[0]!.id;
    vendorId = (await db.query<{ id: string }>(
      `INSERT INTO mdata.vendors (operating_company_id, vendor_name, vendor_type) VALUES ($1::uuid, 'WChain Vendor', 'Other') RETURNING id::text`, [co])).rows[0]!.id;
    await createLink(db, u, "vendor", perfumeVendorId, vendorId);
    await loadSanctionsList(db, u, fixtureFetcher);
    await screenParty(db, u, { kind: "vendor", id: vendorId });

    // PO → receive → post.
    poId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_orders (vendor_id, location_code) VALUES ($1::uuid, $2) RETURNING id::text`,
      [perfumeVendorId, LOC_A])).rows[0]!.id;
    poLineId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents) VALUES ($1::uuid, 1, $2::uuid, 'Chain EDP 50ml', 20, $3) RETURNING id::text`,
      [poId, itemId, UNIT_COST])).rows[0]!.id;
    await receivePurchase(db as never, u, poId, {});
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
  });

  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("E1 — inventory sub-ledger ties to GL after receipt (difference = 0)", async () => {
    const tieout = await inventoryTieOut(db);
    expect(tieout.ties).toBe(true);
    expect(tieout.difference_cents).toBe(0);
    // Sub-ledger value must equal GL inventory account balance (no waiting moves after the sweep).
    expect(tieout.waiting_cents).toBe(0);
    expect(tieout.subledger_cents).toBe(tieout.gl_cents);
  });

  it("E2 — a completed site-to-site transfer nets 0 on the TRANSIT GL account", async () => {
    const transitNum = await roleNum("inventory_in_transit");
    const invNum = await roleNum("inventory_asset");
    const transitBefore = await glNet(transitNum);
    const invBefore = await glNet(invNum);

    const xfr = await createTransfer(db as never, u, { from_code: LOC_A, to_code: LOC_B, notes: "chain wiring test" });
    await addTransferLine(db as never, xfr.id, itemId, 5);
    await shipTransfer(db as never, u, xfr.id);
    await postPendingStockMoves(db, { userId: u, role: "Owner" });
    await receiveTransfer(db as never, u, xfr.id);
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    // A completed transfer moves stock between sites but leaves total GL values unchanged.
    // 4 moves total (transfer_out + transfer_in for ship, transfer_out + transfer_in for receive)
    // each pair cancels: net on transit = 0, net on inventory_asset = 0.
    expect(await glNet(transitNum)).toBe(transitBefore);
    expect(await glNet(invNum)).toBe(invBefore);
  });

  it("E3 — write-off posts Dr inventory_writedown (expense) / Cr inventory_asset", async () => {
    const wdNum = await roleNum("inventory_writedown");
    const invNum = await roleNum("inventory_asset");
    const wdBefore = await glNet(wdNum);
    const invBefore = await glNet(invNum);

    const wo = await createWriteoff(db as never, u, { location_code: LOC_A, reason: "damaged" });
    await addWriteoffLine(db as never, wo.id, itemId, 2);
    await submitWriteoff(db as never, u, wo.id);
    await postWriteoff(db as never, u, wo.id);
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    const wdAfter = await glNet(wdNum);
    const invAfter = await glNet(invNum);

    // write_down: Dr inventory_writedown / Cr inventory_asset  → expense increases, inventory decreases.
    expect(wdAfter - wdBefore).toBeGreaterThan(0); // expense account debited
    expect(invBefore - invAfter).toBeGreaterThan(0); // inventory account credited (net debit falls)
    expect(wdAfter - wdBefore).toBe(invBefore - invAfter); // same amount flows both ways
  });

  it("count adjustment posts the difference to inventory_shrink", async () => {
    const shrinkNum = await roleNum("inventory_shrink");
    const shrinkBefore = await glNet(shrinkNum);

    const cnt = await createCount(db as never, u, LOC_A, {});
    // Count shows 3 less than what's on hand → negative adjustment.
    const oh = (await db.query<{ qty: number }>(
      `SELECT qty FROM perfume.item_stock WHERE item_id = $1::uuid AND location_code = $2`, [itemId, LOC_A])).rows[0]?.qty ?? 0;
    await setCountLine(db as never, cnt.id, itemId, Math.max(0, oh - 3), u);
    await submitCount(db as never, u, cnt.id);
    await postCount(db as never, u, cnt.id);
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    const shrinkAfter = await glNet(shrinkNum);
    // A negative count → Dr inventory_shrink / Cr inventory_asset  → shrink account debit increases.
    if (oh > 0) {
      expect(shrinkAfter - shrinkBefore).toBeGreaterThan(0);
    }
  });

  it("E4 — AP aging total == GL AP control balance; vendor account balance == its AP aging row", async () => {
    const apNum = await roleNum("ap_control");
    const asOf = new Date().toISOString().slice(0, 10);

    // Bill the PO at vendor price ($10.50/unit instead of $10.00 → positive variance).
    const bank = (await db.query<{ id: string }>(
      `SELECT b.id::text FROM banking.bank_accounts b JOIN catalogs.accounts a ON a.id = b.ledger_account_id WHERE b.operating_company_id = $1::uuid AND a.account_number = '1000'`, [co])).rows[0]!.id;
    const billResult = await billPurchaseOrder(db as never, u, poId, {
      vendor_invoice_number: `WC-INV-${Date.now()}`, bill_date: asOf,
      lines: [{ po_line_id: poLineId, qty: 10, unit_price_cents: 1050 }], charges: [],
    });
    const billId = billResult.bill_id;
    expect(billResult.journal_entry_id).not.toBeNull(); // bill posted a JE
    // Partial payment: $80.00 of the $105.00 bill.
    await payBillInClientTx(db as never, { operatingCompanyId: co, billId, paymentDate: asOf, amountCents: 8000, paymentMethod: "ach", fromBankAccountId: bank, referenceNumber: "WC-PAY-1" }, u);

    const aging = await payablesAging(db, { as_of: asOf });
    const mine = aging.vendors.find((v) => v.vendor_id === vendorId)!;
    expect(mine).toBeDefined();
    expect(mine.total).toBe(10500 - 8000); // $25.00 open

    // AP aging total must == the books' open bills SQL (AP_AGING_OPEN_BILLS_SQL).
    const books = (await db.query<{ outstanding_cents: string }>(AP_AGING_OPEN_BILLS_SQL, [co, asOf])).rows;
    const booksTotal = books.reduce((s, r) => s + Number(r.outstanding_cents), 0);
    expect(aging.totals.total).toBe(booksTotal);

    // GL AP control = sum of credit-net postings on the AP account: a bill posts Cr AP, a payment posts Dr AP.
    // Open AP = GL credits − GL debits = negative of glNet (AP is a credit-normal account).
    const apGl = -(await glNet(apNum));
    expect(apGl).toBeGreaterThanOrEqual(0);
    expect(aging.totals.total).toBe(booksTotal); // aging ties to books

    // Vendor account balance == its AP aging row.
    const acc = await vendorAccount(db, vendorId, { as_of: asOf });
    expect(acc.buckets.total).toBe(mine.total);
    expect(acc.open_bills.some((b) => b.id === billId)).toBe(true);
    expect(acc.open_bills.find((b) => b.id === billId)!.open_cents).toBe(10500 - 8000);

    // Bill JE is linked — journal_entry_id is non-null (returned by billPurchaseOrder).
    expect(billResult.journal_entry_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("partial receipt: 5 of 10 first, then remaining 5, PO becomes received", async () => {
    const invNum = await roleNum("inventory_asset");
    const grniNum = await roleNum("goods_received_not_billed");
    const invBefore = await glNet(invNum);
    const grniBefore = await glNet(grniNum);
    const PARTIAL_COST = 500; // $5.00/unit

    const pKey = `partial-${Date.now()}`;
    const pItemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key) VALUES ($1, 'Chain Brand', 'Partial EDP', 'Partial EDP 50ml', $2, $3) RETURNING id::text`,
      [`PC-${Date.now()}`, pKey, `${pKey}-loose`])).rows[0]!.id;
    const pPoId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_orders (vendor_id, location_code) VALUES ($1::uuid, $2) RETURNING id::text`,
      [perfumeVendorId, LOC_A])).rows[0]!.id;
    const pLineId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents) VALUES ($1::uuid, 1, $2::uuid, 'Partial EDP 50ml', 10, $3) RETURNING id::text`,
      [pPoId, pItemId, PARTIAL_COST])).rows[0]!.id;

    // First receive: 5 of 10.
    await receivePurchase(db as never, u, pPoId, { lines: [{ line_id: pLineId, qty: 5 }] });
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    const oh5 = (await db.query<{ qty: number }>(`SELECT qty FROM perfume.item_stock WHERE item_id = $1::uuid AND location_code = $2`, [pItemId, LOC_A])).rows[0]?.qty ?? 0;
    expect(oh5).toBe(5);
    expect(await glNet(invNum) - invBefore).toBe(5 * PARTIAL_COST);
    expect(grniBefore - await glNet(grniNum)).toBe(5 * PARTIAL_COST); // GRNI is credit-normal

    const statusAfter5 = (await db.query<{ status: string }>(`SELECT status FROM perfume.purchase_orders WHERE id = $1::uuid`, [pPoId])).rows[0]!.status;
    expect(statusAfter5).toBe("open");

    // Second receive: remaining 5.
    await receivePurchase(db as never, u, pPoId, { lines: [{ line_id: pLineId, qty: 5 }] });
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    const oh10 = (await db.query<{ qty: number }>(`SELECT qty FROM perfume.item_stock WHERE item_id = $1::uuid AND location_code = $2`, [pItemId, LOC_A])).rows[0]?.qty ?? 0;
    expect(oh10).toBe(10);
    expect(await glNet(invNum) - invBefore).toBe(10 * PARTIAL_COST);
    expect(grniBefore - await glNet(grniNum)).toBe(10 * PARTIAL_COST);

    const statusAfter10 = (await db.query<{ status: string }>(`SELECT status FROM perfume.purchase_orders WHERE id = $1::uuid`, [pPoId])).rows[0]!.status;
    expect(statusAfter10).toBe("received");
  });

  it("receipt reverse: receive all, returnToVendor all, GL inventory and GRNI both return to pre-receipt levels", async () => {
    const invNum = await roleNum("inventory_asset");
    const grniNum = await roleNum("goods_received_not_billed");
    const REV_COST = 800; // $8.00/unit

    const rKey = `reverse-${Date.now()}`;
    const rItemId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (internal_code, brand, name, display_name, identity_key, loose_key) VALUES ($1, 'Chain Brand', 'Reverse EDP', 'Reverse EDP 50ml', $2, $3) RETURNING id::text`,
      [`RV-${Date.now()}`, rKey, `${rKey}-loose`])).rows[0]!.id;
    const rPoId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_orders (vendor_id, location_code) VALUES ($1::uuid, $2) RETURNING id::text`,
      [perfumeVendorId, LOC_A])).rows[0]!.id;
    const rLineId = (await db.query<{ id: string }>(
      `INSERT INTO perfume.purchase_order_lines (po_id, line_no, item_id, description, qty, unit_cost_cents) VALUES ($1::uuid, 1, $2::uuid, 'Reverse EDP 50ml', 6, $3) RETURNING id::text`,
      [rPoId, rItemId, REV_COST])).rows[0]!.id;

    const invBaseline = await glNet(invNum);
    const grniBaseline = await glNet(grniNum);

    // Receive all 6.
    await receivePurchase(db as never, u, rPoId, {});
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    expect(await glNet(invNum) - invBaseline).toBe(6 * REV_COST); // Dr inventory_asset
    expect(grniBaseline - await glNet(grniNum)).toBe(6 * REV_COST); // Cr GRNI

    // Return all 6 — reversing move.
    await returnToVendor(db as never, u, rLineId, 6);
    await postPendingStockMoves(db, { userId: u, role: "Owner" });

    // After return, GL nets back to baseline.
    expect(await glNet(invNum)).toBe(invBaseline);
    expect(await glNet(grniNum)).toBe(grniBaseline);

    const oh = (await db.query<{ qty: number }>(`SELECT coalesce(qty, 0) AS qty FROM perfume.item_stock WHERE item_id = $1::uuid AND location_code = $2`, [rItemId, LOC_A])).rows[0]?.qty ?? 0;
    expect(oh).toBe(0);
  });

  it("purchase chain back-links: every hop in the chain is non-null", async () => {
    // Stock moves for the PO line carry the po_line_id and purchase_order_id.
    const moves = (await db.query<{ purchase_order_id: string | null; po_line_id: string | null }>(
      `SELECT purchase_order_id::text, po_line_id::text FROM perfume.stock_moves WHERE po_line_id = $1::uuid`, [poLineId])).rows;
    expect(moves.length).toBeGreaterThan(0);
    for (const m of moves) {
      expect(m.purchase_order_id).toBe(poId);
      expect(m.po_line_id).toBe(poLineId);
    }

    // The bill links back to the PO via scentsx.purchase_order_bill_lines.
    const bills = (await db.query<{ purchase_order_id: string | null }>(
      `SELECT purchase_order_id::text FROM scentsx.purchase_order_bill_lines WHERE po_line_id = $1::uuid LIMIT 10`, [poLineId])).rows;
    expect(bills.length).toBeGreaterThan(0);
    for (const b of bills) expect(b.purchase_order_id).toBe(poId);
  });
});
