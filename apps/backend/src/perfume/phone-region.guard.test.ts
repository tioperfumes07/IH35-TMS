import { describe, expect, it } from "vitest";
import { normalizePhoneE164, resolvePhoneRegion, type PhoneVerdict, type PlaceHints } from "./phone-e164.js";

type Vector = [input: string, place: PlaceHints, decision: PhoneVerdict["decision"], region: PhoneVerdict["region"], basis?: RegExp];

describe("PHONE-REGION-180.1", () => {
  // The table of the round brief as amended by 180.1a, with the stored code taken off (bare digits): no country, state or .mx hit is
  // ambiguous and goes to the owner's queue. 180.1e: the same numbers WITH their stored code keep it (STORED_WINS below).
  const brief: Vector[] = [
    ["55 1988 6253", {}, "ambiguous", null],
    ["+52 33 2037 6024", {}, "certain", "MX"],
    ["81 2568 1559", {}, "ambiguous", null],
    ["866 850 9400", {}, "ambiguous", null],
    ["877 374 5477", {}, "ambiguous", null],
    ["954 791 6050", { state: "FL" }, "certain", "US", /state FL/],
    ["917 892 3078", {}, "ambiguous", null],
    ["(956) 725-5557", { state: "TX" }, "certain", "US"],
    ["867 712 3456", {}, "ambiguous", null],
    ["867 712 3456", { city: "Nuevo Laredo" }, "ambiguous", null],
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
    expect(resolvePhoneRegion("954 791 6050", {})).toMatchObject({ decision: "ambiguous", region: null, e164: null });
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

  it("forms with no stored code give one answer, and a stored code that works wins over the place (180.1e)", () => {
    const bare = ["8125681559", "044 81 2568 1559", "01 81 2568 1559"];
    const answer = ({ e164, region, decision }: PhoneVerdict) => ({ e164, region, decision });
    for (const place of [{}, { state: "NL" }, { state: "IN" }]) {
      const verdicts = bare.map((form) => resolvePhoneRegion(form, place));
      for (const verdict of verdicts) expect(answer(verdict)).toEqual(answer(verdicts[0]!));
      for (const form of ["+52 81 2568 1559", "+52 1 81 2568 1559", "00528125681559"]) expect(resolvePhoneRegion(form, place).e164).toBe("+528125681559");
      expect(resolvePhoneRegion("+1 812 568 1559", place).e164).toBe("+18125681559");
    }
    expect(resolvePhoneRegion("8125681559", { state: "NL" }).e164).toBe("+528125681559");
    expect(resolvePhoneRegion("8125681559", { state: "IN" }).e164).toBe("+18125681559");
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

  // 180.1b: the hand table flipped a real New York number to +52 because the company said Mexico.
  it("the company country never flips a stored code the number is valid under", () => {
    expect(normalizePhoneE164("+1 646 555 0123", "Mexico")).toBe("+16465550123");
    expect(normalizePhoneE164("1 646 555 0123", "Mexico")).toBe("+16465550123");
    expect(normalizePhoneE164("+1 866 850 9400", "Mexico")).toBe("+18668509400");
    expect(normalizePhoneE164("+52 81 2568 1559", "USA")).toBe("+528125681559");
    // Trinidad 868 is also Matamoros; the +1 is valid as stored.
    expect(normalizePhoneE164("+1 868 622 1234", "Mexico")).toBe("+18686221234");
  });

  it("a number with no code and no hint is never stamped +1", () => {
    expect(normalizePhoneE164("646 555 0123")).toBeNull();
    expect(normalizePhoneE164("646 555 0123", "Mexico")).toBe("+526465550123");
    expect(normalizePhoneE164("646 555 0123", "USA")).toBe("+16465550123");
    expect(normalizePhoneE164("664 104 1751")).toBe("+526641041751"); // Tijuana, always (owner ruling 16:56 CT)
    expect(normalizePhoneE164("664 104 1751", "Mexico")).toBe("+526641041751");
  });

  // 180.1c: +1 is the whole NANP. Live 180.2 dry run proposed Kirkfreeport (Cayman) and Sintmaarten as Mexican.
  it.each<Vector>([
    // 180.1e: the stored +1 is valid for Cayman / Sint Maarten, so it decides (the territory, never Mexico). Without it: queued.
    ["+1 345 815-7466", {}, "certain", "KY", /^NANP territory KY; stored \+1, valid in that plan \(KY\)/],
    ["+1 (721) 523-3373", {}, "certain", "SX", /^NANP territory SX; stored \+1, valid in that plan \(SX\)/],
    ["345 815-7466", {}, "ambiguous", null, /NANP territory KY and a Mexican LADA/],
    ["(721) 523-3373", {}, "ambiguous", null, /NANP territory SX/],
    ["345 815-7466", { country: "Cayman Islands" }, "certain", "KY", /country Cayman Islands/],
    ["+1 345 815-7466", { country: "Cayman Islands" }, "certain", "KY"],
    ["+1 (721) 523-3373", { country: "SX" }, "certain", "SX"],
    ["+52 664 123 4567", { country: "MX", city: "Tijuana" }, "certain", "MX", /^stored \+52, valid in that plan \(MX\)/],
    ["664 123 4567", { country: "MX", city: "Tijuana" }, "certain", "MX", /^numbering plan$/],
    // Owner ruling 16:56 CT: 664 is Tijuana, always.
    ["664 123 4567", {}, "certain", "MX", /^numbering plan$/],
    ["+1 664 123 4567", {}, "certain", "MX", /^numbering plan$/],
    ["664 123 4567", { country: "Montserrat" }, "certain", "MX"],
    ["+1 787 234 5678", { country: "US", city: "Bayamon" }, "certain", "PR"],
    ["787 234 5678", { country: "US", city: "Bayamon" }, "certain", "PR", /NANP territory PR/],
    ["787 234 5678", { country: "Puerto Rico" }, "certain", "PR"],
    ["+1 809 555 1234", { country: "Dominican Republic" }, "certain", "DO"],
    ["809 555 1234", { country: "Dominican Republic" }, "certain", "DO", /country Dominican Republic/],
    ["+1 809 555 1234", {}, "certain", "DO"],
    ["809 555 1234", {}, "certain", "DO", /not a Mexican number/],
    ["+52 809 555 1234", { country: "República Dominicana" }, "certain", "DO"],
    ["+1 868 622 1234", { country: "TT" }, "certain", "TT"],
    ["+1 868 622 1234", { country: "Trinidad and Tobago" }, "certain", "TT"],
    ["+1 868 622 1234", {}, "certain", "TT", /stored \+1/],
    ["868 622 1234", {}, "ambiguous", null],
    ["+1 345 815-7466", { country: "USA" }, "certain", "KY", /stored \+1/],
    ["345 815-7466", { country: "USA" }, "ambiguous", null],
    ["+1 876 555 1234", { country: "Jamaica" }, "certain", "JM"],
    ["+1 829 555 1234", { country: "Republica Dominicana" }, "certain", "DO"],
  ])("NANP territory: %s %j is %s %s", (input, place, decision, region, basis) => {
    const verdict = resolvePhoneRegion(input, place);
    expect(verdict).toMatchObject({ decision, region });
    if (basis) expect(verdict.basis).toMatch(basis);
    if (decision === "certain") expect(verdict.e164).toBe(`+${region === "MX" ? "52" : "1"}${input.replace(/\D/g, "").slice(-10)}`);
    else expect(verdict.e164).toBeNull();
  });

  it("a territory number is never proposed as Mexican without the record saying Mexico", () => {
    for (const n of ["+1 345 815-7466", "+1 (721) 523-3373", "+1 868 622 1234", "345 815 7466", "721 523 3373", "868 622 1234"]) {
      expect(resolvePhoneRegion(n, {}).region).not.toBe("MX");
      if (n.startsWith("+1")) expect(normalizePhoneE164(n, "Mexico") ?? "").not.toMatch(/^\+52/); // a stored +52 valid as stored is kept, never flipped
    }
  });

  // 180.1d: dialling forms found in the owner's own Mac contacts. They come off before the plan decides, and the basis names each one.
  it.each<[string, PhoneVerdict["decision"], string | null, RegExp, string | null]>([
    ["+5215552173661", "certain", "+525552173661", /^dropped the legacy \+52 1 mobile digit; stored \+52, valid in that plan \(MX\)/, "+525552173661"],
    ["5215552173661", "certain", "+525552173661", /legacy \+52 1 mobile digit/, "+525552173661"],
    ["0115218671301318", "certain", "+528671301318", /^dropped the 011 international dialling prefix; dropped the legacy \+52 1 mobile digit; stored \+52/, "+528671301318"],
    // 867 735 is both Nuevo Laredo and the Northwest Territories; 180.1e: the 52 dialled behind 011 is a stored code that works, so it wins.
    ["011528677350256", "certain", "+528677350256", /^dropped the 011 international dialling prefix; stored \+52, valid in that plan \(MX\)/, "+528677350256"],
    ["011 52 1 (81) 1639 3828", "certain", "+528116393828", /011 international dialling prefix; dropped the legacy \+52 1 mobile digit/, "+528116393828"],
    // Twelve digits are left after the prefixes: 52 and eight. Too short, and said so.
    ["+10115281837821", "malformed", null, /^dropped a \+1 typed in front of 011; dropped the 011 international dialling prefix; not ten national digits$/, null],
    ["00 52 1 55 5217 3661", "certain", "+525552173661", /^dropped the 00 international dialling prefix; dropped the legacy \+52 1 mobile digit/, "+525552173661"],
    ["01 81 2150 3565", "certain", "+528121503565", /^dropped the 01 Mexican long-distance prefix; numbering plan$/, "+528121503565"],
    ["044 55 5217 3661", "certain", "+525552173661", /^dropped the old 044 Mexican mobile prefix; numbering plan$/, "+525552173661"],
    ["045 867 130 1318", "certain", "+528671301318", /^dropped the old 045 Mexican mobile prefix/, "+528671301318"],
    ["72*627237*1", "not_a_number", null, /^Nextel radio ID, not a phone number$/, null],
    ["725-5557", "ambiguous", null, /^7-digit local number with no area code$/, null],
  ])("dialling form %s is %s %s", (input, decision, e164, basis, normalized) => {
    const verdict = resolvePhoneRegion(input, {});
    expect(verdict).toMatchObject({ decision, e164 });
    expect(verdict.basis).toMatch(basis);
    expect(normalizePhoneE164(input)).toBe(normalized);
  });

  it("a 7-digit number stays queued even where Laredo and Nuevo Laredo both fit", () => {
    for (const place of [{}, { state: "TX", city: "Laredo" }, { country: "Mexico", city: "Nuevo Laredo" }]) {
      expect(resolvePhoneRegion("725 5557", place)).toMatchObject({ decision: "ambiguous", e164: null });
    }
  });

  it("too few or too many digits is malformed", () => {
    for (const bad of ["", "n/a", "+52 867 712 34", "+52 55 1988 6253 99"]) {
      expect(resolvePhoneRegion(bad, { country: "Mexico" })).toMatchObject({ decision: "malformed", e164: null });
    }
  });
  // ROUND 180.1e (found by CC-3's 180.7C audit): a stored +1 / +52 the number is valid under WINS over the company's country. Each value
  // is the BEFORE of a wrong 180.2 write, on its own record's country; it must come back exactly as stored.
  it.each<[label: string, before: string, country: string, region: string]>([
    ["BP MC 30470 BPMC Back Porch (81 is Monterrey)", "+528129403793", "US", "MX"],
    ["Perfume Gallery 30206 (623 is Phoenix)", "+16232472276", "Mexico", "US"],
    ["Casamaestri 30056 Alice Alvaro (713 Houston)", "+17137053051", "MX", "US"],
    ["Casamaestri 30056 Alice Alvaro (832 Houston)", "+18326560446", "MX", "US"],
    ["Casamaestri 30056 Samantha Cavazos (832 Houston)", "+1 832 419 7976", "MX", "US"],
    ["Puig Mexico 30185 Enriquez Ibarra Eduardo (786 Miami)", "+17866413075", "MX", "US"],
    ["Coty Inc 30191 Diego Artola-Villanueva (55 Mexico City)", "+525517063963", "US", "MX"],
    ["Vallejo Corp 30671 (442 Queretaro, stored +52)", "+52 442 338 6620", "US", "MX"],
  ])("180.1e stored code wins: %s keeps %s", (_label, before, country, region) => {
    const stored = `+${before.replace(/\D/g, "")}`;
    const verdict = resolvePhoneRegion(before, { country });
    expect(verdict).toMatchObject({ decision: "certain", region, e164: stored });
    expect(verdict.basis).toMatch(/^stored \+(1|52), valid in that plan .*the record's country does not override it$/);
    expect(normalizePhoneE164(before, country)).toBe(stored);
  });
});
