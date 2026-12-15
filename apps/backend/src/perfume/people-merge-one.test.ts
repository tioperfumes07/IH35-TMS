import { describe, expect, it } from "vitest";
import { allTitles, betterName, MergeOneError, mergeOneBody, mergePeopleOne } from "./people-merge-one.service.js";

// ROUND 167.1b — owner 12-14-2026: "Nithin" + "Nithin Muktesh", "Acme Zach" + "Zach Shifflett" are one person each.
type P = { id: string; name: string | null; title: string | null; company_id: string; email: string | null; other_emails: string[]; phones: string[];
  role: string | null; email_count: number | null; first_contact_on: string | null; last_email_on: string | null; archived_at?: string | null };
const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";

function fakeDb(people: P[]) {
  const sql: string[] = [];
  const query = async (text: string, params: unknown[] = []) => {
    sql.push(text);
    const live = people.filter((p) => !p.archived_at);
    if (/FROM perfume\.contact_people\s+WHERE id = ANY/.test(text)) return { rows: live.filter((p) => (params[0] as string[]).includes(p.id)), rowCount: 0 };
    if (/SET archived_at = now\(\)/.test(text)) { people.find((p) => p.id === params[0])!.archived_at = "now"; return { rows: [], rowCount: 1 }; }
    if (/SET name = coalesce/.test(text)) {
      const k = people.find((p) => p.id === params[0])!;
      Object.assign(k, { name: k.name || params[1], title: k.title || params[2], email: params[3], other_emails: params[4], phones: params[5] });
      return { rows: [], rowCount: 1 };
    }
    if (/SET name = \$2, title = \$3/.test(text)) { Object.assign(people.find((p) => p.id === params[0])!, { name: params[1], title: params[2] }); return { rows: [], rowCount: 1 }; }
    return { rows: [], rowCount: 0 };
  };
  return { db: { query } as never, sql };
}
const person = (id: string, over: Partial<P>): P => ({ id, name: null, title: null, company_id: "co1", email: null, other_emails: [], phones: [], role: null,
  email_count: null, first_contact_on: null, last_email_on: null, ...over });

describe("people merge-one", () => {
  it("Nithin + Nithin Muktesh: one person, the full name, every phone, email and title, the other archived not deleted", async () => {
    const people = [person(A, { name: "Nithin", title: "Sales", email: "nithin@acme.test", phones: ["+1 (305) 555-0100"] }),
      person(B, { name: "Nithin Muktesh", title: "Director", email: "n.muktesh@acme.test", phones: ["305-555-0100", "+91 98450 12345"] })];
    const { db, sql } = fakeDb(people);
    const r = await mergePeopleOne(db, "u1", A, [B]);
    expect(r).toEqual({ kept: A, merged: [B], name: "Nithin Muktesh", title: "Sales / Director" });
    const k = people[0]!;
    expect(k.phones).toEqual(["+1 (305) 555-0100", "+91 98450 12345"]);
    expect([k.email, ...k.other_emails]).toEqual(["nithin@acme.test", "n.muktesh@acme.test"]);
    expect(people[1]!.archived_at).toBe("now");
    expect(sql.some((s) => /\bDELETE\b/i.test(s))).toBe(false);
    expect(sql.filter((s) => /INSERT INTO perfume\.(lead_events|events)|logEvents|INSERT INTO/.test(s)).length).toBeGreaterThan(0);
  });

  it("Acme Zach + Zach Shifflett: the real name wins only when it holds every word", () => {
    expect(betterName("Zach", "Zach Shifflett")).toBe("Zach Shifflett");
    expect(betterName("Acme Zach", "Zach Shifflett")).toBe("Acme Zach"); // not inside: kept as is, the owner picks keep
    expect(betterName("Zach Shifflett", "Acme Zach")).toBe("Zach Shifflett");
    expect(betterName("zach@acme.test", "Zach Shifflett")).toBe("Zach Shifflett");
    expect(betterName(null, "José Pérez")).toBe("José Pérez");
    expect(allTitles(["Sales", "sales", null, "Director"])).toBe("Sales / Director");
  });

  it("refuses people of two companies, a person not live, keep inside ids", async () => {
    const { db } = fakeDb([person(A, { name: "A" }), person(B, { name: "B", company_id: "co2" })]);
    await expect(mergePeopleOne(db, "u1", A, [B])).rejects.toMatchObject({ code: "different_companies" });
    await expect(mergePeopleOne(db, "u1", A, [C])).rejects.toBeInstanceOf(MergeOneError);
    expect(mergeOneBody.safeParse({ keep: A, ids: [A] }).success).toBe(false);
    expect(mergeOneBody.safeParse({ keep: A, ids: [B, B] }).success).toBe(false);
    expect(mergeOneBody.safeParse({ keep: A, ids: [B, C] }).success).toBe(true);
  });
});

import { dedupeGroups } from "./people-merge-one.service.js";
describe("dedupeGroups — ROUND 172.1b", () => {
  const p = (id: string, name: string | null) => ({ id, name });
  it("Nithin / Nithin Muktesh -> one, the full name kept", () => {
    expect(dedupeGroups([p("1", "Nithin"), p("2", "Nithin Muktesh"), p("3", "Ravi Kumar")], "Kumar Trading")).toEqual([{ keep: "2", ids: ["1"] }]);
  });
  it("Acme Zach / Zach Shifflett -> one, when Acme is the company's word", () => {
    expect(dedupeGroups([p("a", "Acme Zach"), p("b", "Zach Shifflett")], "Acme Lux")).toEqual([{ keep: "b", ids: ["a"] }]);
    expect(dedupeGroups([p("a", "Maria Jose"), p("b", "Jose Perez")], "Acme Lux")).toEqual([]);
  });
  it("same name in another format -> one; a first name shared by two full names, emails and blanks are left", () => {
    const g = dedupeGroups([p("1", "JOSÉ PÉREZ"), p("2", "Jose Perez"), p("3", "jose  perez.")], "X");
    expect(g).toHaveLength(1); expect([g[0]!.keep, ...g[0]!.ids].sort()).toEqual(["1", "2", "3"]);
    expect(dedupeGroups([p("1", "Nithin"), p("2", "Nithin Muktesh"), p("3", "Nithin Rao")], "X")).toEqual([]);
    expect(dedupeGroups([p("1", "ana@x.com"), p("2", "Ana"), p("3", null), p("4", "")], "X")).toEqual([]);
  });
});

describe("dedupeGroups — 172.1 audit: no bridge, no company word, no foreign mailbox", () => {
  const p = (id: string, name: string, emails: string[] = [], phones: string[] = []) => ({ id, name, emails, phones });
  it("a company alias never bridges two full names that share a first name", () => {
    expect(dedupeGroups([p("s", "Zach Smith"), p("a", "Acme Zach"), p("j", "Zach Jones")], "Acme Lux")).toEqual([]);
    expect(dedupeGroups([p("s", "Zach Smith"), p("a", "Acme Zach"), p("z", "Zach")], "Acme Lux")).toEqual([{ keep: "s", ids: ["a", "z"] }]);
  });
  it("the alias joins only the ONE full name starting with that word", () => {
    expect(dedupeGroups([p("a", "Acme Zach"), p("b", "Zach Shifflett"), p("c", "Ana Ruiz")], "Acme Lux")).toEqual([{ keep: "b", ids: ["a"] }]);
  });
  it("two identical lone names cannot pull in a second full name through the group", () => {
    expect(dedupeGroups([p("1", "Zach"), p("2", "Zach"), p("3", "Zach Smith"), p("4", "Zach Jones")], "X").map((g) => [g.keep, ...g.ids].sort()))
      .toEqual([["1", "2"]]);
  });
  it("Vivint: a lone word that is the company's own name is not a first name", () => {
    expect(dedupeGroups([p("m", "Vivint Miriam", [], ["(800) 216-5232"]), p("v", "Vivint", [], ["(651)255-1000"])], "Vivint")).toEqual([]);
  });
  it("Leo +52 on a UK Leo Ayaoge: a phone-only lone name of another country is not joined; a same-country one is", () => {
    expect(dedupeGroups([p("k", "Leo Ayaoge", ["leo@ladistro.co.uk"], ["+447598230301"]), p("x", "Leo", [], ["+52 351 158 4823"])], "LA Distribution")).toEqual([]);
    expect(dedupeGroups([p("k", "Rodrigo Arevalo", ["rarevalo@franslux.com"], ["+525555763200"]), p("x", "Rodrigo", [], ["+525538994084"])], "Franslux"))
      .toEqual([{ keep: "k", ids: ["x"] }]);
  });
  it("same label on two own-domain mailboxes of different people is not one person; role boxes and free mail are no objection", () => {
    expect(dedupeGroups([p("g", "Griselda Valle", ["griseldavalle@magnaperfumes.com"]), p("t", "Griselda Valle", ["jatorres@magnaperfumes.com"])], "Magna Perfumes")).toEqual([]);
    expect(dedupeGroups([p("j", "Janeen Aurrichio", ["janeena@fragrancenet.com"]), p("e", "Janeen Aurrichio", ["eapfel@fragrancenet.com"])], "Fragrance Net")).toEqual([]);
    expect(dedupeGroups([p("m", "Melany Rios", ["sales2@donecdistributors.com"]), p("n", "Melany Rios", ["purchasing@donecdistributors.com"])], "Donec")).toHaveLength(1);
    expect(dedupeGroups([p("a", "Amit Chadha", ["amit@pricepointperfumes.com"]), p("b", "Amit Chadha", ["amitchadha5@yahoo.com"])], "Price Point")).toHaveLength(1);
    expect(dedupeGroups([p("d", "David Sutton", ["dsutton@oniessence.com"]), p("e", "David", ["david@oniessence.com"])], "Oni Essence")).toEqual([{ keep: "d", ids: ["e"] }]);
  });
});
