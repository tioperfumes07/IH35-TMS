/**
 * L.103.1b/1d guard tests for listSameCompanySamePhone (email-filter) and listSameCompanySameName.
 * Pure unit tests via mock query client.
 */
import { describe, expect, it } from "vitest";
import { listPersonDuplicates } from "./person-duplicates.service.js";
import type pg from "pg";

function mockClient(phoneRows: object[], nameRows?: object[]): pg.PoolClient {
  return {
    query: async (sql: string) => {
      if (/phone_contacts/i.test(sql)) return { rows: [] };
      // listSameCompanySameName SQL has "name IS NOT NULL"
      if (/name IS NOT NULL/i.test(sql) && nameRows !== undefined) return { rows: nameRows };
      return { rows: phoneRows };
    },
  } as unknown as pg.PoolClient;
}

describe("listSameCompanySamePhone — 103.1b email filter", () => {
  it("3 people same phone, 3 different emails → 0 groups (colleagues, not duplicates)", async () => {
    const co = "11111111-1111-1111-1111-111111111111";
    const rows = [
      { id: "a1", name: "Ana Ruiz", email: "ana@example.com", phones: ["+15545812227"], company_id: co, company_name: "Perfume Price", company_phone: null },
      { id: "b1", name: "Beto López", email: "beto@example.com", phones: ["+15545812227"], company_id: co, company_name: "Perfume Price", company_phone: null },
      { id: "c1", name: "Carlos Vega", email: "carlos@example.com", phones: ["+15545812227"], company_id: co, company_name: "Perfume Price", company_phone: null },
    ];
    const groups = await listPersonDuplicates(mockClient(rows));
    const samePhone = groups.filter((g) => g.kind === "same_company_same_phone");
    expect(samePhone).toHaveLength(0);
  });

  it("Rodrigo (no email) + Rodrigo Arevalo <ra@franslux.com> → 1 group", async () => {
    const co = "22222222-2222-2222-2222-222222222222";
    const rows = [
      { id: "r1", name: "Rodrigo", email: null, phones: ["+526641041751"], company_id: co, company_name: "FransLux", company_phone: null },
      { id: "r2", name: "Rodrigo Arevalo", email: "ra@franslux.com", phones: ["+526641041751"], company_id: co, company_name: "FransLux", company_phone: null },
    ];
    const groups = await listPersonDuplicates(mockClient(rows));
    const samePhone = groups.filter((g) => g.kind === "same_company_same_phone");
    expect(samePhone).toHaveLength(1);
    expect(samePhone[0]!.members).toHaveLength(2);
  });

  it("two people same phone same email → 1 group (clear duplicate)", async () => {
    const co = "33333333-3333-3333-3333-333333333333";
    const rows = [
      { id: "p1", name: "Maria Lopez", email: "ml@test.com", phones: ["+525512345678"], company_id: co, company_name: "Acme", company_phone: null },
      { id: "p2", name: "Maria López", email: "ml@test.com", phones: ["+525512345678"], company_id: co, company_name: "Acme", company_phone: null },
    ];
    const groups = await listPersonDuplicates(mockClient(rows));
    const samePhone = groups.filter((g) => g.kind === "same_company_same_phone");
    expect(samePhone).toHaveLength(1);
  });
});

describe("listSameCompanySameName — 103.1d name-equality filter", () => {
  it("Luis Suarez (no email) + Luis Suarez <lsuarez@x.com> same company → 1 same_company_same_name group", async () => {
    const co = "44444444-4444-4444-4444-444444444444";
    const nameRows = [
      { id: "l1", name: "Luis Suarez", email: null, phones: [], company_id: co, company_name: "United Perfumes" },
      { id: "l2", name: "Luis Suarez", email: "lsuarez@x.com", phones: [], company_id: co, company_name: "United Perfumes" },
    ];
    const groups = await listPersonDuplicates(mockClient([], nameRows));
    const sameName = groups.filter((g) => g.kind === "same_company_same_name");
    expect(sameName).toHaveLength(1);
    expect(sameName[0]!.members).toHaveLength(2);
    expect(sameName[0]!.shared_number).toBe("luis suarez");
  });

  it("Luis Suarez <a@x.com> + Luis Suarez <b@x.com> both have distinct emails → 0 groups", async () => {
    const co = "55555555-5555-5555-5555-555555555555";
    const nameRows = [
      { id: "l3", name: "Luis Suarez", email: "a@x.com", phones: [], company_id: co, company_name: "Elegance" },
      { id: "l4", name: "Luis Suarez", email: "b@x.com", phones: [], company_id: co, company_name: "Elegance" },
    ];
    const groups = await listPersonDuplicates(mockClient([], nameRows));
    const sameName = groups.filter((g) => g.kind === "same_company_same_name");
    expect(sameName).toHaveLength(0);
  });
});
