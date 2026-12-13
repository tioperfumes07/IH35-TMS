// L.152 (owner 12-12-2026 14:11 CT): the Sort contacts suggestions — every rule the owner named, pinned.
import { describe, expect, it } from "vitest";
import { mergedRole, companyOwnKey, companyTitle, emailNamesCompany, splitTradeWords, countryOf, localArea, sameNameScore, sortApplySchema, suggestFor, type SortCtx } from "./sort-contacts.service.js";

const ctx: SortCtx = { companies: [
  { id: "c-broadway", name: "Broadway Perfumes", domain: "broadwayperfumes.com", role: "vendor" },
  { id: "c-esp", name: "La Esperanza", domain: null, role: "vendor" },
  { id: "c-bs", name: "B&S Global", domain: "bs-htg.com", role: "vendor" },
  { id: "c-angies", name: "1Angie's Import", domain: null, role: "both" },
  { id: "c-six-ae", name: "Six Scents Perfume General Trading L.L.C.", domain: "sixscents.ae", role: "vendor" },
  { id: "c-six-ny", name: "Six Scents Parfums Inc NY", domain: null, role: "vendor" },
  { id: "c-frp1", name: "French Perfumes Int'l Inc.", domain: null, role: "vendor" },
  { id: "c-frp2", name: "French Perfumes International Inc.", domain: null, role: "vendor" },
] };
const row = (x: Partial<Parameters<typeof suggestFor>[0]>) => ({ kind: "phone_card" as const, name: null, email: null, phones: [], company: null, company_id: null, role: null, ...x });

describe("L.152 sort suggestions", () => {
  it("transport and helper words go to Not relevant", () => {
    for (const name of ["Juan Chofer", "Operador Luis", "Taxi Centro", "Trafix Tech", "Traffic Mex", "Ayuda Casa", "Contador Martin", "Transportes del Norte", "Gruas Arle"]) {
      expect(suggestFor(row({ name, phones: ["+52 81 1111 2222"] }), ctx).kind, name).toBe("not_relevant");
    }
  });
  it("IH / IH35 contacts are trucking", () => expect(suggestFor(row({ name: "IH35 Mike shop" }), ctx).kind).toBe("not_relevant"));
  it("a perfume sign beats the junk words", () => expect(suggestFor(row({ name: "Border Freight Perfumes" }), ctx).kind).not.toBe("not_relevant"));
  it("Laredo / San Antonio / Nuevo Laredo numbers with nothing perfume go out", () => {
    expect(suggestFor(row({ name: "Pepe", phones: ["+1 (956) 555-1212"] }), ctx)).toMatchObject({ kind: "not_relevant" });
    expect(suggestFor(row({ name: "Ana", phones: ["+52 867 123 4567"] }), ctx)).toMatchObject({ kind: "not_relevant" });
    expect(suggestFor(row({ name: "Lamba", phones: ["+1 (956) 555-1212"] }), ctx).kind).not.toBe("not_relevant");
    // L.152b: "Cliente" in the name says customer (live 12-12: "Can Sup Cliente Francisco Salazar", 867)
    expect(suggestFor(row({ name: "Can Sup Cliente Francisco Salazar", phones: ["+52 867 172 1379"] }), ctx).kind).not.toBe("not_relevant");
    // a real company on the record keeps it (Walgreens from Research)
    expect(suggestFor(row({ kind: "person", company: "Walgreens", company_id: "w", phones: ["+12106627764"] }), ctx).kind).toBe("company");
  });
  it("Bobby / Sanjeev → Broadway, Vikram → La Esperanza", () => {
    expect(suggestFor(row({ name: "Bobby Perfumero Centro" }), ctx)).toMatchObject({ kind: "company", company_id: "c-broadway" });
    expect(suggestFor(row({ name: "Sanjeev" }), ctx)).toMatchObject({ kind: "company", company_id: "c-broadway" });
    expect(suggestFor(row({ name: "Vikram" }), ctx)).toMatchObject({ kind: "company", company_id: "c-esp" });
  });
  it("a business email finds its company by domain; a personal one is an individual", () => {
    expect(suggestFor(row({ kind: "person", name: "Amine", email: "asomrani@bs-htg.com" }), ctx)).toMatchObject({ kind: "company", company_id: "c-bs" });
    expect(suggestFor(row({ kind: "person", name: "Gerardo Rangel", email: "mary.lore@live.com.mx", company: "Gerardo Rangel" }), ctx)).toMatchObject({ kind: "individual" });
    expect(suggestFor(row({ kind: "person", name: "Joe", email: "joe@scentcity.com" }), ctx)).toMatchObject({ kind: "company", company_id: null, company_name: "Scentcity" });
  });
  it("L.152e Mohan Tewani, UDF (Universo de Fragancias) and Tony Worldwide are perfume (owner 14:32 CT)", () => {
    expect(suggestFor(row({ name: "Mohan Tewani", phones: ["+1 (956) 555-0000"] }), ctx).kind).not.toBe("not_relevant");
    expect(suggestFor(row({ name: "Udf-Jimmy-Licores", phones: ["+52 55 1080 5776"] }), ctx).kind).not.toBe("not_relevant");
    expect(suggestFor(row({ name: "Tony Worldwidw", phones: ["+1 (956) 555-0001"] }), ctx).kind).not.toBe("not_relevant");
  });
  it("country: the company's, else the phone's code", () => {
    expect(countryOf("MX", [])).toBe("Mexico");
    expect(countryOf(null, ["+52 81 1111 2222"])).toBe("Mexico");
    expect(countryOf("Not verified", ["+971 50 155 5888"])).toBe("UAE");
    expect(countryOf(null, ["+1 (305) 555-0000"])).toBe("United States");
    expect(countryOf(null, [])).toBeNull();
    // L.178: no country code → no guess (811-777-1662 is Monterrey, 956 is Laredo — 10 digits alone cannot tell)
    expect(countryOf(null, ["811-777-1662"])).toBeNull();
    expect(countryOf(null, ["(956) 744-2853"])).toBeNull();
  });
  it("L.159 same person in the phone book: Gerardo R / Sr Rangel / Gera Rangel match Gerardo Rangel; another Gerardo does not", () => {
    expect(sameNameScore("Gerardo Rangel", "Gerardo R")).toBe(0.8);
    expect(sameNameScore("Gerardo Rangel", "Sr Rangel", "Sr Rangel")).toBe(0.7);
    expect(sameNameScore("Gerardo Rangel", "Gera Rangel")).toBe(0.9);
    expect(sameNameScore("Gerardo Rangel", "Gerardo Rangel")).toBe(1);
    expect(sameNameScore("Gerardo Rangel", "Gerardo Faz")).toBe(0);
    expect(sameNameScore("Gerardo Rangel", "Gerardo")).toBe(0);
    expect(sameNameScore("Gerardo Rangel", "Pedro Rangel")).toBe(0);
  });
  it("local area codes", () => {
    expect(localArea("+1 (210) 555-0000")).toBe("San Antonio (210)");
    expect(localArea("+52 1 867 555 0000")).toBe("Nuevo Laredo (867)");
    expect(localArea("+1 (305) 555-0000")).toBeNull();
  });
  it("106.3(a) free-mail local part naming a company → suggest that company", () => {
    // Angel Torres: angiesimportpr@gmail.com → "angiesimport" in local part → 1Angie's Import
    expect(suggestFor(row({ kind: "person", name: "Angel Torres", email: "angiesimportpr@gmail.com" }), ctx))
      .toMatchObject({ kind: "company", company_id: "c-angies", reason: "the email names the company" });
    // A local part shorter than 6 chars should not match
    expect(suggestFor(row({ kind: "person", name: "Rob", email: "rob@gmail.com" }), ctx))
      .toMatchObject({ kind: "individual" });
  });
  it("106.3(b) company with same-core-name twin → possible_duplicate on the suggestion", () => {
    // sixscents.ae domain → matches c-six-ae; c-six-ny shares coreName → should flag possible_duplicate
    expect(suggestFor(row({ kind: "person", name: "Anil", email: "anil@sixscents.ae" }), ctx))
      .toMatchObject({ kind: "company", company_id: "c-six-ae", possible_duplicate: { company_id: "c-six-ny" } });
    // Angel Torres → 1Angie's Import; no twin so no possible_duplicate
    const r = suggestFor(row({ kind: "person", name: "Angel Torres", email: "angiesimportpr@gmail.com" }), ctx);
    expect(r.kind).toBe("company"); if (r.kind === "company") expect(r.possible_duplicate).toBeUndefined();
  });
  it("L.107.2 — free-mail local part names a known company via 6-char substring (robustness)", () => {
    // "angiesimportpr" ⊃ "angies" ∈ "1angiesimport" → matches 1Angie's Import (107.2 fallback when 106.3 coreName misses)
    expect(suggestFor(row({ kind: "person", name: "Angel Torres", email: "angiesimportpr@gmail.com" }), ctx))
      .toMatchObject({ kind: "company", company_id: "c-angies" });
    // Bobby → KNOWN rule (Broadway) fires before free-mail check
    expect(suggestFor(row({ kind: "person", name: "Bobby", email: "bobby@gmail.com" }), ctx))
      .toMatchObject({ kind: "company", company_id: "c-broadway" });
    // Personal email with no company match → individual
    expect(suggestFor(row({ kind: "person", name: "Amy C", email: "amyc123@gmail.com" }), ctx))
      .toMatchObject({ kind: "individual" });
  });
  it("approve needs exactly one target", () => {
    const items = [{ kind: "phone_card", id: "00000000-0000-4000-8000-000000000001" }];
    expect(sortApplySchema.safeParse({ action: "approve", items, role: "customer" }).success).toBe(false);
    expect(sortApplySchema.safeParse({ action: "approve", items, role: "customer", individual: true }).success).toBe(true);
    expect(sortApplySchema.safeParse({ action: "approve", items, role: "vendor", person_id: "00000000-0000-4000-8000-000000000002" }).success).toBe(true);
    expect(sortApplySchema.safeParse({ action: "approve", items, role: "both", new_company: "X", individual: true }).success).toBe(false);
    // L.156: a new contact person goes with a company, never alone
    expect(sortApplySchema.safeParse({ action: "approve", items, role: "customer", company_id: "00000000-0000-4000-8000-000000000003", person_name: "Contabilidad" }).success).toBe(true);
    expect(sortApplySchema.safeParse({ action: "approve", items, role: "customer", individual: true, person_name: "X" }).success).toBe(false);
  });
  it("L.163 — generic trade words never name a company (live 12-12: 90 addresses went to 99Perfume)", () => {
    const cos = [{ id: "p99", name: "99Perfume" }, { id: "fr", name: "Fragrance" }, { id: "tk", name: "Tokyo Central Trading" },
      { id: "an", name: "1Angie's Import" }, { id: "be", name: "Beauty 35, Inc." }, { id: "ab", name: "Abelardo Broche" },
      { id: "pg", name: "Perfu Group" }];
    expect(companyOwnKey("99Perfume")).toBe("");
    // L.163.1 — "Perfu Group" gets an empty key (perfu = truncated generic), never matches perfume* emails
    expect(companyOwnKey("Perfu Group")).toBe("");
    expect(companyOwnKey("1Angie's Import")).toBe("angies");
    expect(emailNamesCompany("alexperfumesinc", cos)).toBeNull();
    expect(emailNamesCompany("abperfume", cos)).toBeNull();
    expect(emailNamesCompany("dlperfumes", cos)).toBeNull();
    expect(emailNamesCompany("azizafragrance", cos)).toBeNull();
    expect(emailNamesCompany("orientaltrader", cos)).toBeNull();
    expect(emailNamesCompany("beautymaximas", cos)).toBeNull();
    expect(emailNamesCompany("abroche44", cos)).toBeNull();
    expect(emailNamesCompany("angiesimportpr", cos)?.id).toBe("an");
    // L.174 live 12-12: a company key inside a longer word never matches
    const more = [...cos, { id: "ps", name: "Perfume Smart, Inc." }, { id: "bl", name: "Blanc" }, { id: "rb", name: "Royal Beauty Supply" }, { id: "az", name: "1Aziza Fragrance" }];
    expect(emailNamesCompany("borismartinez71", more)).toBeNull();
    expect(emailNamesCompany("smarty2953", more)).toBeNull();
    expect(emailNamesCompany("blanca.perfumeria", more)).toBeNull();
    expect(emailNamesCompany("corinne.blanche", more)).toBeNull();
    expect(emailNamesCompany("royalfashions", more)).toBeNull();
    expect(emailNamesCompany("azizafragrance", more)?.id).toBe("az");
    // L.173: own key "perfu" never matches inside "perfume"
    expect(emailNamesCompany("perfumehut21", [...cos, { id: "pg", name: "Perfu Group" }])).toBeNull();
    // two different companies fit → no guess
    expect(emailNamesCompany("angiestokyocentral", cos)).toBeNull();
  });
  it("L.175 — trade words must agree; a common own word needs a shared trade word (live 12-12 hand-check)", () => {
    const cos = [{ id: "sf", name: "Scents Forever" }, { id: "pt", name: "Prime Trading International" }, { id: "up", name: "United Perfumes" },
      { id: "mp", name: "Miami Perfume" }, { id: "pp", name: "Prince Parfums" }, { id: "nb", name: "Niche Brands Intl" }, { id: "qb", name: "Queen Beauty Supply" },
      { id: "cf", name: "Crescent Fragrances" }, { id: "td", name: "Tridel Perfumes" }, { id: "pa", name: "Paris Perfumes Inc." }, { id: "sb", name: "Saturn Beauty" }];
    expect(emailNamesCompany("perfumeforever", cos)).toBeNull();
    expect(emailNamesCompany("primefragrances", cos)).toBeNull();
    expect(emailNamesCompany("unitedwholesale180", cos)).toBeNull();
    expect(emailNamesCompany("vipsimportsmiami", cos)).toBeNull();
    expect(emailNamesCompany("princesa2859", cos)).toBeNull();
    expect(emailNamesCompany("scentbar.niche", cos)).toBeNull();
    expect(emailNamesCompany("perfumesqueen1", cos)).toBeNull();
    // still found
    expect(emailNamesCompany("crescentfragrances", cos)?.id).toBe("cf");
    expect(emailNamesCompany("tridelperfumes", cos)?.id).toBe("td");
    expect(emailNamesCompany("paris1perfumeoutlet", cos)?.id).toBe("pa");
    expect(emailNamesCompany("saturnbeautygroupllc", cos)?.id).toBe("sb");
  });
  it("L.171 a free-mail address made of a business name suggests that NEW company", () => {
    expect(splitTradeWords("abperfume")).toBe("ab perfume");
    expect(companyTitle(splitTradeWords("perfumeriamajed"))).toBe("Perfumeria Majed");
    expect(companyTitle(splitTradeWords("karishmaimportacionesltda"))).toBe("Karishma Importaciones Ltda");
    // live 12-12: "Perfumes Ource Inc", "Italian Import ER", "Aandpcompany Inc"
    expect(companyTitle(splitTradeWords("perfumesourceinc"))).toBe("Perfume Source Inc");
    expect(companyTitle(splitTradeWords("italian_importer"))).toBe("Italian Importer");
    expect(companyTitle(splitTradeWords("aandpcompanyinc"))).toBe("Aandp Company Inc");
    expect(suggestFor(row({ kind: "person", name: "Amit Chawla", email: "maperfumesinc@gmail.com" }), ctx))
      .toMatchObject({ kind: "company", company_id: null, company_name: "MA Perfumes Inc" });
    expect(suggestFor(row({ kind: "person", name: null, email: "amgperfumes@aol.com" }), ctx))
      .toMatchObject({ kind: "company", company_name: "AMG Perfumes" });
    // a personal address stays a person
    expect(suggestFor(row({ kind: "person", name: "Maria Lopez", email: "maria.lopez1985@gmail.com" }), ctx)).toMatchObject({ kind: "individual" });
    // a trade word alone is not a company
    expect(suggestFor(row({ kind: "person", name: "X Y", email: "perfumes2010@yahoo.com" }), ctx)).toMatchObject({ kind: "individual" });
  });
  it("L.176 — sorting a contact into an approved company never narrows its role", () => {
    expect(mergedRole("both", true, "vendor")).toBe("both");
    expect(mergedRole("customer", true, "vendor")).toBe("both");
    expect(mergedRole("vendor", true, "customer")).toBe("both");
    expect(mergedRole("vendor", true, "vendor")).toBe("vendor");
    // a lead (not approved yet) takes the picked role
    expect(mergedRole("customer", false, "vendor")).toBe("vendor");
    expect(mergedRole(null, true, "customer")).toBe("customer");
  });
});

describe("L.179 Trader role on Sort contacts", () => {
  it("approve accepts a customer type (Trader) and keeps the role customer", async () => {
    const { sortApplySchema } = await import("./sort-contacts.service.js");
    const id = "00000000-0000-4000-8000-00000000000a";
    const ok = sortApplySchema.safeParse({ action: "approve", items: [{ kind: "person", id }], role: "customer", customer_type: "Trader", individual: true });
    expect(ok.success).toBe(true);
    expect(ok.success && ok.data.action === "approve" ? ok.data.customer_type : null).toBe("Trader");
    expect(sortApplySchema.safeParse({ action: "approve", items: [{ kind: "person", id }], role: "trader", individual: true }).success).toBe(false);
  });
});

describe("L.180 NJ / NY / FL / CA cel contacts are suggested as vendors (by area code, never by name)", () => {
  it("reads the state from the saved number", async () => {
    const { vendorStateOf } = await import("./sort-contacts.service.js");
    expect(vendorStateOf(["(908) 561-2400"])).toBe("New Jersey");
    expect(vendorStateOf(["+1 305 555 0100"])).toBe("Florida");
    expect(vendorStateOf(["212-555-0100"])).toBe("New York");
    expect(vendorStateOf(["+1 (626) 669-6399"])).toBe("California");
    expect(vendorStateOf(["(956) 744-2853"])).toBeNull();      // Laredo
    expect(vendorStateOf(["+52 55 1794 4757"])).toBeNull();    // Mexico
    expect(vendorStateOf(["+599 9 694 6826", "811-777-1662"])).toBeNull();
  });
});
