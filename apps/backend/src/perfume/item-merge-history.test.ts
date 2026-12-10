/**
 * L.60.4 — Items › Merge history (LEAD 2026-11-29 14:30 CT).
 * listItemMergeHistory returns canonical rows for 'line_linked + merged_into_item_id' (merge events)
 * and 'split + split_from_item_id' (split events). Pure unit test — mock pg client, no real DB needed.
 */
import { describe, expect, it } from "vitest";
import { listItemMergeHistory } from "./items.service.js";

type MockRow = Record<string, unknown>;

function mockClient(rows: MockRow[]) {
  return { query: async () => ({ rows }) } as never;
}

const MERGE_ROW: MockRow = {
  id: "aaaaaaaa-0000-0000-0000-000000000001",
  event_type: "merged",
  from_item_id: "bbbbbbbb-0000-0000-0000-000000000001",
  from_item_name: "LATTAFA Ramz Gold EDP 100 ml",
  into_item_id: "cccccccc-0000-0000-0000-000000000001",
  into_item_name: "LATTAFA Ramz Gold EDP 100 ml (HK)",
  lines_moved: 7,
  cost_carried: true,
  created_at: "2026-11-29T13:00:00.000Z",
  by_name: "Jorge Infante",
};

const SPLIT_ROW: MockRow = {
  id: "aaaaaaaa-0000-0000-0000-000000000002",
  event_type: "split",
  from_item_id: "dddddddd-0000-0000-0000-000000000001",
  from_item_name: "YSL Y Refill EDP 100 ml",
  into_item_id: "eeeeeeee-0000-0000-0000-000000000001",
  into_item_name: "YSL Y EDP 100 ml",
  lines_moved: 3,
  cost_carried: false,
  created_at: "2026-11-29T14:00:00.000Z",
  by_name: null,
};

describe("listItemMergeHistory", () => {
  it("returns both merged and split rows with correct shape", async () => {
    const c = mockClient([SPLIT_ROW, MERGE_ROW]);
    const result = await listItemMergeHistory(c);
    expect(result.rows).toHaveLength(2);
  });

  it("merge row has event_type=merged with from/into names and lines_moved", async () => {
    const c = mockClient([MERGE_ROW]);
    const { rows } = await listItemMergeHistory(c);
    const r = rows[0]!;
    expect(r.event_type).toBe("merged");
    expect(r.from_item_name).toBe("LATTAFA Ramz Gold EDP 100 ml");
    expect(r.into_item_name).toBe("LATTAFA Ramz Gold EDP 100 ml (HK)");
    expect(r.lines_moved).toBe(7);
    expect(r.cost_carried).toBe(true);
    expect(r.by_name).toBe("Jorge Infante");
  });

  it("split row has event_type=split with correct from/into and null by_name", async () => {
    const c = mockClient([SPLIT_ROW]);
    const { rows } = await listItemMergeHistory(c);
    const r = rows[0]!;
    expect(r.event_type).toBe("split");
    expect(r.from_item_name).toBe("YSL Y Refill EDP 100 ml");
    expect(r.into_item_name).toBe("YSL Y EDP 100 ml");
    expect(r.lines_moved).toBe(3);
    expect(r.cost_carried).toBe(false);
    expect(r.by_name).toBeNull();
  });

  it("returns empty rows array when no events exist", async () => {
    const c = mockClient([]);
    const result = await listItemMergeHistory(c);
    expect(result.rows).toHaveLength(0);
    expect(result).toEqual({ rows: [] });
  });

  it("SQL query filters on correct kinds and detail keys", async () => {
    let capturedSql = "";
    const c = { query: async (sql: string) => { capturedSql = sql; return { rows: [] }; } } as never;
    await listItemMergeHistory(c);
    expect(capturedSql).toContain("merged_into_item_id");
    expect(capturedSql).toContain("split_from_item_id");
    expect(capturedSql).toContain("line_linked");
    expect(capturedSql).toContain("split");
    expect(capturedSql).toContain("LIMIT 2000");
  });
});
