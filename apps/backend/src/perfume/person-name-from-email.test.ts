/** ROUND 178.3 — a leaked person's name from the email local part, only when it cannot be a department or the company. */
import { describe, expect, it } from "vitest";
import { personNameFromEmail } from "./person-name-from-email.rules.js";

describe("personNameFromEmail", () => {
  it("the round's departments stay nameless", () => {
    for (const e of ["agroleo.dir@gmail.com", "asgapharma.gerencia@gmail.com", "_contabilidad.perfumeria@gmail.com", "allure.dorient.pro@gmail.com"])
      expect(personNameFromEmail(e, "Some Company", null)).toMatchObject({ name: null, why: "stoplist" });
  });
  it("a token found in the company name or a domain label stays nameless", () => {
    expect(personNameFromEmail("maria_lopez@hotmail.com", "Perfumeria Lopez", null)).toMatchObject({ name: null, why: "company" });
    expect(personNameFromEmail("acme.jones@gmail.com", "Acme Perfumes", "acmeperf.com")).toMatchObject({ name: null, why: "company" });
    expect(personNameFromEmail("ruth.vale@valeperfumes.com", "Unrelated", null)).toMatchObject({ name: null, why: "company" });
  });
  it("a single token, a digit, a one-letter token stay nameless — never invented", () => {
    for (const e of ["jsmith@x.com", "ana.ruiz2@x.com", "j.smith@x.com", "info@x.com", "@x.com"]) expect(personNameFromEmail(e, "X", null).name).toBeNull();
  });
  it("a first.last mailbox becomes the person's name", () => {
    expect(personNameFromEmail("john.smith@acmeperf.com", "Acme Perfumes", "acmeperf.com")).toEqual({ name: "John Smith" });
    expect(personNameFromEmail("ana-maria_ruiz@gmail.com", "Tienda X", null)).toEqual({ name: "Ana Maria Ruiz" });
  });
});
