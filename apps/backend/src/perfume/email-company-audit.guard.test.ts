import { describe, expect, it } from "vitest";
import { auditCsv, auditEmailCompanies, countAudit, runEmailCompanyAudit, type AuditCompany, type AuditPerson } from "./email-company-audit.service.js";

const co = (id: string, code: number, name: string, website: string | null = null, phones: string[] = [], domain: string | null = null): AuditCompany =>
  ({ id, code, name, website, domain, phones });
const pe = (id: string, company_id: string, email: string | null, other: string[] = [], how: string | null = null, found: string | null = null): AuditPerson =>
  ({ id, company_id, name: `P ${id}`, email, other_emails: other, how_started: how, found_in: found });

const COMPANIES = [
  co("a", 30001, "Acme Fragrances", "https://www.acme.com", ["(956) 725-5557"]),
  co("b", 30002, "Beta Perfumes", "beta.com.mx", ["+1 956 725 5557"]),
  co("c", 30003, "Gamma Trading", null),
  co("d", 30004, "Gmail"),
  co("e", 30005, "Bluewin"),
  co("f", 30006, "Delta Duty Free", "https://shop.acme.com"),
  co("g", 30007, "Arcap", "https://ccsend.com"),
];
const PEOPLE = [
  pe("1", "a", "Ana@Acme.com"),                                   // proven
  pe("2", "a", "ana.perez@gmail.com", [], "They just email", "Email"), // free mail, evidence named
  pe("3", "b", "luis@acme.com"),                                  // another company's domain
  pe("4", "c", "x@indiantypefoundry.com"),                        // unconfirmed (no own domain)
  pe("5", "b", "orders@shopify.com"),                             // sender
  pe("6", "a", "info@yourcompany.com"),                           // placeholder
  pe("7", "a", "z@zeta.net"),                                     // mismatch
  pe("8", "c", "not an email"),
  pe("9", "c", null, ["shared@beta.com.mx"]),                     // other_emails count, other company's domain
  pe("10", "b", "shared@beta.com.mx"),                            // proven; same address on two companies
  pe("11", "c", "q@atah.forthnet.gr"),                            // ISP sub-domain is free mail
  pe("12", "a", "x@acme.ccsend.com"),                             // Constant Contact sender, even though a company lists ccsend.com
  pe("13", "a", "news@m-sender-sib.com"),                         // a sender in the free-mail table is still a sender
];

describe("EMAIL-AUDIT-180.7A", () => {
  const rows = auditEmailCompanies(COMPANIES, PEOPLE, (d) => /(^|\.)(gmail\.com|forthnet\.gr|bluewin\.ch|m-sender-sib\.com)$/.test(String(d ?? "")));
  const v = (email: string) => rows.find((r) => r.section === "email" && r.email === email);

  it("an address on the company's own registrable domain is proven (case and sub-domains ignored)", () => {
    expect(v("ana@acme.com")?.verdict).toBe("proven_own_domain");
    expect(rows.find((r) => r.person_id === "10")?.verdict).toBe("proven_own_domain");
  });
  it("a free mailbox is free_mail and names its evidence; an ISP sub-domain counts", () => {
    expect(v("ana.perez@gmail.com")).toMatchObject({ verdict: "free_mail", evidence: "They just email · Email" });
    expect(v("q@atah.forthnet.gr")).toMatchObject({ verdict: "free_mail", evidence: "no recorded evidence" });
  });
  it("an address on another company's own domain is a mis-assignment with both codes", () => {
    expect(v("luis@acme.com")).toMatchObject({ verdict: "other_company_domain", company_code: 30002 });
    expect(v("luis@acme.com")!.other_company_codes.split("; ").sort()).toEqual(["30001", "30006"]);
    const nine = rows.find((r) => r.person_id === "9");
    expect(nine).toMatchObject({ verdict: "other_company_domain", company_code: 30003, other_company_codes: "30002" });
  });
  it("sender services and placeholders are their own verdict, never proof", () => {
    expect(v("orders@shopify.com")?.verdict).toBe("sender_or_placeholder");
    expect(v("info@yourcompany.com")?.verdict).toBe("sender_or_placeholder");
    expect(v("x@acme.ccsend.com")).toMatchObject({ verdict: "sender_or_placeholder", other_company_codes: "" });
    expect(v("news@m-sender-sib.com")?.verdict).toBe("sender_or_placeholder");
  });
  it("a business domain nobody owns: mismatch when the company has one, unconfirmed when it has none", () => {
    expect(v("z@zeta.net")?.verdict).toBe("domain_mismatch");
    expect(v("x@indiantypefoundry.com")?.verdict).toBe("domain_unconfirmed");
    expect(v("not an email")?.verdict).toBe("not_an_email");
  });
  it("names that are only a mail host are listed; real names are not", () => {
    const junk = rows.filter((r) => r.section === "junk_company_name").map((r) => r.company);
    expect(junk.sort()).toEqual(["Bluewin", "Gmail"]);
  });
  it("the same address, one website and one phone on two companies are listed on both sides", () => {
    const same = rows.filter((r) => r.section === "same_email_two_companies");
    expect(same.map((r) => r.company_code).sort()).toEqual([30002, 30003]);
    expect(rows.filter((r) => r.section === "shared_website").map((r) => r.company_code).sort()).toEqual([30001, 30006]);
    expect(rows.filter((r) => r.section === "shared_phone").map((r) => r.company_code).sort()).toEqual([30001, 30002]);
  });
  it("counts each person once under the worst verdict", () => {
    const n = countAudit(rows, COMPANIES.length, PEOPLE);
    expect(n.addresses).toBe(13);
    expect(n.people_with_email).toBe(13);
    expect(n.people_by_verdict.other_company_domain).toBe(2);
    expect(n.people_by_verdict.proven_own_domain).toBe(2);
    expect(n.junk_company_names).toBe(2);
  });
  it("a company whose website is a sender or free-mail domain is listed, and that domain proves nothing", () => {
    expect(rows.filter((r) => r.section === "website_not_own").map((r) => [r.company_code, r.detail])).toEqual([
      [30007, "the company's website ccsend.com is a mail platform / sender service, not its own"]]);
  });
  it("csv quotes commas and quotes", () => {
    const csv = auditCsv([{ ...rows[0]!, company: 'A, "B"' }]);
    expect(csv.split("\n")[1]).toContain('"A, ""B"""');
  });
  it("runs read only: the first statement makes the transaction read only, and no statement writes", async () => {
    const seen: string[] = [];
    const c = { query: async (sql: string) => { seen.push(sql); return { rows: [] as never[] }; } };
    await runEmailCompanyAudit(c as never, { full: true });
    expect(seen[0]).toBe("SET TRANSACTION READ ONLY");
    expect(seen.some((s) => /\b(INSERT|UPDATE|DELETE|MERGE|TRUNCATE|ALTER|CREATE|DROP)\b/i.test(s))).toBe(false);
  });
});
