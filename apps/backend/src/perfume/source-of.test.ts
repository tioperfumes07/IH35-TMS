// L.160 (owner 12-12-2026 15:20 CT): "Cel contacts" only when the contact came from his phone books — an enrichment step is never a source.
import { describe, expect, it } from "vitest";
import { SOURCE_OF } from "./leaked-emails.service.js";
import { NOT_A_SOURCE_HOWS } from "./how-started.js";

describe("L.160 where a contact came from", () => {
  it("Phone E.164 repair and Contact info lookup are never a source; Email signature still is", () => {
    expect(NOT_A_SOURCE_HOWS).toContain("Phone E.164 repair");
    expect(NOT_A_SOURCE_HOWS).toContain("Contact info lookup");
    expect(NOT_A_SOURCE_HOWS).not.toContain("Email signature");
    expect(SOURCE_OF.indexOf("Phone E.164 repair")).toBeGreaterThan(-1);
    expect(SOURCE_OF.indexOf("Phone E.164 repair")).toBeLessThan(SOURCE_OF.indexOf("'Phone'"));
    expect(SOURCE_OF).toContain("'LinkedIn'");
  });
});
