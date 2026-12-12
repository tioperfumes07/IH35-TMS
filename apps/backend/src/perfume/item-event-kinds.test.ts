import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const src = readFileSync(fileURLToPath(new URL("./items.service.ts", import.meta.url)), "utf8");
// L.150b: production constraint item_events_kind_check (read 12-12 19:45 UTC). A kind outside it is a 500 that rolls back the owner's action.
const ALLOWED = ["edited","tio_code","upc_added","upc_moved_in","upc_moved_out","hk_code_added","hk_code_moved_in","hk_code_moved_out",
  "line_linked","codes_filled","attributes","created","family","price_override","split","tester_pct_override"];

describe("L.150b every item event kind in items.service is allowed by item_events_kind_check", () => {
  it("no unknown kinds", () => {
    const used = [...src.matchAll(/event\(c,\s*[^,]+,\s*[^,]+,\s*"([a-z_]+)"/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(5);
    expect(used.filter((k) => !ALLOWED.includes(k))).toEqual([]);
  });
});
