import { describe, expect, it } from "vitest";
import { placeHintsFor } from "./phone-place-hints.service.js";

type Place = { country?: string | null; state?: string | null; city?: string | null; website?: string | null };
/** Two tables and the two reads the service makes; any other statement (a write above all) fails the test. */
function fakeDb(companies: Record<string, Place>, people: Record<string, string | null>) {
  const asked: string[] = [];
  const query = async (sql: string, [id]: [string]) => {
    asked.push(sql);
    if (!/^\s*SELECT\b/i.test(sql) || /\b(INSERT|UPDATE|DELETE)\b/i.test(sql)) throw new Error("placeHintsFor must only read");
    const co = /contact_people p/.test(sql) ? people[id] : id;
    return { rows: co && companies[co] ? [companies[co]] : [] };
  };
  return { db: { query } as unknown as Parameters<typeof placeHintsFor>[2], asked };
}
const NONE = { country: null, state: null, city: null, website: null };

describe("PLACE-HINTS-180.3", () => {
  const { db, asked } = fakeDb(
    { fl: { country: " USA ", state: "fl", city: "Plantation  ", website: null }, mx: { country: "México", state: "Nuevo  León", city: null, website: "https://fraiche.com.mx" } },
    { linked: "fl", alone: null });
  it("a company in Plantation FL returns state FL", async () => {
    expect(await placeHintsFor(undefined, "fl", db)).toEqual({ country: "USA", state: "FL", city: "Plantation", website: null });
  });
  it("a person linked to that company returns the same hints", async () => {
    expect(await placeHintsFor("linked", undefined, db)).toEqual(await placeHintsFor(undefined, "fl", db));
  });
  it("a person with company_id null returns all nulls", async () => {
    expect(await placeHintsFor("alone", undefined, db)).toEqual(NONE);
    expect(await placeHintsFor(undefined, undefined, db)).toEqual(NONE);
  });
  it("a company with website https://fraiche.com.mx returns that website unchanged; a state name is not translated", async () => {
    expect(await placeHintsFor(undefined, "mx", db)).toEqual({ country: "México", state: "Nuevo León", city: null, website: "https://fraiche.com.mx" });
  });
  it("only SELECTs were sent", () => { expect(asked.length).toBeGreaterThan(0); });
});
