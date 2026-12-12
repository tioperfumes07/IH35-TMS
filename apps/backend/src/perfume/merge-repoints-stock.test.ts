// L.128 guard: the ONE merge writer moves HK stock, sales periods and invoiced sales to the surviving item.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = readFileSync(fileURLToPath(new URL("./items.service.ts", import.meta.url)), "utf8");
const body = src.slice(src.indexOf("export async function mergeItemInto"), src.indexOf("UPDATE perfume.items SET merged_into_id = $2"));

describe("mergeItemInto repoints stock and sales (L.128)", () => {
  for (const t of ["inventory_snapshot_lines", "item_sales_periods", "hk_sales_lines", "price_list_rows", "item_aliases"]) {
    it(`moves perfume.${t}`, () => {
      expect(body).toContain(`UPDATE perfume.${t} SET item_id = $2 WHERE item_id = $1`);
    });
  }
});
