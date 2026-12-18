import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { beforeFromReason, historySays, reversalBody, reverseSweepWrites } from "./phone-sweep-reversal.service.js";

// ROUND 180.7D — one person phone the sweep turned from "+1 713 555 0101" into "+527135550101" (made-up number).
const CO = "11111111-1111-4111-8111-111111111111", PID = "22222222-2222-4222-8222-222222222222", CID = "33333333-3333-4333-8333-333333333333";
const BEFORE = "+1 713 555 0101", AFTER = "+527135550101";
const REASON = `ROUND 180.2: on file "${BEFORE}"; both plans; country MX`;

function fake(o: { ledger?: number; events?: unknown[]; phones?: string[] } = {}) {
  const writes: Array<{ sql: string; params: unknown[] }> = [];
  let phones = o.phones ?? ["+1 956 555 0199", AFTER];
  const query = async (sql: string, params: unknown[] = []) => {
    const s = sql.replace(/\s+/g, " ").trim();
    if (/^SELECT id::text, person_id::text, reason FROM perfume\.research_candidates/.test(s))
      return { rows: Array.from({ length: o.ledger ?? 1 }, () => ({ id: CID, person_id: PID, reason: REASON })) };
    if (/^SELECT detail FROM perfume\.lead_events/.test(s)) return { rows: (o.events ?? [{ phones: { from: ["+1 956 555 0199", BEFORE], to: ["+1 956 555 0199", AFTER] } }]).map((detail) => ({ detail })) };
    if (/^SELECT NULL AS phone, phones AS list FROM perfume\.contact_people/.test(s)) return { rows: [{ phone: null, list: phones }] };
    if (/^SELECT .* FROM perfume\.contact_people WHERE id = \$1::uuid AND archived_at IS NULL$/.test(s))
      return { rows: [{ id: PID, company_id: CO, name: "N", title: null, title_id: null, division: null, email: null, other_emails: [], phones, role: null }] };
    if (/^SAVEPOINT|^RELEASE|^ROLLBACK/.test(s)) return { rows: [] };
    writes.push({ sql: s, params });
    if (/^UPDATE perfume\.contact_people/.test(s)) { phones = params[5] as string[]; return { rows: [{ id: PID, company_id: CO, name: "N", phones }] }; }
    return { rows: [], rowCount: 1 };
  };
  return { c: { query } as never, writes, phones: () => phones };
}
const body = (dry_run: boolean) => reversalBody.parse({ dry_run, targets: [{ company_id: CO, value: AFTER }] });

describe("ROUND 180.7D phone-sweep reversal", () => {
  it("reads the before value from the sweep's own ledger reason and its history event", () => {
    expect(beforeFromReason(REASON)).toBe(BEFORE);
    expect(beforeFromReason("something else")).toBeNull();
    expect(historySays({ phones: { from: ["a", BEFORE], to: ["a", AFTER] } }, BEFORE, AFTER)).toBe(true);
    expect(historySays({ phones: { from: [BEFORE], to: ["+15550000000"] } }, BEFORE, AFTER)).toBe(false);
  });
  it("dry run is the default and writes nothing", async () => {
    expect(reversalBody.parse({ targets: [{ company_id: CO, value: AFTER }] }).dry_run).toBe(true);
    const f = fake();
    const r = await reverseSweepWrites(f.c, "u", body(true));
    expect(r.counts).toEqual({ would_restore: 1 });
    expect(r.rows[0]).toMatchObject({ before: BEFORE, history: "agrees", candidate_id: CID, person_id: PID });
    expect(f.writes).toEqual([]);
  });
  it("live: the value goes back IN PLACE, the other number is kept, the ledger row is rejected with the reason", async () => {
    const f = fake();
    const r = await reverseSweepWrites(f.c, "u", body(false));
    expect(r.counts).toEqual({ restored: 1 });
    expect(f.phones()).toEqual(["+1 956 555 0199", BEFORE]);
    const led = f.writes.find((w) => /^UPDATE perfume\.research_candidates SET decision/.test(w.sql))!;
    expect(led.params.slice(0, 2)).toEqual([CID, "rejected"]);
    expect(String(led.params[2])).toContain(`reversed to "${BEFORE}"`);
    expect(f.writes.some((w) => /DELETE/i.test(w.sql))).toBe(false);
  });
  it("refuses: no ledger row, two ledger rows, history disagrees, history unreadable (live), value gone, before already on file", async () => {
    const st = async (o: Parameters<typeof fake>[0], dry = false) => { const f = fake(o); const r = await reverseSweepWrites(f.c, "u", body(dry)); return [r.rows[0]!.status, f.writes.length]; };
    expect(await st({ ledger: 0 })).toEqual(["no_ledger_row", 0]);
    expect(await st({ ledger: 2 })).toEqual(["several_ledger_rows", 0]);
    expect(await st({ events: [{ phones: { from: ["x"], to: [AFTER] } }] })).toEqual(["history_disagrees", 0]);
    expect(await st({ events: [] })).toEqual(["history_not_readable", 0]);
    expect(await st({ phones: ["+1 956 555 0199"] })).toEqual(["not_on_record", 0]);
    expect(await st({ phones: [BEFORE, AFTER] })).toEqual(["before_also_on_file", 0]);
  });
  it("the engine's route is a fixed dry run; the owner's route is owner-only", () => {
    const eng = fs.readFileSync(new URL("./research-engine.routes.ts", import.meta.url), "utf8");
    const own = fs.readFileSync(new URL("./contacts.routes.ts", import.meta.url), "utf8");
    expect(eng).toMatch(/reverseSweepWrites\(c, uid, \{ \.\.\.b\.data, dry_run: true \}\)/);
    expect(/resolve-regions\/reverse"[\s\S]{0,200}const uid = await ownerOnly\(req, reply\)/.test(own)).toBe(true);
  });
});
