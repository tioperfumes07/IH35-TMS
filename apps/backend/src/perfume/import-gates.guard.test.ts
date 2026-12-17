import { describe, expect, it } from "vitest";
import type { OurIdentity } from "./contact-match.rules.js";
import { importRecordSchema } from "./contacts.import.js";
import { isFreeMail } from "./free-mail.js";
import { loadOurIdentity, notACompanyName, stripOurOwnValues } from "./import-gates.js";

/** A stand-in for tenant configuration, the shape perfume.settings rules.our_identity holds. The code under test never holds these. */
const OURS: OurIdentity = { phones: ["(956) 725-5557"], emails: ["owner@ours-test.example"], domains: ["ours-test.example"] };
const rec = (company: Record<string, unknown>, people: Array<Record<string, unknown>> = [], origins: Array<Record<string, unknown>> = []) =>
  importRecordSchema.parse({ company: { source: "Master Database", ...company }, people, origins });

describe("IMPORT-GATES-180.6", () => {
  describe("our own value never lands on a counterparty", () => {
    it.each(["(956) 725-5557", "+1 956 725 5557", "+52 956 725 5557", "9567255557", "956-725-5557"])("main phone %s is taken off", (phone) => {
      const { rec: out, refused } = stripOurOwnValues(rec({ name: "AB Diversified", phone }), OURS);
      expect(out.company.phone).toBeNull();
      expect(refused).toEqual([{ field: "company.phone", value: phone }]);
    });

    it("every phone, e-mail, domain and website of ours comes off; theirs stay", () => {
      const r = rec(
        { name: "DJR Trading", phone: "+1 (954) 551-7105", phone_intl: "+19567255557", whatsapp: "956 725 5557", domain: "ours-test.example", website: "https://www.djrtrading.com" },
        [{ name: "Dan Reyes", email: "dan@djrtrading.com", phones: ["(956) 725-5557", "+1 954 551 7106"], other_emails: ["owner@ours-test.example", "dan.r@djrtrading.com"] }],
      );
      const { rec: out, refused } = stripOurOwnValues(r, OURS);
      expect(out.company).toMatchObject({ phone: "+1 (954) 551-7105", phone_intl: null, whatsapp: null, domain: null, website: "https://www.djrtrading.com" });
      expect(out.people[0]).toMatchObject({ name: "Dan Reyes", email: "dan@djrtrading.com", phones: ["+1 954 551 7106"], other_emails: ["dan.r@djrtrading.com"] });
      expect(refused).toHaveLength(5);
    });

    it("a person whose e-mail is ours is us: blanked in place so origins keep their index", () => {
      const r = rec({ name: "AB Diversified" }, [{ name: "Owner", email: "OWNER@ours-test.example", phones: ["+1 954 551 7105"] }, { name: "Ann", email: "ann@abdiv.com" }],
        [{ person_index: 1, how: "Email", source: "Master Database" }]);
      const { rec: out } = stripOurOwnValues(r, OURS);
      expect(out.people[0]).toMatchObject({ name: null, email: null, phones: [], other_emails: [] });
      expect(out.people[1]).toMatchObject({ name: "Ann", email: "ann@abdiv.com" });
      expect(out.origins).toEqual(r.origins);
    });

    it("with no identity configured nothing is refused and the record is the same object", () => {
      const r = rec({ name: "AB Diversified", phone: "(956) 725-5557" });
      expect(stripOurOwnValues(r, {})).toEqual({ rec: r, refused: [] });
    });

    it("the identity comes from tenant configuration, and an absent one is empty", async () => {
      const db = (rows: unknown[]) => ({ query: async (sql: string) => { expect(sql).toMatch(/perfume\.settings/); return { rows }; } });
      expect(await loadOurIdentity(db([{ ours: { phones: ["(956) 725-5557"], emails: ["a@b.example", 7], domains: null } }])))
        .toEqual({ phones: ["(956) 725-5557"], emails: ["a@b.example"], domains: [] });
      expect(await loadOurIdentity(db([]))).toEqual({ phones: [], emails: [], domains: [] });
      expect(await loadOurIdentity(db([{ ours: null }]))).toEqual({ phones: [], emails: [], domains: [] });
    });
  });

  describe("a name that is not a company", () => {
    it.each(["Ck", "Tm", "Singnet", "Go", "Bluewin", "Ne", "Tutanota", "Org", "Gmail", "Net", "On", "Company", "Netsuite", "Shopify"])("%s is refused", (name) => {
      expect(notACompanyName(name, isFreeMail)).toMatch(/not a company$/);
      expect(notACompanyName(name)).not.toBeNull();
    });

    it.each(["gmail.com", "  NET ", "The Company", "Shopify Inc", "info@", ""])("%j is refused", (name) => {
      expect(notACompanyName(name, isFreeMail)).not.toBeNull();
    });

    it.each(["AB Diversified", "DJR Trading", "CK Perfumes", "Go Fragrance Inc", "Perfumania", "Net Perfumes LLC", "Fragrance Outlet",
      "Parlux Fragrances", "Quality Fragrance Group", "Bluewater Distributors", "Elizabeth Arden", "Perfumes del Norte S.A. de C.V.", "AT&T", "3M"])(
      "%s passes", (name) => {
        expect(notACompanyName(name, isFreeMail)).toBeNull();
      });

    it("a name refused only because the owner's own free-mail table lists the host", () => {
      const free = (d: string | null | undefined) => d === "zz-isp.com" || isFreeMail(d);
      expect(notACompanyName("Zz-isp", free)).toBeNull(); // two words, "zz" and "isp", neither a host
      expect(notACompanyName("Zzisp", (d) => d === "zzisp.net")).toMatch(/a mail host/);
    });
  });
});
