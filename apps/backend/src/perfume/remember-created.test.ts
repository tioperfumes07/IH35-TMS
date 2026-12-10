import { describe, expect, it } from "vitest";
import { rememberVendorLinks } from "./desk.service.js";

/** L.86 (Lead 12-10): a line whose item the engine created from that very line teaches its vendor CODE and WORDS (so the
 *  next import of the list links it instead of creating it again); barcodes stay owner M7 (upc / confirmed / key only). */
describe("rememberVendorLinks — what each link method teaches", () => {
  it("codes and words learn from new_item links; UPCs never do", async () => {
    const sql: string[] = [];
    const fake = { query: async (q: string) => { sql.push(q); return { rowCount: 0, rows: [] }; } } as never;
    await rememberVendorLinks(fake);
    const [upc, codes, words] = sql;
    expect(upc).toContain("IN ('upc', 'confirmed', 'key')");
    expect(upc).not.toContain("new_item");
    expect(codes).toContain("'new_item'");
    expect(words).toContain("'new_item'");
  });
});
