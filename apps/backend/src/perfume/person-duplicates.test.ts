/**
 * L.103.1b guard tests for listSameCompanySamePhone email-filter.
 * Colleagues sharing an office line all have distinct emails → excluded.
 * Same person (one or both without email) → included.
 * Pure unit tests via mock query client.
 */
import { describe, expect, it } from "vitest";
import { listPersonDuplicates } from "./person-duplicates.service.js";
import type pg from "pg";

function mockClient(rows: object[]): pg.PoolClient {
  return {
    query: async (sql: string) => {
      if (/phone_contacts/i.test(sql)) return { rows: [] };
      return { rows };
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
