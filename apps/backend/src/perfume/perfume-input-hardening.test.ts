/**
 * LEAD 2026-11-30 — CodeQL warnings on perfume / ScentsX code, fixed at source. Each test fails on the old code.
 */
import { describe, expect, it } from "vitest";
import { parseRecipients } from "./mail/send.js";
import { downloadLinksOf } from "./mail/links.js";
import { addItem, emptyIndex } from "./matching.js";

describe("perfume input hardening", () => {
  it("recipients: 'Name <a@b.com>' still parses; a long run of '<' is handled in linear time (was polynomial ReDoS)", () => {
    expect(parseRecipients("Ana Lopez <Ana@Shop.com>; bob@x.com").emails).toEqual(["ana@shop.com", "bob@x.com"]);
    const evil = "<".repeat(50_000) + "=".repeat(50_000);
    const t0 = Date.now();
    const r = parseRecipients(evil);
    expect(Date.now() - t0).toBeLessThan(500);
    expect(r.emails).toEqual([]);
  });

  it("mail links: a literal &amp;lt; in a link label stays '&lt;' text — decoded once, never twice into '<'", () => {
    const html = `<a href="https://lists.example.com/list.xlsx">Price list &amp;lt;Nov&amp;gt; xlsx</a>`;
    const links = downloadLinksOf(html);
    expect(links).toHaveLength(1);
    expect(links[0]!.label).toBe("Price list &lt;Nov&gt; xlsx");
  });

  it("matching: a vendor file brand named __proto__ never touches Object.prototype", () => {
    const ix = emptyIndex();
    addItem(ix, { id: "i1", brand: "__proto__", identityKey: "__proto__|X|100|EDP|M|", looseKey: "x", upcs: [] } as never);
    expect(({} as Record<string, unknown>).__proto__ === Object.prototype).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(ix.brandAliases, "__proto__")).toBe(false);
    expect(Object.getPrototypeOf(ix.brandAliases)).toBe(Object.prototype);
    addItem(ix, { id: "i2", brand: "ZZBRAND", identityKey: "ZZBRAND|Y|100|EDP|M|", looseKey: "y", upcs: [] } as never);
    expect(ix.brandAliases.ZZBRAND).toBe("ZZBRAND");
  });
});
