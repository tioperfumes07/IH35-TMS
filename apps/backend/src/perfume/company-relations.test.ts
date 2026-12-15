/**
 * ROUND 168.3 — sister companies are linked, never merged. No database: a fake client records every statement.
 * Runs scripts/verify-sister-not-merge.mjs (and its self-test) so a regression fails the suite.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { decideMany, firstAction, linkCompanies, listRelations, proposeRelation, RelationError, voidRelation } from "./company-relations.service.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", OWNER = "33333333-3333-4333-8333-333333333333";

function fake(answer: (sql: string, args: unknown[]) => unknown[] = () => []) {
  const sql: { sql: string; args: unknown[] }[] = [];
  const c = { query: async (q: string, args: unknown[] = []) => { sql.push({ sql: q, args }); const rows = answer(q, args); return { rows, rowCount: rows.length }; } };
  return { c: c as unknown as pg.PoolClient, sql };
}
const live = (q: string) => (q.includes("FROM perfume.contact_companies WHERE id = ANY") ? [{ id: A, name: "RS Trading" }, { id: B, name: "Liberty Perfumes Inc." }] : []);

describe("company relations (ROUND 168.3)", () => {
  it("a relation is not a merge: both companies stay live and keep their own people", async () => {
    const { c, sql } = fake((q) => (q.includes("INSERT INTO perfume.company_relations") ? [{ id: "r1" }] : live(q)));
    const out = await linkCompanies(c, OWNER, B, { related_company_id: A, kind: "same_owner", note: "Harish Rajwani, per Jorge 12-14-2026" });
    expect(out).toEqual({ id: "r1", linked: true });
    const all = sql.map((s) => s.sql).join("\n");
    expect(all).not.toMatch(/UPDATE perfume\.contact_companies|merged_into_id\s*=|UPDATE perfume\.contact_people/);
    const ins = sql.find((s) => s.sql.includes("INSERT INTO perfume.company_relations"))!;
    expect(ins.args.slice(0, 2)).toEqual([A, B]); // stored once, lower id first: both sides read the same row
    expect(all).toMatch(/UPDATE perfume\.duplicate_candidates SET status = 'dismissed'/); // never suggested as duplicates again
  });
  it("a company cannot be its own sister, and both must be live", async () => {
    await expect(linkCompanies(fake().c, OWNER, A, { related_company_id: A, kind: "sister" })).rejects.toBeInstanceOf(RelationError);
    await expect(linkCompanies(fake(() => []).c, OWNER, A, { related_company_id: B, kind: "sister" })).rejects.toMatchObject({ code: "not_found" });
  });
  it("the engine only proposes: status 'proposed', proposed_by 'engine', nothing linked", async () => {
    const { c, sql } = fake((q) => (q.includes("INSERT INTO perfume.company_relations") ? [{ id: "p1" }] : live(q)));
    expect(await proposeRelation(c, { company_id: A, related_company_id: B, kind: "sister", evidence: "same number printed in both companies' mail" })).toEqual({ proposed: true, id: "p1" });
    const ins = sql.find((s) => s.sql.includes("INSERT INTO perfume.company_relations"))!;
    expect(ins.sql).toMatch(/'proposed', \$4, \$5, 'engine'/);
    expect(ins.sql).not.toMatch(/'linked'/);
  });
  it("voided relations disappear from the card; voiding never deletes", async () => {
    const { c, sql } = fake(() => []);
    await listRelations(c, A);
    expect(sql[0]!.sql).toMatch(/r\.voided_at IS NULL/);
    const v = fake((q) => (q.startsWith("UPDATE perfume.company_relations SET voided_at") ? [{ company_id: A, related_company_id: B }] : []));
    expect(await voidRelation(v.c, OWNER, "r1", "not related")).toEqual({ id: "r1", voided: true });
    expect(v.sql.map((s) => s.sql).join("\n")).not.toMatch(/DELETE/);
  });
  it("parent / subsidiary read from each side", async () => {
    const { c } = fake(() => [{ id: "r1", company_id: A, other_id: B, other_name: "B", kind: "parent", status: "linked" }]);
    expect((await listRelations(c, A))[0]!.kind).toBe("parent");
    const { c: c2 } = fake(() => [{ id: "r1", company_id: A, other_id: A, other_name: "A", kind: "parent", status: "linked" }]);
    expect((await listRelations(c2, B))[0]!.kind).toBe("subsidiary");
  });
  it("the duplicate finder offers 'Link as sister companies' first when names or own domains differ", () => {
    expect(firstAction({ name: "RS Trading" }, { name: "Liberty Perfumes Inc." })).toBe("sister");
    expect(firstAction({ name: "Acme", domain: "acme.com" }, { name: "Acme", domain: "acme.mx" })).toBe("sister");
    expect(firstAction({ name: "Acme Perfumes LLC", domain: "gmail.com" }, { name: "ACME PERFUMES", domain: "acmeperfumes.com" })).toBe("merge");
  });
  it("ROUND 174.3: Link all turns proposals into links — nothing merged; one already decided is skipped, never fails the rest", async () => {
    const { c, sql } = fake((q, args) => {
      if (q.includes("FOR UPDATE") && q.includes("WHERE id = $1::uuid")) return args[0] === "done" ? [{ company_id: A, related_company_id: B, kind: "sister", status: "linked" }] : [{ company_id: A, related_company_id: B, kind: "sister", status: "proposed" }];
      if (q.includes("WHERE company_id = $1::uuid AND related_company_id = $2::uuid AND voided_at IS NULL FOR UPDATE")) return [{ id: "p1", status: "proposed" }];
      return live(q);
    });
    expect(await decideMany(c, OWNER, ["p1", "done", "p1"], "link")).toEqual({ decided: 1, skipped: 1, decision: "link" });
    const all = sql.map((s) => s.sql).join("\n");
    expect(all).toMatch(/SET status = 'linked'/);
    expect(all).not.toMatch(/merged_into_id\s*=|UPDATE perfume\.contact_people|DELETE/);
  });
  it("guard verify-sister-not-merge passes and its self-test catches every plant", () => {
    for (const args of [[], ["--selftest"]]) {
      const r = spawnSync(process.execPath, [path.join(ROOT, "scripts/verify-sister-not-merge.mjs"), ...args], { cwd: ROOT, encoding: "utf8" });
      expect(r.status, r.stderr || r.stdout).toBe(0);
    }
  }, 60_000);
});
