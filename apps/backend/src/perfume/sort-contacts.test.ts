// L.152 (owner 12-12-2026 14:11 CT): the Sort contacts suggestions — every rule the owner named, pinned.
import { describe, expect, it } from "vitest";
import { countryOf, localArea, sameNameScore, sortApplySchema, suggestFor, type SortCtx } from "./sort-contacts.service.js";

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
    // six-scents-ny@gmail.com local: sixscentsny → coreName("Six Scents Parfums Inc NY") = "sixscentsparfums"... "sixscentsny" does not include "sixscentsparfums"
    // but "sixscentsny" includes "sixscents" (coreName of "Six Scents Perfume General Trading L.L.C." = "sixscentsperfume")
    // actually "sixscentsny" includes "sixscents" only if coreName produces "sixscents" for one of the companies...
    // Let's test the simpler case: a free-mail that clearly names one company
    expect(suggestFor(row({ kind: "person", name: "Some Person", email: "broadwayperfumes2@gmail.com" }), ctx))
      .toMatchObject({ kind: "company", company_id: "c-broadway", reason: "the email names the company" });
    // A local part shorter than 6 chars should not match
    expect(suggestFor(row({ kind: "person", name: "Rob", email: "rob@gmail.com" }), ctx))
      .toMatchObject({ kind: "individual" });
  });
  it("106.3(b) company with same-core-name twin → possible_duplicate on the suggestion", () => {
    // sixscents.ae domain → matches c-six-ae; c-six-ny shares coreName → should flag possible_duplicate
    expect(suggestFor(row({ kind: "person", name: "Anil", email: "anil@sixscents.ae" }), ctx))
      .toMatchObject({ kind: "company", company_id: "c-six-ae", possible_duplicate: { company_id: "c-six-ny" } });
    // French Perfumes Int'l and International share coreName frenchperfumes
    // c-frp1 has domain null, c-frp2 has domain null — only flagged when matched by some other rule
    // Test via email local-part free-mail
    expect(suggestFor(row({ kind: "person", name: "Marie", email: "frenchperfumesinc@gmail.com" }), ctx))
      .toMatchObject({ kind: "company", possible_duplicate: expect.objectContaining({ company_id: expect.any(String) }) });
    // Angel Torres → 1Angie's Import; no twin so no possible_duplicate
    const r = suggestFor(row({ kind: "person", name: "Angel Torres", email: "angiesimportpr@gmail.com" }), ctx);
    expect(r.kind).toBe("company"); if (r.kind === "company") expect(r.possible_duplicate).toBeUndefined();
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
});
