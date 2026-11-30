/**
 * SCENTSX M21: Items → books. The list shows each item's inventory / COGS account (category map, else the role accounts); "Make
 * ScentsX item" creates one catalogs.items product per unlinked stock item (income 4000, expense = the item's COGS) with one live
 * link; a second run makes nothing; a filter run says what is left. Real Postgres, rolled back.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { itemBooks, itemBooksQuery, makeItemsSchema, makeScentsxItems, syncScentsxItemAccounts, carryItemLinkOnMerge, repairMergedItemLinks } from "./item-links.service.js";
import { setCategoryAccounts } from "./item-accounts.service.js";

const describeIntegration = describe.skipIf(process.env.GITHUB_ACTIONS !== "true");
describeIntegration("ScentsX item books (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => {
    await db?.query("ROLLBACK").catch(() => {});
    await db?.end().catch(() => {});
  });

  it("accounts by category, one product per item, re-run makes nothing, filter run counts what is left", async () => {
    const acct = async (n: string, name: string, type: string, sub: string) => {
      const have = (await db.query<{ id: string }>(`SELECT id::text FROM catalogs.accounts WHERE operating_company_id = scentsx.company_id() AND account_number = $1`, [n])).rows[0];
      if (have) return have.id;
      return (await db.query<{ id: string }>(
        `INSERT INTO catalogs.accounts (operating_company_id, account_number, account_name, account_type, account_subtype) VALUES (scentsx.company_id(), $1, $2, $3, $4) RETURNING id::text`,
        [n, name, type, sub])).rows[0]!.id;
    };
    const inc = await acct("4000", "Sales of Goods - Wholesale", "Income", "Sales of Product Income");
    const inv1201 = await acct("1201", "Inventory - Perfume", "Asset", "Inventory");
    const cogs5001 = await acct("5001", "Cost of Goods Sold - Perfume", "CostOfGoodsSold", "Supplies & Materials - COGS");
    await acct("5000", "Cost of Goods Sold", "CostOfGoodsSold", "Supplies & Materials - COGS");
    await acct("1200", "Inventory", "Asset", "Inventory");
    await setCategoryAccounts(db, TEST_OWNER_USER_ID, "ZZBooks Perfume", { inventory_account_id: inv1201, cogs_account_id: cogs5001 });
    const item = async (name: string, cat: string | null) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name, category)
       VALUES ('ZZBOOKS', $1, 100, 'EDP', 'W', $2, 'x', $3, $4) RETURNING id::text`, [name, `ZZBOOKS|${name}`, `ZZBOOKS · ${name}`, cat])).rows[0]!.id;
    const a = await item("ALPHA", "ZZBooks Perfume"), b = await item("BETA", null), c2 = await item("GAMMA", null);

    const list = await itemBooks(db, itemBooksQuery.parse({ q: "zzbooks" }));
    expect(list.total).toBe(3);
    const byId = Object.fromEntries(list.rows.map((r) => [r.id, r]));
    expect(byId[a]).toMatchObject({ accounts_from: "category", inventory_account: "1201 Inventory - Perfume", cogs_account: "5001 Cost of Goods Sold - Perfume" });
    expect(byId[b]!.accounts_from).toBe("role");
    expect(byId[b]!.cogs_account).toMatch(/^5000 /);

    const r1 = await makeScentsxItems(db, TEST_OWNER_USER_ID, makeItemsSchema.parse({ item_ids: [a, b] }));
    expect(r1).toMatchObject({ created: 2, already_linked: 0 });
    const prod = (await db.query<{ type: string; inc: string; exp: string; co: string }>(
      `SELECT ci.item_type AS type, ci.default_income_account_id::text AS inc, ci.default_expense_account_id::text AS exp, c.code AS co
         FROM scentsx.item_links l JOIN catalogs.items ci ON ci.id = l.catalog_item_id JOIN org.companies c ON c.id = ci.operating_company_id
        WHERE l.perfume_item_id = $1::uuid AND l.voided_at IS NULL`, [a])).rows[0]!;
    expect(prod).toEqual({ type: "Inventory", inc, exp: cogs5001, co: "SCENTSX" });
    const audit = await db.query(`SELECT 1 FROM audit.audit_events WHERE payload->>'resource_id' = $1`, [r1.made[0]!.catalog_item_id]);
    expect(audit.rowCount).toBeGreaterThan(0);

    const r2 = await makeScentsxItems(db, TEST_OWNER_USER_ID, makeItemsSchema.parse({ item_ids: [a, b] }));
    expect(r2).toMatchObject({ created: 0, already_linked: 2 });

    const r3 = await makeScentsxItems(db, TEST_OWNER_USER_ID, makeItemsSchema.parse({ filter: { q: "zzbooks" }, max: 500 }));
    expect(r3).toMatchObject({ created: 1, remaining: 0 });
    expect(r3.made[0]!.perfume_item_id).toBe(c2);
    expect((await itemBooks(db, itemBooksQuery.parse({ q: "zzbooks", linked: "no" }))).total).toBe(0);

    // BETA is re-categorized after its product was made: the product's expense drifts until the sync brings it to 5001.
    await db.query(`UPDATE perfume.items SET category = 'ZZBooks Perfume' WHERE id = $1::uuid`, [b]);
    expect((await itemBooks(db, itemBooksQuery.parse({ q: "zzbooks" }))).account_drift).toBeGreaterThanOrEqual(1);
    const s1 = await syncScentsxItemAccounts(db, TEST_OWNER_USER_ID, 500);
    expect(s1.updated).toBeGreaterThanOrEqual(1);
    expect(s1.remaining).toBe(0);
    const bp = (await db.query<{ id: string; exp: string }>(
      `SELECT ci.id::text, ci.default_expense_account_id::text AS exp FROM scentsx.item_links l JOIN catalogs.items ci ON ci.id = l.catalog_item_id
        WHERE l.perfume_item_id = $1::uuid AND l.voided_at IS NULL`, [b])).rows[0]!;
    expect(bp.exp).toBe(cogs5001);
    const ev = await db.query(`SELECT 1 FROM audit.audit_events WHERE payload->>'resource_id' = $1 AND payload->'changes' ? 'default_expense_account_id'`, [bp.id]);
    expect(ev.rowCount).toBe(1);
    expect((await syncScentsxItemAccounts(db, TEST_OWNER_USER_ID, 500)).updated).toBe(0);

    // The category lookup ignores case and outer spaces (same key as the unique index): a respelled category is not drift.
    await db.query(`UPDATE perfume.items SET category = '  zzbooks PERFUME ' WHERE id = $1::uuid`, [b]);
    expect((await syncScentsxItemAccounts(db, TEST_OWNER_USER_ID, 500)).updated).toBe(0);
    // No category any more → the role account 5000 is expected; the sync moves exactly that product back.
    await db.query(`UPDATE perfume.items SET category = NULL WHERE id = $1::uuid`, [b]);
    const s2 = await syncScentsxItemAccounts(db, TEST_OWNER_USER_ID, 500);
    expect(s2).toMatchObject({ updated: 1, remaining: 0 });
    const back = (await db.query<{ exp: string }>(
      `SELECT ci.default_expense_account_id::text AS exp FROM catalogs.items ci WHERE ci.id = $1::uuid`, [bp.id])).rows[0]!;
    const r5000 = (await db.query<{ id: string }>(
      `SELECT id::text FROM catalogs.accounts WHERE operating_company_id = scentsx.company_id() AND account_number = '5000' AND deactivated_at IS NULL`)).rows[0]!;
    expect(back.exp).toBe(r5000.id);
  });

  it("merging two items: the old product moves when the survivor has none; else it is voided and made inactive (audit row)", async () => {
    const mk = async (name: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name, category)
       VALUES ('ZZMRG', $1, 100, 'EDP', 'W', $2, 'x', $3, 'Perfume') RETURNING id::text`, [name, `ZZMRG|${name}`, `ZZMRG · ${name}`])).rows[0]!.id;
    const a = await mk("A"), b = await mk("B"), c3 = await mk("C");
    await makeScentsxItems(db, TEST_OWNER_USER_ID, makeItemsSchema.parse({ item_ids: [a, c3] }));
    const link = async (id: string) => (await db.query<{ cat: string; off: string | null }>(
      `SELECT l.catalog_item_id::text AS cat, ci.deactivated_at::text AS off FROM scentsx.item_links l JOIN catalogs.items ci ON ci.id = l.catalog_item_id
        WHERE l.perfume_item_id = $1::uuid AND l.voided_at IS NULL`, [id])).rows[0];
    const aCat = (await link(a))!.cat;
    expect(await carryItemLinkOnMerge(db, TEST_OWNER_USER_ID, a, b, "ZZMRG · B")).toEqual({ moved: true, deactivated: false });
    expect(await link(a)).toBeUndefined();
    expect((await link(b))!.cat).toBe(aCat);
    expect(await carryItemLinkOnMerge(db, TEST_OWNER_USER_ID, b, c3, "ZZMRG · C")).toEqual({ moved: false, deactivated: true });
    expect(await link(b)).toBeUndefined();
    expect((await db.query<{ off: string | null }>(`SELECT deactivated_at::text AS off FROM catalogs.items WHERE id = $1::uuid`, [aCat])).rows[0]!.off).not.toBeNull();
    expect((await db.query(`SELECT 1 FROM audit.audit_events WHERE payload->>'resource_id' = $1 AND payload->'changes' ? 'deactivated_at'`, [aCat])).rowCount).toBe(1);
    expect(await carryItemLinkOnMerge(db, TEST_OWNER_USER_ID, b, c3, "ZZMRG · C")).toEqual({ moved: false, deactivated: false });
  });

  it("under the app role (RLS on, no ScentsX scope set) the merge still finds and carries the link; repair carries old merges", async () => {
    const mk = async (name: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name, category)
       VALUES ('ZZRLS', $1, 100, 'EDP', 'W', $2, 'x', $3, 'Perfume') RETURNING id::text`, [name, `ZZRLS|${name}`, `ZZRLS · ${name}`])).rows[0]!.id;
    const a = await mk("A"), b = await mk("B"), c3 = await mk("C"), d4 = await mk("D");
    await makeScentsxItems(db, TEST_OWNER_USER_ID, makeItemsSchema.parse({ item_ids: [a, c3] }));
    await db.query("SAVEPOINT rls");
    await db.query("SET LOCAL app.bypass_rls = ''");
    await db.query("SELECT set_config('app.operating_company_id', '', true)");
    await db.query("SELECT set_config('app.current_user_id', $1::text, true)", [TEST_OWNER_USER_ID]);
    await db.query("SET LOCAL ROLE ih35_app");
    const r = await carryItemLinkOnMerge(db, TEST_OWNER_USER_ID, a, b, "ZZRLS · B");
    await db.query("RESET ROLE");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
    expect(r).toEqual({ moved: true, deactivated: false });
    // An item merged the old way (link left live): repair carries it to the final survivor.
    await db.query(`UPDATE perfume.items SET merged_into_id = $2 WHERE id = $1`, [c3, d4]);
    const fixed = await repairMergedItemLinks(db, TEST_OWNER_USER_ID);
    expect(fixed.carried).toBeGreaterThanOrEqual(1);
    const live = (await db.query<{ p: string }>(`SELECT perfume_item_id::text AS p FROM scentsx.item_links l JOIN perfume.items i ON i.id = l.perfume_item_id
      WHERE l.voided_at IS NULL AND i.merged_into_id IS NOT NULL`)).rows;
    expect(live).toEqual([]);
  });

  it("itemBooks total/linked counts are correct even at an offset past the last row (L.71.5 speed: window-fn fallback)", async () => {
    // Insert 2 items; link one. Query with offset=9999 → rows=[] but total/linked must still be non-zero.
    const mk = async (name: string) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name)
       VALUES ('ZZOFF', $1, 50, 'EDT', 'U', $2, 'x', $3) RETURNING id::text`, [name, `ZZOFF|${name}`, `ZZOFF · ${name}`])).rows[0]!.id;
    const a = await mk("ZZOFF-A"), b = await mk("ZZOFF-B");
    await makeScentsxItems(db, TEST_OWNER_USER_ID, makeItemsSchema.parse({ item_ids: [a] }));
    const full = await itemBooks(db, itemBooksQuery.parse({ q: "zzoff" }));
    expect(full.total).toBe(2);
    expect(full.linked).toBe(1);
    const paged = await itemBooks(db, itemBooksQuery.parse({ q: "zzoff", limit: 100, offset: 9999 }));
    expect(paged.total).toBe(2);
    expect(paged.linked).toBe(1);
    expect(paged.rows).toHaveLength(0);
    void b; // used in the fixture above
  });
  it("pages are cut before the decorating joins: equal names never repeat or vanish across pages; product + accounts still ride along", async () => {
    // Three items with the SAME display name: paging on display_name alone could show one twice and drop another; the id tiebreak cannot.
    const mk = async (n: number) => (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name)
       VALUES ('ZZPAGE', $1, 50, 'EDT', 'U', $2, 'x', 'ZZPAGE · Same') RETURNING id::text`, [`ZZPAGE-${n}`, `ZZPAGE|${n}`])).rows[0]!.id;
    const ids = [await mk(1), await mk(2), await mk(3)];
    await makeScentsxItems(db, TEST_OWNER_USER_ID, makeItemsSchema.parse({ item_ids: [ids[1]!] }));
    const p1 = await itemBooks(db, itemBooksQuery.parse({ q: "zzpage", limit: 2, offset: 0 }));
    const p2 = await itemBooks(db, itemBooksQuery.parse({ q: "zzpage", limit: 2, offset: 2 }));
    const seen = [...p1.rows, ...p2.rows].map((r) => r.id);
    expect(seen).toHaveLength(3);
    expect(new Set(seen)).toEqual(new Set(ids));
    expect(seen).toEqual([...ids].sort());
    const linkedRow = [...p1.rows, ...p2.rows].find((r) => r.id === ids[1])!;
    expect(linkedRow.catalog_item_id).toBeTruthy();
    expect(linkedRow.inventory_account).toBeTruthy();
    const unlinked = await itemBooks(db, itemBooksQuery.parse({ q: "zzpage", linked: "no" }));
    expect(unlinked.rows.map((r) => r.id)).toEqual([ids[0], ids[2]].sort());
    expect(unlinked.total).toBe(2);
  });
});
