/**
 * Reads .xls BIFF8 workbooks via Python xlrd (maintained, CVE-free).
 * Returns each worksheet as an array of rows, each row an array of raw cell values:
 * - string | number (like SheetJS raw:true) — dates come back as Excel serial numbers
 * - null for empty / error cells
 * - blank rows (all null) are dropped
 *
 * xlrd is vendored at <repo>/apps/backend/vendor/py (installed by the build command:
 *   python3 -m pip install --no-cache-dir --target apps/backend/vendor/py "xlrd==2.0.1"
 * and added to PYTHONPATH so python3 finds it at runtime without a global pip install.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const execFileP = promisify(execFile);

// Absolute path to the vendored Python packages directory.
// At build time: python3 -m pip install --no-cache-dir --target <VENDOR_PY> "xlrd==2.0.1"
const VENDOR_PY = resolve(fileURLToPath(import.meta.url), "../../../vendor/py");

/** Build an env with PYTHONPATH pointing at the vendored xlrd, prepended to any existing PYTHONPATH. */
function pythonEnv(): NodeJS.ProcessEnv {
  const existing = process.env.PYTHONPATH ?? "";
  return { ...process.env, PYTHONPATH: existing ? `${VENDOR_PY}:${existing}` : VENDOR_PY };
}

/** Returns true if python3 + xlrd are available (checks once per process start, cached). */
let _xlrdAvailableCache: boolean | null = null;
export async function checkXlrdAvailable(): Promise<boolean> {
  if (_xlrdAvailableCache !== null) return _xlrdAvailableCache;
  try {
    await execFileP("python3", ["-c", "import xlrd"], { env: pythonEnv(), timeout: 5_000 });
    _xlrdAvailableCache = true;
  } catch {
    _xlrdAvailableCache = false;
  }
  return _xlrdAvailableCache;
}

const PYTHON_SCRIPT = `
import sys, json, xlrd
wb = xlrd.open_workbook(sys.argv[1])
result = []
for sheet in wb.sheets():
    rows = []
    for rx in range(sheet.nrows):
        row = []
        for cx in range(sheet.ncols):
            ct = sheet.cell_type(rx, cx)
            cv = sheet.cell_value(rx, cx)
            if ct == 0 or ct == 6:
                row.append(None)
            elif ct == 1:
                row.append(cv if cv != '' else None)
            elif ct == 2:
                iv = int(cv)
                row.append(iv if cv == iv and abs(cv) < 2**53 else cv)
            elif ct == 3:
                row.append(cv)
            elif ct == 4:
                row.append(1 if cv else 0)
            else:
                row.append(None)
        if any(v is not None for v in row):
            rows.append(row)
    result.append({'name': sheet.name, 'cells': rows})
sys.stdout.write(json.dumps(result))
`.trim();

export type XlsSheet = { name: string; cells: (string | number | null)[][] };

export async function readXlsSheets(buf: Buffer): Promise<XlsSheet[]> {
  const tmp = join(tmpdir(), `xls-${randomBytes(8).toString("hex")}.xls`);
  try {
    await writeFile(tmp, buf);
    const { stdout } = await execFileP("python3", ["-c", PYTHON_SCRIPT, tmp], {
      timeout: 30_000,
      maxBuffer: 32 * 1024 * 1024,
      env: pythonEnv(),
    });
    return JSON.parse(stdout) as XlsSheet[];
  } catch (e) {
    const msg = (e as { stderr?: string; message?: string }).stderr ?? (e as Error).message ?? String(e);
    if (msg.includes("No module named 'xlrd'"))
      throw new Error("xls_reader_unavailable: python3 xlrd is not installed in this environment");
    throw new Error(`xls_read_failed: ${msg.slice(0, 300)}`);
  } finally {
    unlink(tmp).catch(() => {});
  }
}
