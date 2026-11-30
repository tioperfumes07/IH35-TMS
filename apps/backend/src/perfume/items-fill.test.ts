/**
 * Items fill missing data (owner 2026-11-28 18:12 CT): propose size/conc/gender/UPC from matched lines;
 * apply with SAVEPOINT per item. Real Postgres, one transaction rolled back.
 *
 * Four scenarios:
 *   agree    — 2 UPC lines agree → proposed row
 *   disagree — 2 UPC lines disagree → conflict row
 *   apply    — size_ml applied; item_events has a new row; item updated
 *   collision— apply collides with existing item under same identity key → skipped + already_an_item
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { TEST_OWNER_USER_ID } from "../../test-helpers/constants.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { applyFillMissing, preview } from "./items-fill.service.js";
import { identify, setDeskBrands } from "./normalize.js";

// Pass-through spy: identify() keeps its real behaviour; the speed test below counts calls.
vi.mock("./normalize.js", async (orig) => {
  const m = await orig<typeof import("./normalize.js")>();
  return { ...m, identify: vi.fn(m.identify) };
});

const U = TEST_OWNER_USER_ID;

// Live 2026-11-30 15:52 CT: GET item-file-fill-missing 1,545–5,872 ms; 15,395 lines × up to 3 fields re-parsed each line per field.
describe("fill-missing preview parses each line once", () => {
  it("one line missing size, conc and gender: identify runs once and all three are proposed", async () => {
    const row = { item_id: "i1", display_name: "ZZ ONE", item_brand: "ZZ", description: "ZZ ONE EDP 100ML WOMEN", line_brand: "ZZ", upc: null,
      needs_size: true, needs_conc: true, needs_gender: true, needs_upc: false };
    const fake = { query: async () => ({ rows: [row] }) };
    vi.mocked(identify).mockClear();
    const r = await preview(fake as never);
    expect(vi.mocked(identify)).toHaveBeenCalledTimes(1);
    const by = Object.fromEntries(r.fields.map((f) => [f.field, f.proposed.map((p) => p.proposed)]));
    expect(by).toEqual({ size_ml: [100], conc: ["EDP"], gender: ["W"], upc: [] });
  });
});

describe("fill-missing keeps parsed lines between loads", () => {
  it("a second load parses nothing new; a change to the desk's brand tables starts over", async () => {
    const mk = () => [{ item_id: "i9", display_name: "ZZ NINE", item_brand: "ZZ", description: "ZZ NINE EDT 50ML MEN", line_brand: "ZZ", upc: null,
      needs_size: true, needs_conc: true, needs_gender: true, needs_upc: false }];
    const fake = { query: async () => ({ rows: mk() }) };
    vi.mocked(identify).mockClear();
    const first = await preview(fake as never);
    const second = await preview(fake as never);
    expect(vi.mocked(identify)).toHaveBeenCalledTimes(1);
    expect(second).toEqual(first);
    setDeskBrands([]);
    await preview(fake as never);
    expect(vi.mocked(identify)).toHaveBeenCalledTimes(2);
  });
});

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("items fill missing data (real Postgres, rolled back)", () => {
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

  const vendor = async () => (await db.query<{ id: string }>(`INSERT INTO perfume.vendors (name, kind) VALUES ('ZZF Vendor', 'buy') RETURNING id`)).rows[0]!.id;

  const list = async (vendor_id: string) => (await db.query<{ id: string }>(
    `INSERT INTO perfume.price_lists (vendor_id, list_date, file_name, source_kind, rows_read, rows_saved, rows_skipped, price_total_file_cents, price_total_saved_cents, is_current)
     VALUES ($1, current_date, 'zzf.xlsx', 'xlsx', 1, 1, 0, 0, 0, true) RETURNING id`, [vendor_id])).rows[0]!.id;

  const item = async (brand: string, name: string, size: number | null = null, conc = "EDP", gender = "W") => {
    const key = `${brand}|${name}|${size ?? ""}|${conc}|${gender}|`;
    return (await db.query<{ id: string }>(
      `INSERT INTO perfume.items (brand, name, size_ml, conc, gender, identity_key, loose_key, display_name) VALUES ($1, $2, $3, $4, $5, $6, 'x', $7) RETURNING id::text`,
      [brand, name, size, conc, gender, key, `${brand ? brand + " · " : ""}${name}${size != null ? " · " + size + " ml" : ""}`])).rows[0]!.id;
  };

  const matchedLine = async (list_id: string, item_id: string, row_no: number, description: string | null, upc: string | null = null) =>
    db.query(
      `INSERT INTO perfume.price_list_rows (list_id, row_no, raw, description, price_cents, identity_key, loose_key, item_id, match_method, match_status, upc)
       VALUES ($1, $2, '{}', $3, 1000, 'x', 'x', $4, 'key', 'matched', $5)`,
      [list_id, row_no, description, item_id, upc]);

  it("agree → proposed; disagree → conflict; apply writes; collision skipped", async () => {
    const v = await vendor();
    const l = await list(v);

    // === UPC: agree ===
    const agree = await item("ZZFA", "FLOWER");
    await matchedLine(l, agree, 1, "ZZFA FLOWER EDP 100ML", "12300000001");
    await matchedLine(l, agree, 2, "ZZFA FLOWER EDP 100ML", "12300000001");

    // === UPC: disagree ===
    const disagree = await item("ZZFB", "NIGHT");
    await matchedLine(l, disagree, 3, "ZZFB NIGHT EDP 100ML", "12300000002");
    await matchedLine(l, disagree, 4, "ZZFB NIGHT EDP 100ML", "12300000003");

    // === size_ml: apply + writes history ===
    const applyItem = await item("ZZFC", "ROSE");
    await matchedLine(l, applyItem, 5, "ZZFC ROSE EDP 100 ml", null);
    await matchedLine(l, applyItem, 6, "ZZFC ROSE EDP 100 ml", null);

    // === size_ml: collision — ZZFD JASMINE will collide with ZZFD JASMINE 100ml EDP W ===
    const collidee = await item("ZZFD", "JASMINE", 100);     // already has size=100
    const collider = await item("ZZFD", "JASMINE");          // missing size; lines propose 100 → would collide
    await matchedLine(l, collider, 7, "ZZFD JASMINE EDP 100 ml", null);
    void collidee;

    // --- preview: check agree and disagree appear in correct buckets ---
    const p = await preview(db as never);
    const upcField = p.fields.find((f) => f.field === "upc")!;
    const proposed_ids = upcField.proposed.map((r) => r.item_id);
    const conflict_ids = upcField.conflicts.map((r) => r.item_id);
    expect(proposed_ids).toContain(agree);
    expect(conflict_ids).toContain(disagree);
    // agree row: proposed UPC, from_lines = 2 (two matching lines, same UPC)
    const agreeRow = upcField.proposed.find((r) => r.item_id === agree)!;
    expect(agreeRow.proposed).toBe("12300000001");
    expect(agreeRow.from_lines).toBe(2);
    // disagree row: 2 possible values
    const disagreedRow = upcField.conflicts.find((r) => r.item_id === disagree)!;
    expect(disagreedRow.possible.sort()).toEqual(["12300000002", "12300000003"].sort());

    // --- apply UPC to agree item ---
    const applyUpcResult = await applyFillMissing(db as never, U, { field: "upc", item_ids: [agree] });
    expect(applyUpcResult.updated).toBe(1);
    expect(applyUpcResult.already_an_item).toHaveLength(0);
    const upcRow = (await db.query(`SELECT upc FROM perfume.item_upcs WHERE item_id = $1::uuid`, [agree])).rows[0];
    expect(upcRow?.upc).toBe("12300000001");

    // --- apply size_ml to applyItem (lines agree on 100ml) ---
    const sizeField = (await preview(db as never)).fields.find((f) => f.field === "size_ml")!;
    const sizeProposed = sizeField.proposed.find((r) => r.item_id === applyItem);
    expect(sizeProposed?.proposed).toBe(100);

    const r = await applyFillMissing(db as never, U, { field: "size_ml", item_ids: [applyItem] });
    expect(r.updated).toBe(1);
    expect(r.already_an_item).toHaveLength(0);
    const afterSize = (await db.query(`SELECT size_ml::float8 AS size_ml FROM perfume.items WHERE id = $1::uuid`, [applyItem])).rows[0];
    expect(afterSize?.size_ml).toBe(100);
    const eventCount = (await db.query(`SELECT count(*)::int AS n FROM perfume.item_events WHERE item_id = $1::uuid`, [applyItem])).rows[0].n;
    expect(eventCount).toBeGreaterThanOrEqual(1);

    // --- collision: apply size_ml to collider → skipped → already_an_item ---
    const rColl = await applyFillMissing(db as never, U, { field: "size_ml", item_ids: [collider] });
    expect(rColl.updated).toBe(0);
    expect(rColl.already_an_item.map((x) => x.id)).toEqual([collider]);
    // size_ml on collider must still be null
    const colliderSize = (await db.query(`SELECT size_ml FROM perfume.items WHERE id = $1::uuid`, [collider])).rows[0];
    expect(colliderSize?.size_ml).toBeNull();
  });
});
