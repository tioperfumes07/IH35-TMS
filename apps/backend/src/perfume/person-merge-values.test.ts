import { describe, expect, it } from "vitest";
import { allTitles, unionPersonValues, unionPhones } from "./person-merge-values.js";

// L6 — ROUND 174.1: a merge carries everything; the kept person holds the UNION of both people.
describe("unionPersonValues", () => {
  const keep = { email: "zach@acme-lux.com", other_emails: [], phones: ["+16972003572"], phone_labels: { "6972003572": { label: "direct" } }, title: "Buyer" };
  const gone = { email: "zach.s@gmail.com", other_emails: ["Zach2@Acme-Lux.com"], phones: ["+1 (810) 588-2368", "697-200-3572"],
    phone_labels: { "8105882368": { label: "cell" }, "6972003572": { label: "company main" } }, title: "Head of Purchasing" };
  const u = unionPersonValues(keep, gone);
  it("every email of the loser is kept", () => {
    expect(u.email).toBe("zach@acme-lux.com");
    expect(u.other_emails.sort()).toEqual(["zach.s@gmail.com", "zach2@acme-lux.com"]);
  });
  it("every phone of the loser is kept, one per number, with its label; the keeper's label wins on one number", () => {
    expect(u.phones).toEqual(["+16972003572", "+1 (810) 588-2368"]);
    expect(u.phone_labels).toEqual({ "6972003572": { label: "direct" }, "8105882368": { label: "cell" } });
  });
  it("both titles are kept", () => expect(u.title).toBe("Buyer / Head of Purchasing"));
  it("a keeper with nothing takes everything", () => {
    const v = unionPersonValues({ email: null }, gone);
    expect(v.email).toBe("zach.s@gmail.com");
    expect(v.other_emails).toEqual(["zach2@acme-lux.com"]);
    expect(v.phones).toEqual(["+1 (810) 588-2368", "697-200-3572"]);
    expect(v.title).toBe("Head of Purchasing");
  });
  it("main_email picks the main address from the union; nothing is dropped", () => {
    const v = unionPersonValues(keep, gone, "zach2@acme-lux.com");
    expect([v.email, ...v.other_emails].map((e) => e!.toLowerCase()).sort()).toEqual(["zach.s@gmail.com", "zach2@acme-lux.com", "zach@acme-lux.com"]);
    expect(v.email!.toLowerCase()).toBe("zach2@acme-lux.com");
  });
});

describe("allTitles / unionPhones", () => {
  it("distinct titles joined, spelling variants once", () => {
    expect(allTitles(["CEO, Health & Beauty", "CEO Health & Beauty", "Director", null, ""])).toBe("CEO, Health & Beauty / Director");
  });
  it("the formatted spelling of one number is kept; short numbers compare whole", () => {
    expect(unionPhones(["+19173617220"], ["+1 (917) 361-7220", "ext 12", "ext 12"])).toEqual(["+1 (917) 361-7220", "ext 12"]);
  });
});
