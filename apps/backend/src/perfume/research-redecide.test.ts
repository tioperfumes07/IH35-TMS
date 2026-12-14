/** ROUND 140.3 — re-decide the queue: a. person title, b. social link, c. same value after normalisation, d. why not written. */
import { describe, expect, it } from "vitest";
import { notWrittenReason, reasonClass, redecideField, redecidePerson, redecideQueue, redecideTitle } from "./research-ledger.service.js";

const LIVE = { archived: false, merged_into: null };
const PEOPLE = [{ name: "José Pérez", title: "Purchasing Manager" }, { name: "Ana Ruiz", title: null }];

describe("a. person title", () => {
  it("same person and same title confirms the title on file", () => {
    expect(redecideTitle("Jose Perez — purchasing manager", PEOPLE)).toEqual({ decision: "applied", reason: "confirms the title on file", rule: "title" });
  });
  it("person on file with a blank title stays queued, saying so", () => {
    expect(redecideTitle("Ana Ruiz — Owner", PEOPLE)).toEqual({ decision: "queued", reason: "title found for Ana Ruiz, blank on file", rule: "title" });
  });
  it("person not on file stays queued", () => {
    expect(redecideTitle("Luis Mora — CEO", PEOPLE)).toEqual({ decision: "queued", reason: "person not on file", rule: "title" });
  });
  it("a different title is never applied: both titles are shown", () => {
    expect(redecideTitle("José Pérez — Chief Executive", PEOPLE)).toMatchObject({ decision: "queued", reason: "found title Chief Executive for José Pérez; on file Purchasing Manager" });
  });
});

describe("b. facebook / instagram", () => {
  it("equal link confirms; blank is not yet written; different shows both", () => {
    expect(redecideField("facebook", "https://www.facebook.com/RosaPerfumes/", "facebook.com/RosaPerfumes", LIVE)).toMatchObject({ decision: "applied", reason: "confirms the value on file", rule: "social" });
    expect(redecideField("instagram", "https://instagram.com/rosa", null, LIVE)).toEqual({ decision: "queued", reason: "found, not yet written", rule: "social" });
    expect(redecideField("facebook", "https://facebook.com/rosa", "https://facebook.com/other", LIVE)).toMatchObject({ decision: "queued", reason: "found https://facebook.com/rosa; on file https://facebook.com/other" });
  });
});

describe("c. found <value>; on file <value>", () => {
  it("equal after normalisation confirms the value on file", () => {
    expect(redecideField("phone", "714.827.6186", "+1 (714) 827-6186", LIVE).decision).toBe("applied");
    expect(redecideField("website", "https://www.pyd.es/contacto", "www.pyd.es", LIVE).decision).toBe("applied");
    expect(redecideField("country", "United States", "USA", LIVE).decision).toBe("applied");
    expect(redecideField("address", "430 W 18th Street, Hialeah, FL, 33010", "430 W 18th St", LIVE).decision).toBe("applied");
  });
  it("a really different value stays queued with both values", () => {
    expect(redecideField("phone", "714-827-6168", "(714) 827-6186", LIVE)).toEqual({ decision: "queued", reason: "found 714-827-6168; on file (714) 827-6186", rule: "field" });
    expect(redecideField("address", "320 Roebling St #111", "320 Roebling St #205", LIVE).decision).toBe("queued");
  });
});

describe("d. why a value was not written", () => {
  it("names the cause", () => {
    expect(notWrittenReason(LIVE)).toBe("found, not yet written: never applied");
    expect(notWrittenReason({ archived: true, merged_into: null })).toBe("found, not written: the company is archived");
    expect(notWrittenReason({ archived: false, merged_into: "Rosa Perfumes Inc" })).toMatch(/merged into "Rosa Perfumes Inc"/);
    expect(redecideField("phone", "787-269-2656", null, LIVE)).toEqual({ decision: "queued", reason: "found, not yet written: never applied", rule: "field" });
    expect(redecidePerson("Ana Ruiz", PEOPLE, LIVE).decision).toBe("applied");
    expect(redecidePerson("Luis Mora", PEOPLE, LIVE)).toEqual({ decision: "queued", reason: "person not on file: never applied", rule: "person" });
  });
});

describe("redecideQueue", () => {
  const row = (id: string, kind: string, value: string, on_file: string | null, reason: string) =>
    ({ id, company_id: "c1", kind, value, reason, archived: false, merged_into: null, target_id: "c1", on_file, on_file_name: "Rosa Perfumes" });
  const rows = [
    row("1", "phone", "714.827.6186", "(714) 827-6186", "found 714.827.6186; on file (714) 827-6186"),
    row("2", "phone", "714-827-6168", "(714) 827-6186", "found 714-827-6168; on file (714) 827-6186"),
    row("3", "person_title", "José Pérez — Purchasing Manager", null, "found; the on-file sources carry no person title field to compare with"),
    row("4", "facebook", "https://facebook.com/rosa", null, "found; the on-file sources carry no facebook field to compare with"),
    row("5", "city", "Miami", null, "found, not yet written"),
    { ...row("6", "phone", "1", null, "x"), company_id: null, target_id: null },
  ];
  const db = () => {
    const updates: unknown[][] = [];
    const query = async (sql: string, params: unknown[] = []) => {
      if (/FROM perfume\.research_candidates rc/.test(sql)) return { rows, rowCount: rows.length };
      if (/FROM perfume\.contact_people/.test(sql)) return { rows: PEOPLE.map((p) => ({ company_id: "c1", ...p })), rowCount: 2 };
      if (/^UPDATE perfume\.research_candidates SET decision = \$2, reason = \$3, decided_at = now\(\), decided_by = \$4 WHERE id = \$1::uuid$/.test(sql.trim())) { updates.push(params); return { rows: [], rowCount: 1 }; }
      throw new Error(`unexpected statement: ${sql.slice(0, 80)}`);
    };
    return { c: { query } as never, updates };
  };

  it("dry run counts and changes nothing", async () => {
    const { c, updates } = db();
    const r = await redecideQueue(c, "u1", { dry_run: true });
    expect(updates).toHaveLength(0);
    expect(r).toMatchObject({ examined: 6, to_applied: 2, reason_changed: 2, unchanged: 2, skipped_no_company: 1, queue_after: 4, applied_by_rule: { field: 1, title: 1 } });
    expect(r.queue_after_by_reason).toEqual({ "found <value>; on file <value>": 1, "found, not yet written": 1, "found, not yet written: never applied": 1, x: 1 });
  });
  it("the real run writes only decision and reason", async () => {
    const { c, updates } = db();
    await redecideQueue(c, "u1", { dry_run: false });
    expect(updates.map((u) => [u[0], u[1], u[2]])).toEqual([
      ["1", "applied", "confirms the value on file"], ["3", "applied", "confirms the title on file"],
      ["4", "queued", "found, not yet written"], ["5", "queued", "found, not yet written: never applied"],
    ]);
  });
  it("counts reasons without their values", () => {
    expect(reasonClass("found title CEO for Ana; on file Owner")).toBe("found title <x> for <name>; on file <y>");
    expect(reasonClass("title found for Ana Ruiz, blank on file")).toBe("title found for <name>, blank on file");
  });
});
