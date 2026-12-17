/** ROUND 141.1-D — other_phones is writable through the company details PATCH (schema + service). No database: a stand-in records the statements. */
import { describe, expect, it } from "vitest";
import { companyDetailsSchema, dedupeOtherPhones, phoneKey, updateCompanyDetails } from "./company-details.service.js";

const CO = "0198f4d8-59da-477b-9c5d-fee9c79c4ab9";
function fakeDb(cur: Record<string, unknown>) {
  const row: Record<string, unknown> = { phone: null, other_phones: [], ...cur };
  const events: Array<Record<string, unknown>> = []; const updates: Array<{ sql: string; params: unknown[] }> = [];
  const query = async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, " ").trim();
    if (/^SELECT phone, other_phones, website/.test(s)) return { rows: [row] };
    if (/^UPDATE perfume\.contact_companies SET /.test(s)) {
      updates.push({ sql: s, params });
      for (const set of s.slice("UPDATE perfume.contact_companies SET ".length).split(", updated_at")[0]!.split(", ")) { const m = /^(\w+) = \$(\d+)/.exec(set)!; row[m[1]!] = params[Number(m[2]) - 1]; }
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT id::text, kind, value, source_type FROM perfume\.research_candidates/.test(s)) return { rows: [], rowCount: 0 }; // ROUND 148.1: no research waiting on this company
    if (/^INSERT INTO perfume\.lead_events/.test(s)) { events.push({ action: params[3], detail: JSON.parse(String(params[4])) }); return { rows: [], rowCount: 1 }; }
    throw new Error(`unexpected statement: ${s.slice(0, 100)}`);
  };
  return { db: { query } as never, row, events, updates };
}
const body = (b: unknown) => companyDetailsSchema.parse(b);

describe("other_phones on the company details PATCH", () => {
  it("adds two numbers and writes one history row with from and to", async () => {
    const { db, row, events, updates } = fakeDb({ phone: "+964 750 111 2222" });
    const r = await updateCompanyDetails(db, "u1", CO, body({ other_phones: ["+964 750 600 8000", "whatsapp: +1 786-838-3479"] }));
    expect(r).toEqual({ changed: 1 });
    expect(row.other_phones).toEqual(["+964 750 600 8000", "whatsapp: +1 786-838-3479"]);
    expect(updates[0]!.sql).toContain("other_phones = $2::text[]");
    expect(events).toEqual([{ action: "details_edited", detail: { other_phones: { from: [], to: ["+964 750 600 8000", "whatsapp: +1 786-838-3479"] } } }]);
  });

  it("drops a number that repeats the main phone (same last 10 digits), even with a label or another format", async () => {
    const { db, row } = fakeDb({ phone: "(305) 633-6650" });
    await updateCompanyDetails(db, "u1", CO, body({ other_phones: ["store: +1 305.633.6650", "305 555 0199"] }));
    expect(row.other_phones).toEqual(["305 555 0199"]);
  });

  it("drops a repeat inside the list and keeps the order sent", async () => {
    const { db, row } = fakeDb({});
    await updateCompanyDetails(db, "u1", CO, body({ other_phones: ["fax: 305 555 0101", "305 555 0102", "+1 (305) 555-0101", "305 555 0103"] }));
    expect(row.other_phones).toEqual(["fax: 305 555 0101", "305 555 0102", "305 555 0103"]);
  });

  it("compares with the main phone sent in the same save, and sending the field replaces the list", async () => {
    const { db, row } = fakeDb({ phone: "305 555 0100", other_phones: ["305 555 0111"] });
    await updateCompanyDetails(db, "u1", CO, body({ phone: "305 555 0122", other_phones: ["305 555 0122", "305 555 0100"] }));
    expect(row.phone).toBe("305 555 0122");
    expect(row.other_phones).toEqual(["305 555 0100"]);
  });

  it("the same list again changes nothing and writes no history row; an empty list clears it", async () => {
    const a = fakeDb({ other_phones: ["305 555 0111"] });
    expect(await updateCompanyDetails(a.db, "u1", CO, body({ other_phones: ["305 555 0111"] }))).toEqual({ changed: 0 });
    expect(a.events).toHaveLength(0);
    await updateCompanyDetails(a.db, "u1", CO, body({ other_phones: [] }));
    expect(a.row.other_phones).toEqual([]);
    expect(a.events).toHaveLength(1);
  });

  it("a save that does not send the field leaves the list alone", async () => {
    const { db, row, updates } = fakeDb({ other_phones: ["305 555 0111"] });
    await updateCompanyDetails(db, "u1", CO, body({ city: "Miami" }));
    expect(row.other_phones).toEqual(["305 555 0111"]);
    expect(updates[0]!.sql).not.toContain("other_phones");
  });

  it("refuses a 13th number, an empty entry, an entry over 60 characters and a non-array", () => {
    const twelve = Array.from({ length: 12 }, (_, i) => `305 555 ${String(1000 + i)}`);
    expect(companyDetailsSchema.safeParse({ other_phones: twelve }).success).toBe(true);
    expect(companyDetailsSchema.safeParse({ other_phones: [...twelve, "305 555 2000"] }).success).toBe(false);
    expect(companyDetailsSchema.safeParse({ other_phones: ["  "] }).success).toBe(false);
    expect(companyDetailsSchema.safeParse({ other_phones: ["x".repeat(61)] }).success).toBe(false);
    expect(companyDetailsSchema.safeParse({ other_phones: "305 555 0100" }).success).toBe(false);
    expect(body({ other_phones: ["  whatsapp: +1 786-838-3479 "] }).other_phones).toEqual(["whatsapp: +1 786-838-3479"]);
  });

  it("phoneKey is the last 10 digits; dedupeOtherPhones is pure", () => {
    expect(phoneKey("whatsapp: +1 786-838-3479")).toBe("7868383479");
    expect(phoneKey("+964 750 600 8000")).toBe("7506008000");
    expect(dedupeOtherPhones(["786 838 3479", "ext only"], "+1 (786) 838-3479")).toEqual(["ext only"]);
  });
});
