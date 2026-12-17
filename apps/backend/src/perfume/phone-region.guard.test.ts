import { describe, expect, it } from "vitest";
import { resolvePhoneRegion, type PhoneVerdict, type PlaceHints } from "./phone-region.service.js";

type Vector = [input: string, place: PlaceHints, decision: PhoneVerdict["decision"], region: PhoneVerdict["region"], basis?: RegExp];

describe("PHONE-REGION-180.1", () => {
  // The table of the round brief, unchanged.
  const brief: Vector[] = [
    ["+52 55 1988 6253", {}, "certain", "MX"],
    ["+52 33 2037 6024", {}, "certain", "MX"],
    ["+52 81 2568 1559", {}, "certain", "MX"],
    ["+1 866 850 9400", {}, "certain", "US"],
    ["+1 877 374 5477", {}, "certain", "US"],
    ["+52 954 791 6050", { state: "FL" }, "certain", "US", /state FL/],
    ["+52 917 892 3078", {}, "certain", "US"],
    ["(956) 725-5557", { state: "TX" }, "certain", "US"],
    ["+52 867 712 3456", {}, "certain", "MX"],
    ["+1 867 712 3456", { city: "Nuevo Laredo" }, "certain", "MX", /city Nuevo Laredo/],
    ["+1 234", {}, "malformed", null],
  ];
  it.each(brief)("brief: %s %j is %s %s", (input, place, decision, region, basis) => {
    const verdict = resolvePhoneRegion(input, place);
    expect(verdict).toMatchObject({ decision, region });
    if (basis) expect(verdict.basis).toMatch(basis);
  });

  it("valid in two plans with no hint is ambiguous, never a guess", () => {
    expect(resolvePhoneRegion("+52 954 791 6050", {})).toMatchObject({ decision: "ambiguous", region: null, e164: null });
  });

  it.each<Vector>([
    ["55 1988 6253", { country: "México" }, "certain", "MX", /country México/],
    ["55 1988 6253", { country: "USA", state: "Jalisco" }, "certain", "US", /country USA/],
    ["81 2568 1559", { state: "N.L." }, "certain", "MX", /state N\.L\./],
    ["81 2568 1559", { city: "Monterrey, NL" }, "certain", "MX", /city Monterrey/],
    ["81 2568 1559", { website: "https://www.tienda.com.mx/contacto" }, "certain", "MX", /website www\.tienda\.com\.mx/],
    ["81 2568 1559", { website: "https://tienda.com/mx" }, "ambiguous", null],
    ["81 2568 1559", { city: "Laredo" }, "ambiguous", null],
    ["866 850 9400", { state: "NY" }, "certain", "US", /state NY/],
    ["(956) 725-5557", { country: "Mexico" }, "certain", "US", /^numbering plan$/],
  ])("place: %s %j is %s %s", (input, place, decision, region, basis) => {
    const verdict = resolvePhoneRegion(input, place);
    expect(verdict).toMatchObject({ decision, region });
    if (basis) expect(verdict.basis).toMatch(basis);
  });

  it("the stored country code never matters, and the national digits never change", () => {
    const forms = ["8125681559", "+52 81 2568 1559", "+52 1 81 2568 1559", "+1 812 568 1559", "00528125681559", "044 81 2568 1559", "+8125681559"];
    for (const place of [{}, { state: "NL" }, { state: "IN" }]) {
      const verdicts = forms.map((form) => resolvePhoneRegion(form, place));
      for (const verdict of verdicts) expect(verdict).toEqual(verdicts[0]);
    }
    expect(resolvePhoneRegion(forms[3]!, { state: "NL" }).e164).toBe("+528125681559");
    expect(resolvePhoneRegion(forms[1]!, { state: "IN" }).e164).toBe("+18125681559");
  });

  it("a real foreign number is never read as Mexican or American", () => {
    for (const foreign of ["+91 98765 43210", "+44 20 7946 0958", "+971 50 123 4567"]) {
      expect(resolvePhoneRegion(foreign, { country: "Mexico" })).toMatchObject({ region: null, e164: null });
    }
    expect(resolvePhoneRegion("+65 6561 2345", { country: "Mexico" })).toMatchObject({ region: null, e164: null });
  });

  it("too few or too many digits is malformed", () => {
    for (const bad of ["", "n/a", "+52 867 712 34", "712 3456", "+52 55 1988 6253 99"]) {
      expect(resolvePhoneRegion(bad, { country: "Mexico" })).toMatchObject({ decision: "malformed", e164: null });
    }
  });
});
