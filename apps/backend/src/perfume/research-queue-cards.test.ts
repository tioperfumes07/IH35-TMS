import { describe, expect, it } from "vitest";
import { sameAsOnFile } from "./contact-match.rules.js";
import { addressLine, buildCards, type CardRow } from "./research-queue-cards.service.js";
import type { OnProfile } from "./research-reconcile.service.js";

// ROUND 167.1 — owner 12-14-2026: Vanity Trading Inc. was five rows of "Needs your eye", and its phone row asked about
// "732-515-9357" against "+1 (732) 515-9357", the same number.
const row = (id: string, kind: string, value: string, over: Partial<CardRow> = {}): CardRow =>
  ({ id, company_id: "v1", company: "Vanity Trading Inc.", kind, value, source_type: "owner_mail", source_url: "", score: 60, reason: null, ...over });
const profile = (fields: Record<string, unknown>, people: OnProfile["people"] = [], other_phones: string[] = []): OnProfile => ({ fields, other_phones, people });

describe("sameAsOnFile — never queue a value equal to the one on file", () => {
  it("phone: last 10 digits", () => {
    expect(sameAsOnFile("phone", "732-515-9357", ["+1 (732) 515-9357"])).toBe(true);
    expect(sameAsOnFile("phone", "732-515-9358", ["+1 (732) 515-9357"])).toBe(false);
  });
  it("address: case, punctuation and street words", () => {
    expect(sameAsOnFile("address", "125 NEW FIELD AVE", ["125 New Field Avenue"])).toBe(true);
    expect(sameAsOnFile("address", "125 New Field Ave., Fl 2", ["125 new field avenue floor 2"])).toBe(true);
    expect(sameAsOnFile("address", "125 New Field Ave, Edison NJ", ["1 Wall Street, New York"])).toBe(false);
  });
  it("city / state / country / website / names", () => {
    expect(sameAsOnFile("city", "EDISON", ["Edison"])).toBe(true);
    expect(sameAsOnFile("city", "Querétaro", ["QUERETARO"])).toBe(true);
    expect(sameAsOnFile("country", "USA", ["United States"])).toBe(true);
    expect(sameAsOnFile("website", "https://www.vanity.test/contact", ["vanity.test"])).toBe(true);
    expect(sameAsOnFile("company_name", "JOSÉ PÉREZ", ["Jose Perez"])).toBe(true);
    expect(sameAsOnFile("phone", "732-515-9357", [null, ""])).toBe(false);
  });
});

describe("buildCards — one card per company", () => {
  const on = new Map([["v1", profile({ name: "Vanity Trading Inc.", phone: "+1 (732) 515-9357", address: null, city: null, state: null, country: null })]]);
  const vanity = [row("r1", "state", "NJ"), row("r2", "city", "EDISON"), row("r3", "address", "125 NEW FIELD AVE"), row("r4", "phone", "732-515-9357"),
    row("r5", "country", "USA")];

  it("Vanity Trading's five rows are ONE card with ONE address line; the same phone is not asked", () => {
    const { cards, hidden } = buildCards(vanity, on);
    expect(cards).toHaveLength(1);
    expect(hidden).toBe(1);
    const lines = cards[0]!.lines;
    expect(lines.map((l) => l.group)).toEqual(["address"]);
    expect(lines[0]!.found).toBe("125 NEW FIELD AVE, EDISON, NJ, USA");
    expect(lines[0]!.candidate_ids.sort()).toEqual(["r1", "r2", "r3", "r5"]);
    expect(cards[0]!.values).toBe(4);
  });

  it("a different address on file stays a question (conflict), shown as the address on file", () => {
    const m = new Map([["v1", profile({ address: "1 Wall Street", city: "New York", state: "NY", country: "USA" })]]);
    const { cards } = buildCards([row("a", "address", "125 New Field Ave"), row("b", "city", "Edison")], m);
    expect(cards[0]!.lines).toHaveLength(1);
    expect(cards[0]!.lines[0]!.conflict).toBe(true);
    expect(cards[0]!.lines[0]!.on_file).toBe("1 Wall Street, New York, NY, USA");
  });

  it("one company never appears twice; the same number in two formats is one line; order is score then missing", () => {
    const m = new Map([["v1", profile({ phone: null })], ["k2", profile({ phone: null, address: "x", website: "y" }, [{ name: "Ana Ruiz", title: null }])]]);
    const { cards } = buildCards([row("p1", "phone", "732 515 1111"), row("p2", "phone", "+1 732-515-1111"), row("q", "website", "https://v.test", { score: 50 }),
      row("k", "phone", "1", { company_id: "k2", company: "Kappa", score: 60 })], m);
    expect(cards.map((c) => c.company)).toEqual(["Vanity Trading Inc.", "Kappa"]);
    expect(new Set(cards.map((c) => c.company_id)).size).toBe(cards.length);
    const phones = cards[0]!.lines.filter((l) => l.group === "phone");
    expect(phones).toHaveLength(1);
    expect(phones[0]!.candidate_ids).toEqual(["p1", "p2"]);
    for (const c of cards) expect(c.lines.filter((l) => l.group === "address").length).toBeLessThanOrEqual(1);
  });

  it("a person already on file is not asked; a new one is, and cannot be applied as a field", () => {
    const m = new Map([["v1", profile({}, [{ name: "José Pérez", title: null }])]]);
    const { cards, hidden } = buildCards([row("n1", "person_name", "Jose Perez"), row("n2", "person_name", "Ana Ruiz")], m);
    expect(hidden).toBe(1);
    expect(cards[0]!.lines.map((l) => [l.found, l.can_apply])).toEqual([["Ana Ruiz", false]]);
  });

  it("addressLine writes an address the way it is written", () => {
    expect(addressLine({ address: "125 New Field Ave", city: "Edison", state: "NJ", zip: "08837", country: "USA" })).toBe("125 New Field Ave, Edison, NJ 08837, USA");
    expect(addressLine({})).toBe("");
  });
});
