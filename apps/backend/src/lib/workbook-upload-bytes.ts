/**
 * Magic-byte validation for the workbook-preview upload route.
 * Accepts .xlsx, .xls (BIFF — OLE2 compound file), and .csv.
 * Distinct from spreadsheet-upload-bytes.ts (the contact-upload gate) which rejects .xls.
 */
import { hasZipSpreadsheetMagic, looksLikeCsvText } from "./spreadsheet-upload-bytes.js";

export class WorkbookUploadRejectedError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "WorkbookUploadRejectedError";
    this.code = code;
  }
}

/** OLE2 Compound File Binary header (D0 CF 11 E0 A1 B1 1A E1). */
function hasOle2Magic(buffer: Buffer): boolean {
  if (buffer.length < 8) return false;
  const MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  return MAGIC.every((b, i) => buffer[i] === b);
}

export type WorkbookKind = "xlsx" | "xls" | "csv";

export function validateWorkbookBytes(buffer: Buffer, filename: string): WorkbookKind {
  const lower = filename.toLowerCase();

  if (lower.endsWith(".csv")) {
    if (!looksLikeCsvText(buffer))
      throw new WorkbookUploadRejectedError("csv_magic_mismatch", "File content does not look like CSV text");
    return "csv";
  }

  if (lower.endsWith(".xlsx")) {
    if (!hasZipSpreadsheetMagic(buffer))
      throw new WorkbookUploadRejectedError("xlsx_magic_mismatch", "File content is not a valid XLSX (ZIP) archive");
    return "xlsx";
  }

  if (lower.endsWith(".xls")) {
    if (!hasOle2Magic(buffer))
      throw new WorkbookUploadRejectedError("xls_magic_mismatch", "File content is not a valid XLS (OLE2) workbook");
    return "xls";
  }

  throw new WorkbookUploadRejectedError("unsupported_extension", "Supported: .xlsx, .xls, .csv");
}
