import { describe, expect, it } from "vitest";
import { contactWhere, HIDDEN_RESEARCH_SQL, RESEARCH_SQL } from "./contacts.service.js";

// L.177 (owner 12-13-2026 11:46 CT): Research leads hidden everywhere; Leads › Research still opens them; nothing deleted.
describe("L.177 research leads hidden", () => {
  it("every list hides unapproved Research leads by default", () => {
    expect(contactWhere({}).where).toContain(`NOT ${HIDDEN_RESEARCH_SQL}`);
    expect(contactWhere({ role: "customer", stage: "lead" }).where).toContain(`NOT ${HIDDEN_RESEARCH_SQL}`);
    expect(contactWhere({ origin: "leaked" }).where).toContain(`NOT ${HIDDEN_RESEARCH_SQL}`);
  });
  it("Leads › Research, the Deleted tab and a Research campaign still see them", () => {
    const r = contactWhere({ origin: "research" }).where;
    expect(r).toContain(RESEARCH_SQL);
    expect(r).not.toContain(`NOT ${HIDDEN_RESEARCH_SQL}`);
    expect(contactWhere({ stage: "deleted" }).where).not.toContain(`NOT ${HIDDEN_RESEARCH_SQL}`);
    expect(contactWhere({ include_research: true }).where).not.toContain(`NOT ${HIDDEN_RESEARCH_SQL}`);
  });
  it("an approved customer / vendor is never hidden", () => {
    expect(HIDDEN_RESEARCH_SQL.startsWith("(co.approved_at IS NULL AND")).toBe(true);
  });
});
