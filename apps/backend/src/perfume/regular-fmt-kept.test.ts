// L.168 (independent verifier RUN3 R1): the "(regular)" label must survive the column's money format and be in the saved file.
import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { markRegular, reapplyRegularFmt } from "./all-reports.service.js";

describe("L.168 (regular) number format survives", () => {
  it("column format then re-apply → styles.xml carries the label", async () => {
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("T");
    const row = ws.addRow(["x", 51.5]);
    markRegular(row.getCell(2), '"$"#,##0.00" (regular)"');
    ws.getColumn(2).numFmt = '"$"#,##0.00';
    reapplyRegularFmt(ws);
    const buf = await wb.xlsx.writeBuffer();
    const back = new ExcelJS.Workbook(); await back.xlsx.load(buf as ArrayBuffer);
    const c = back.getWorksheet("T")!.getRow(1).getCell(2);
    expect(c.numFmt).toBe('"$"#,##0.00" (regular)"');
    expect(typeof c.value).toBe("number");
  });
});
