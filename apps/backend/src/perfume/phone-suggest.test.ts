/** Owner 2026-12-11 12:03 CT: phone contacts › To assign suggests the company named in the contact (suggestion only). */
import { describe, expect, it } from "vitest";
import { contactLabel, firstNamesOf, suggestCompany, type SuggestCompany } from "./phone-suggest.js";

const cos: SuggestCompany[] = [
  { id: "frans", name: "Franslux", domain: "franslux.com", country: "Mexico" },
  { id: "lmx", name: "L'Oréal México", domain: "loreal.com", country: "Mexico" },
  { id: "lusa", name: "L'Oreal USA", domain: null, country: "US" },
  { id: "lpa", name: "L'Oréal Panamá", domain: null, country: "Panama" },
  { id: "puig", name: "Puig México, S.A. de C.V.", domain: "puig.com", country: "Mexico" },
  { id: "pp", name: "Perfumes Plus Wholesale", domain: null, country: "US" },
  { id: "av", name: "Alejandro Valencia", domain: null, country: "Spain" },
  { id: "ac", name: "Alberto Cortes", domain: null, country: "Mexico" },
  { id: "bg", name: "Bergdorf Goodman", domain: null, country: "US" },
  { id: "aw", name: "Aurora World", domain: null, country: "United Kingdom" },
  { id: "cop", name: "Coppel, S.A. de C.V.", domain: "coppel.com", country: "Mexico" },
  { id: "mail", name: "nonnie2003172@yahoo.com", domain: "yahoo.com", country: null },
  { id: "lac", name: "Lacoste", domain: null, country: "China" },
  { id: "blanc", name: "Blanc", domain: null, country: "Mexico" },
  { id: "dz", name: "Daniel Zaíd", domain: null, country: "Mexico" },
  { id: "po", name: "Price Online", domain: null, country: "US" },
  { id: "sb", name: "Scent Bird", domain: null, country: "US" },
  { id: "ch", name: "Casa Hindu Inc.", domain: null, country: "US" },
  { id: "cm", name: "Casamaestri", domain: null, country: "France" },
  { id: "dv", name: "Daniela Vargas", domain: null, country: "Mexico" },
  { id: "antera", name: "Antera Beauty & Fragrance Corporation", domain: null, country: "Mexico" },
  { id: "alexp", name: "Alex Perfumes", domain: null, country: "US" },
];
const pc = (name: string, company_text: string | null = null, country: string | null = "Mexico", emails: string[] = []) => ({ name, company_text, country, emails });

describe("suggestCompany", () => {
  it("reads the brand in the name", () => {
    expect(suggestCompany(pc("Cdmx-Franslux Rodrigo"), cos)?.id).toBe("frans");
    expect(suggestCompany(pc("Puig-Juan"), cos)?.id).toBe("puig");
  });
  it("picks the L'Oréal of the words and the country", () => {
    expect(suggestCompany(pc("Loreal Mexico Letty"), cos)?.id).toBe("lmx");
    expect(suggestCompany(pc("Yolanda", "Loreal-Panama-Yolanda", "Panama"), cos)?.id).toBe("lpa");
  });
  it("matches an email domain", () => {
    expect(suggestCompany(pc("Noens Kaatje", null, "Mexico", ["kaatje.noens@puig.com"]), cos)?.id).toBe("puig");
  });
  it("never suggests from a generic word or a first name alone", () => {
    expect(suggestCompany(pc("Perfumes Laredo Jose"), cos)).toBeNull();
    expect(suggestCompany(pc("Ruben Contreras"), cos)).toBeNull();
  });
});

describe("suggestCompany never guesses (owner 12-11 18:39: assign to the CORRECT company)", () => {
  it("a first name alone never picks a company named after another person", () => {
    expect(suggestCompany(pc("Alejandro Gomez", null, "Spain"), cos)).toBeNull();
    expect(suggestCompany(pc("Alberto Fuentes"), cos)).toBeNull();
    expect(suggestCompany(pc("Aurora Alcaraz", null, "United Kingdom"), cos)).toBeNull();
  });
  it("matches only whole words — Berg is not Bergdorf", () => {
    expect(suggestCompany(pc("Ivana Berg Simiz", null, "US"), cos)).toBeNull();
  });
  it("never suggests an email-address company or matches on a free-mail domain", () => {
    expect(suggestCompany(pc("Nonn", null, null, ["nonnie2003172@yahoo.com"]), cos)).toBeNull();
  });
  it("still reads the company in the name when nothing else identifies another company", () => {
    expect(suggestCompany(pc("Alicia Coppel"), cos)?.id).toBe("cop");
    expect(suggestCompany(pc("Lacoste-Jill Si", null, "China"), cos)?.id).toBe("lac");
    expect(suggestCompany(pc("Alberto Rosales", "Alberto Cortes"), cos)?.id).toBe("ac");
  });
});

describe("measured live after #30551 (owner 12-11 18:39) — the phone's 'company' field often holds a person's name", () => {
  it("a name in the company field still cannot pick another person's company or a longer name", () => {
    expect(suggestCompany(pc("Alberto Fuentes", "Alberto Fuentes"), cos)).toBeNull();
    expect(suggestCompany(pc("Blanca Flores"), cos)).toBeNull();
    expect(suggestCompany(pc("Daniel Argomaniz", "Daniel"), cos)).toBeNull();
    expect(suggestCompany(pc("Carlos Quintos", "Price", "US"), cos)).toBeNull();
    expect(suggestCompany(pc("Rashid", "CRE Scent Fragrances", "US"), cos)).toBeNull();
    expect(suggestCompany(pc("Alex Rodarte", null, "US"), cos)).toBeNull();
  });
  it("two words written together find the company; the contact's own company still matches", () => {
    expect(suggestCompany(pc("Evelyn Vela", "Tequila-Casa Maestri-Evelyn Vela", "France"), cos)?.id).toBe("cm");
    expect(suggestCompany(pc("Daniela Vargas", "Daniela Vargas"), cos)?.id).toBe("dv");
    expect(suggestCompany(pc("Antera-Jorge Cerda", "Codevaran"), cos)?.id).toBe("antera");
  });
});

describe("first names already on file never name a company", () => {
  const extra: SuggestCompany[] = [...cos, { id: "val", name: "Valeria", domain: null, country: "Mexico" }, { id: "ren", name: "Renata cosmetics", domain: null, country: "Mexico" }];
  const fn = firstNamesOf([{ name: "Valeria Ortiz", company: "Acme" }, { name: "Renata Diaz", company: "Unir" }, { name: "Coppel Lizeth", company: "Coppel, S.A. de C.V." }]);
  it("Valeria Beto and Renata (Unir) get no company; Coppel stays a company", () => {
    expect(fn.has("coppel")).toBe(false);
    expect(suggestCompany(pc("Valeria Beto"), extra, fn)).toBeNull();
    expect(suggestCompany(pc("Renata Estefania Saucedo", "Unir"), extra, fn)).toBeNull();
    expect(suggestCompany(pc("Olga Coppel"), extra, fn)?.id).toBe("cop");
  });
});

describe("contactLabel", () => {
  it("is Country-Company-Contact-Role, blanks left out", () => {
    expect(contactLabel("Mexico", "Franslux SA de CV", "Rodrigo Arevalo", "Director of Sales")).toBe("Mexico-Franslux SA de CV-Rodrigo Arevalo-Director of Sales");
    expect(contactLabel(null, "Franslux", "Rodrigo", null)).toBe("Franslux-Rodrigo");
  });
});
