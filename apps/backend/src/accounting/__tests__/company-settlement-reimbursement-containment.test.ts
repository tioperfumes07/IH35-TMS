import { describe, expect, it } from "vitest";
import { reimbursementCentsAlreadyInLoadExpenses } from "../company-settlement-report.service.js";

const LOAD = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";
const LUMP = "Load 13659: Always Track load file driver reimbursed expense shortfall, not a card swipe";

describe("reimbursementCentsAlreadyInLoadExpenses", () => {
  it("omits reimbursement cents the shortfall lump already holds, and no more", () => {
    const contained = reimbursementCentsAlreadyInLoadExpenses(
      [
        { load_id: LOAD, line_type: "reimbursement", amount_cents: 1299 },
        { load_id: LOAD, line_type: "reimbursement", amount_cents: 500 },
        { load_id: OTHER, line_type: "reimbursement", amount_cents: 4000 },
        { load_id: null, line_type: "reimbursement", amount_cents: 900 },
        { load_id: LOAD, line_type: "deduction", amount_cents: 3000 },
      ],
      [
        { load_id: LOAD, description: LUMP, amount_cents: 1500 },
        { load_id: OTHER, description: "a different receipt", amount_cents: 90000 },
      ],
    );
    expect(contained).toBe(1500);
  });

  it("does not treat a larger unrelated expense as containing the reimbursement", () => {
    const contained = reimbursementCentsAlreadyInLoadExpenses(
      [{ load_id: LOAD, line_type: "reimbursement", amount_cents: 2200 }],
      [{ load_id: LOAD, description: "[SC 5787] Flying 2495WILLAMS AVE LIMON,CO", amount_cents: 12351 }],
    );
    expect(contained).toBe(0);
  });

  it("keeps a reimbursement that has no expense on the load", () => {
    const contained = reimbursementCentsAlreadyInLoadExpenses(
      [{ load_id: LOAD, line_type: "reimbursement", amount_cents: 53126 }],
      [],
    );
    expect(contained).toBe(0);
  });
});
