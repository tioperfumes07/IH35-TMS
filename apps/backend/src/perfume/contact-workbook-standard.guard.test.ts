// Guard (owner 12-18-2026 12:46 PM CT): "I want all these requests saved in the repo so all coders work the same manner."
// The TIO contact workbook standard must exist and keep every owner rule it was written with.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const DOC = resolve(__dirname, "../../../../docs/perfume/TIO-CONTACT-WORKBOOK-STANDARD.md");

describe("TIO contact workbook standard (owner law)", () => {
  it("exists", () => { expect(existsSync(DOC)).toBe(true); });
  const text = existsSync(DOC) ? readFileSync(DOC, "utf8") : "";
  it.each([
    "**Vendors**", "**Customers**", "**Review**", "**Removed**",
    "Brands → Distributors → Traders → Exporters",
    "Retail-department store", "Retail-distributor", "Comercializadora",
    "**Customer**", "**Lead**",
    "complete email", "last import date",
    "before the @", "Never invent a company or person name",
    "Seven Star", "Price Shoes", "Coppel", "MB Fragrances", "Grupo Andrea", "Carnes Viba", "Echo",
    "Package deals stay out", "lowest price", "one column per list",
    "bulk-set-type", "deletions are final",
  ])("keeps the rule: %s", (rule) => { expect(text).toContain(rule); });
});
