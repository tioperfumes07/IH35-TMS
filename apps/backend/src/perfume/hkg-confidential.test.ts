/** Ricardo (HKG) 2026-11-23: nothing sent to a customer names HKG, carries an HKG email, or an HK item number. */
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { HKG_EMAIL_SQL, hkgReferenceIn, isHkgEmail } from "./hkg-confidential.js";
import { assertNoHkgReference } from "./mail/send.js";

describe("HKG confidentiality", () => {
  it("finds HKG references in text and HKG addresses", () => {
    for (const t of ["Prices from HKG", "hk global trading ltd", "write rarbelaez@hkgdutyfree.com", "HKG Duty Free stock", "An ARWA Group Company"]) expect(hkgReferenceIn(t)).not.toBeNull();
    for (const t of ["TIO Perfumes wholesale list", "CH LA BOMBA INTENSA EDP 80ML", "HUGO BOSS 100ML", "Hk-Ricardo"]) expect(hkgReferenceIn(t)).toBeNull();
    expect(isHkgEmail("RArbelaez@HKGDutyFree.com")).toBe(true);
    expect(isHkgEmail("buyer@mail.hkdutyfree.com")).toBe(true);
    expect(isHkgEmail("hkundnani@hotmail.com")).toBe(false);
    expect(HKG_EMAIL_SQL("e")).toContain("@hkgdutyfree.com");
  });

  it("refuses a send whose subject, body, attachment name or Excel text names HKG", async () => {
    const ok = { subject: "TIO list", body: "Hello", attachments: [] };
    await expect(assertNoHkgReference(ok)).resolves.toBeUndefined();
    await expect(assertNoHkgReference({ ...ok, subject: "HKG prices" })).rejects.toMatchObject({ code: "hkg_reference" });
    await expect(assertNoHkgReference({ ...ok, body: "Contact rarbelaez@hkgdutyfree.com" })).rejects.toMatchObject({ code: "hkg_reference" });
    await expect(assertNoHkgReference({ ...ok, attachments: [{ fileName: "HKG list.xlsx", mimeType: "x", content: Buffer.from("") }] as never })).rejects.toMatchObject({ code: "hkg_reference" });
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("List"); ws.addRow(["Item", "Price"]); ws.addRow(["DIOR SAUVAGE", 70]); ws.addRow(["Source: HK Global Trading"]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    await expect(assertNoHkgReference({ ...ok, attachments: [{ fileName: "list.xlsx", mimeType: "x", content: buf }] as never })).rejects.toThrow(/sheet List, cell A3/);
    const clean = new ExcelJS.Workbook(); clean.addWorksheet("List").addRow(["DIOR SAUVAGE", 70]);
    await expect(assertNoHkgReference({ ...ok, attachments: [{ fileName: "list.xlsx", mimeType: "x", content: Buffer.from(await clean.xlsx.writeBuffer()) }] as never })).resolves.toBeUndefined();
  });
});
