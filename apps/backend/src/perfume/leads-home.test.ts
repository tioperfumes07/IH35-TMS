import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildPgClientConfig } from "../lib/pg-connection-options.js";
import { ensureIntegrationPrerequisites } from "../../test-helpers/db-fixture.js";
import { leadsHome } from "./leads-home.service.js";

describe.skipIf(process.env.GITHUB_ACTIONS !== "true")("leadsHome — combined CTE replaces 7 serial queries (real Postgres, rolled back)", () => {
  let db: pg.Client;
  beforeAll(async () => {
    await ensureIntegrationPrerequisites();
    db = new pg.Client(buildPgClientConfig(process.env.DATABASE_URL!));
    await db.connect();
    await db.query("BEGIN");
    await db.query("SET LOCAL app.bypass_rls = 'lucia'");
  });
  afterAll(async () => { await db?.query("ROLLBACK").catch(() => {}); await db?.end().catch(() => {}); });

  it("returns all required kpi fields with correct types", async () => {
    const h = await leadsHome(db as never);
    expect(h.as_of).toBeTruthy();
    const k = h.kpis;
    expect(typeof k.leads).toBe("number");
    expect(typeof k.approval_waiting).toBe("number");
    expect(typeof k.leads_phone).toBe("number");
    expect(typeof k.leads_email).toBe("number");
    expect(typeof k.leads_leaked).toBe("number");
    expect(typeof k.leads_research).toBe("number");
    expect(typeof k.approved_customers).toBe("number");
    expect(typeof k.approved_vendors).toBe("number");
    expect(typeof k.needs_email).toBe("number");
    expect(typeof k.unclassified).toBe("number");
    expect(typeof k.phone_total).toBe("number");
    expect(typeof k.phone_unassigned).toBe("number");
    expect(typeof k.phone_unassigned_with_email).toBe("number");
    expect(typeof k.emails_to_assign).toBe("number");
    expect(typeof k.people).toBe("number");
    expect(k.needs_email).toBeGreaterThanOrEqual(0);
    expect(k.leads).toBeGreaterThanOrEqual(0);
    expect(k.people).toBeGreaterThanOrEqual(0);
  });

  it("by_country is an array of ≤12 rows", async () => {
    const h = await leadsHome(db as never);
    expect(Array.isArray(h.by_country)).toBe(true);
    expect(h.by_country.length).toBeLessThanOrEqual(12);
    if (h.by_country.length > 0) {
      expect(typeof h.by_country[0]!.country).toBe("string");
      expect(typeof h.by_country[0]!.leads).toBe("number");
      expect(typeof h.by_country[0]!.approved).toBe("number");
    }
  });

  it("weeks has 12 entries in ascending order", async () => {
    const h = await leadsHome(db as never);
    expect(Array.isArray(h.weeks)).toBe(true);
    expect(h.weeks.length).toBe(12);
    for (const w of h.weeks) {
      expect(typeof w.week).toBe("string");
      expect(typeof w.added).toBe("number");
      expect(typeof w.approved).toBe("number");
    }
    // ascending order
    for (let i = 1; i < h.weeks.length; i++) {
      expect(h.weeks[i]!.week >= h.weeks[i - 1]!.week).toBe(true);
    }
  });

  it("by_source has ≤10 rows", async () => {
    const h = await leadsHome(db as never);
    expect(Array.isArray(h.by_source)).toBe(true);
    expect(h.by_source.length).toBeLessThanOrEqual(10);
    if (h.by_source.length > 0) {
      expect(typeof h.by_source[0]!.source).toBe("string");
      expect(typeof h.by_source[0]!.n).toBe("number");
    }
  });
});
