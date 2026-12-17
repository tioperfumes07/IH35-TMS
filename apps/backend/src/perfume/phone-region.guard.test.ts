import { describe, expect, it } from "vitest";
import { resolvePhoneRegion, type PhoneVerdict, type PlaceHints } from "./phone-region.service.js";

type Vector = [input: string, place: PlaceHints, decision: PhoneVerdict["decision"], region: PhoneVerdict["region"], basis?: RegExp];

describe("PHONE-REGION-180.1", () => {
  // The table of the round brief as amended by 180.1a: no country, state or .mx hit is ambiguous and goes to the owner's queue.
  const brief: Vector[] = [
    ["+52 55 1988 6253", {}, "ambiguous", null],
    ["+52 33 2037 6024", {}, "certain", "MX"],
    ["+52 81 2568 1559", {}, "ambiguous", null],
    ["+1 866 850 9400", {}, "ambiguous", null],
    ["+1 877 374 5477", {}, "ambiguous", null],
    ["+52 954 791 6050", { state: "FL" }, "certain", "US", /state FL/],
    ["+52 917 892 3078", {}, "ambiguous", null],
    ["(956) 725-5557", { state: "TX" }, "certain", "US"],
    ["+52 867 712 3456", {}, "ambiguous", null],
    ["+1 867 712 3456", { city: "Nuevo Laredo" }, "ambiguous", null],
    ["+1 234", {}, "malformed", null],
    ["+91 98765 43210", {}, "certain", "IN", /^stored country code, not a handset default$/],
    ["+44 20 7946 0958", {}, "certain", "GB", /^stored country code, not a handset default$/],
    ["+971 4 331 2345", {}, "certain", "AE", /^stored country code, not a handset default$/],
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
    ["55 1988 6253", { state: "CDMX" }, "certain", "MX", /state CDMX/],
    ["867 712 3456", { state: "Tamaulipas" }, "certain", "MX", /state Tamaulipas/],
    ["81 2568 1559", { city: "Monterrey" }, "ambiguous", null],
    ["81 2568 1559", { website: "https://www.tienda.com.mx/contacto" }, "certain", "MX", /website www\.tienda\.com\.mx/],
    ["81 2568 1559", { website: "https://tienda.com/mx" }, "ambiguous", null],
    ["866 850 9400", { state: "NY" }, "certain", "US", /state NY/],
    ["(956) 725-5557", { country: "Mexico" }, "certain", "US", /^numbering plan$/],
  ])("place: %s %j is %s %s", (input, place, decision, region, basis) => {
    const verdict = resolvePhoneRegion(input, place);
    expect(verdict).toMatchObject({ decision, region });
    if (basis) expect(verdict.basis).toMatch(basis);
  });

  it("the stored country code never matters, and the national digits never change", () => {
    const forms = ["8125681559", "+52 81 2568 1559", "+52 1 81 2568 1559", "+1 812 568 1559", "00528125681559", "044 81 2568 1559"];
    for (const place of [{}, { state: "NL" }, { state: "IN" }]) {
      const verdicts = forms.map((form) => resolvePhoneRegion(form, place));
      for (const verdict of verdicts) expect(verdict).toEqual(verdicts[0]);
    }
    expect(resolvePhoneRegion(forms[3]!, { state: "NL" }).e164).toBe("+528125681559");
    expect(resolvePhoneRegion(forms[1]!, { state: "IN" }).e164).toBe("+18125681559");
  });

  it("a stored code other than 1 or 52 is trusted, and never re-read as MX or US", () => {
    const hints: PlaceHints[] = [{}, { country: "Mexico" }, { country: "USA", state: "TX" }, { website: "x.com.mx" }];
    for (const place of hints) {
      expect(resolvePhoneRegion("+91 98765 43210", place)).toMatchObject({ region: "IN", e164: "+919876543210" });
      expect(resolvePhoneRegion("0044 20 7946 0958", place)).toMatchObject({ region: "GB", e164: "+442079460958" });
      // Ten digits after the +, and 656 is also Ciudad Juarez.
      expect(resolvePhoneRegion("+65 6561 2345", place)).toMatchObject({ region: "SG", e164: "+6565612345" });
      // 867 is Nuevo Laredo, but +86 is China's code and the number is not valid there.
      expect(resolvePhoneRegion("+8677123456", place)).toMatchObject({ decision: "malformed", region: null, e164: null });
    }
  });

  it("too few or too many digits is malformed", () => {
    for (const bad of ["", "n/a", "+52 867 712 34", "712 3456", "+52 55 1988 6253 99"]) {
      expect(resolvePhoneRegion(bad, { country: "Mexico" })).toMatchObject({ decision: "malformed", e164: null });
    }
  });
});
