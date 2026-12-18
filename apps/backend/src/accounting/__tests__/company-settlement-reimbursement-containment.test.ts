import { describe, expect, it } from "vitest";
import {
  namedLineDocumentCentsAlreadyInLoadLump,
  namedLineDocumentsContainedInLoadLumpCte,
  reimbursementCentsAlreadyInLoadExpenses,
} from "../company-settlement-report.service.js";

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

const SL = "Load 13798: Always Track driver_reimb_exp \"Loves\" AWT-SL-5903-13798-6582-1";
const SL2 = "Load 13798: Always Track driver_reimb_exp \"Loves\" AWT-SL-5903-13798-2500-2";

describe("namedLineDocumentCentsAlreadyInLoadLump", () => {
  it("omits named AWT-SL- cents the load-file lump already holds", () => {
    const contained = namedLineDocumentCentsAlreadyInLoadLump([
      { load_id: LOAD, description: LUMP, amount_cents: 12386, vendor_document_number: "AWT-LOAD-FILE-13798-EXP" },
      { load_id: LOAD, description: SL, amount_cents: 6582, vendor_document_number: "AWT-SL-5903-13798-6582-1" },
      { load_id: LOAD, description: SL2, amount_cents: 2500, vendor_document_number: "AWT-SL-5903-13798-2500-2" },
    ]);
    expect(contained).toBe(9082);
  });

  it("keeps a named document whose load has no shortfall lump", () => {
    const contained = namedLineDocumentCentsAlreadyInLoadLump([
      { load_id: LOAD, description: "Load 13727: Always Track driver_reimb_exp \"scale\" AWT-SL-5874-13727-4039-1", amount_cents: 4039, vendor_document_number: "AWT-SL-5874-13727-4039-1" },
      { load_id: LOAD, description: "Load 13727: Always Track driver_reimb_exp \"Miscellaneous Expense\" AWT-REIMB-13727-27435", amount_cents: 27435, vendor_document_number: "AWT-REIMB-13727-27435" },
    ]);
    expect(contained).toBe(0);
  });

  it("keeps the cents a partial overlap does not hold", () => {
    const contained = namedLineDocumentCentsAlreadyInLoadLump([
      { load_id: LOAD, description: LUMP, amount_cents: 5000, vendor_document_number: "AWT-LOAD-FILE-1-EXP" },
      { load_id: LOAD, description: SL, amount_cents: 9000, vendor_document_number: "AWT-SL-1-9000-1" },
    ]);
    expect(contained).toBe(5000);
  });

  it("does not drop an AWT-REIMB remainder that sits beside a smaller named line", () => {
    const contained = namedLineDocumentCentsAlreadyInLoadLump([
      { load_id: LOAD, description: LUMP, amount_cents: 10000, vendor_document_number: "AWT-LOAD-FILE-1-EXP" },
      { load_id: LOAD, description: SL, amount_cents: 3000, vendor_document_number: "AWT-SL-1-3000-1" },
      { load_id: LOAD, description: "Load 1: Always Track driver_reimb_exp \"Miscellaneous Expense\" AWT-REIMB-1-7000", amount_cents: 7000, vendor_document_number: "AWT-REIMB-1-7000" },
    ]);
    expect(contained).toBe(3000);
  });

  it("does not treat the lump row or an unrelated AWT document as a second named line", () => {
    const contained = namedLineDocumentCentsAlreadyInLoadLump([
      { load_id: LOAD, description: "Load 13646: Always Track line \"Loves\" Driver Reimbursement-Scale Expense driver reimbursed expense shortfall", amount_cents: 1525, vendor_document_number: "AWT-LINE-13646-SCALE-1525" },
      { load_id: LOAD, description: "Relay fuel fill", amount_cents: 51859, vendor_document_number: "AWT-LOAD-FILE-13583-FUEL" },
    ]);
    expect(contained).toBe(0);
  });

  it("does not use another load's lump", () => {
    const contained = namedLineDocumentCentsAlreadyInLoadLump([
      { load_id: OTHER, description: LUMP, amount_cents: 20000, vendor_document_number: "AWT-LOAD-FILE-2-EXP" },
      { load_id: LOAD, description: SL, amount_cents: 1525, vendor_document_number: "AWT-SL-1-1525-1" },
    ]);
    expect(contained).toBe(0);
  });

  it("names only AWT-SL- in the SQL twin", () => {
    const sql = namedLineDocumentsContainedInLoadLumpCte();
    expect(sql).toContain("AWT-SL-");
    expect(sql).toContain("LEAST");
    expect(sql).not.toContain("AWT-%");
    expect(sql).toContain("driver reimbursed expense shortfall");
  });
});
