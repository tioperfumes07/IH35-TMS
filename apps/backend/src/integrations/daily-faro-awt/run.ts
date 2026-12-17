/**
 * Daily Faro purchase-report pull and Always Track settlement / load / expense pull.
 *
 * One function for the 07:00 Chicago cron and for POST /api/v1/integrations/faro-awt-daily/run.
 * A source whose portal login is missing fails closed: no fetch, no writer, no money row.
 * A configured source signs in, keeps the session, and hands that day's downloaded reports to the
 * existing writers. The files are in-memory buffers. A writer refusal is
 * recorded and the next row continues. A closed settlement is not reopened.
 */
import { createExpenseInClientTx, createExpenseBodySchema } from "../../accounting/expense-writer.service.js";
import { withCompanyScope } from "../../accounting/db-scope.js";
import { importAlwaysTrackLoadHistory } from "../../dispatch/alwaystrack-load-history-import.service.js";
import { postSignedSettlementAsSigned, type SignedSettlement } from "../../driver-finance/settlement-creator-post-as-signed.js";
import { seedFaroPurchaseReport, type FaroSeedResult } from "../../factoring/faro-purchase-report-seed.service.js";
import { addBusinessDateDays, companyBusinessDate } from "../../lib/company-business-date.js";
import { SYSTEM_ACTOR_USER_ID } from "../../lib/system-actor.js";
import { USMCA_OPERATING_COMPANY_ID } from "../relay-payments/relay-usmca-date-floor.js";
import { ALWAYSTRACK_PORTAL_LOGIN_KEYS, FARO_PORTAL_LOGIN_KEYS, readPortalLogin, type PortalLogin } from "./login.js";
import { downloadPortalReports, type PortalReportFile } from "./pull.js";

export const FARO_AWT_DAILY_PULL_JOB_NAME = "integrations.faro_awt_daily_pull";
export const USMCA_COMPANY_ID = USMCA_OPERATING_COMPANY_ID;

export type SourceStop = {
  source: "faro" | "alwaystrack";
  status: "login_missing" | "pulled" | "pull_failed" | "empty";
  missing?: string[];
  wrote: false | { posted: number; already_present: number; held: number; skipped: number };
  detail?: string;
};

export type FaroAwtDailyPullResult = {
  job: typeof FARO_AWT_DAILY_PULL_JOB_NAME;
  operating_company_id: string;
  day: string;
  faro: SourceStop;
  alwaystrack: SourceStop;
};

type Queryable = { query: <T = Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<{ rows: T[] }> };

export type FaroAwtDailyPullDeps = {
  env?: NodeJS.ProcessEnv;
  day?: string;
  actorUserId?: string;
  fetchImpl?: typeof fetch;
  pull?: (
    login: Extract<PortalLogin, { configured: true }>,
    day: string,
    portal: "faro" | "alwaystrack",
  ) => Promise<PortalReportFile[]>;
  seedFaro?: typeof seedFaroPurchaseReport;
  postSettlement?: typeof postSignedSettlementAsSigned;
  importLoads?: typeof importAlwaysTrackLoadHistory;
  createExpense?: typeof createExpenseInClientTx;
  scope?: <T>(fn: (client: Queryable) => Promise<T>) => Promise<T>;
  closedSettlementNumbers?: (numbers: string[]) => Promise<Set<string>>;
};

function stopped(source: SourceStop["source"], status: SourceStop["status"], extra?: Partial<SourceStop>): SourceStop {
  return { source, status, wrote: false, ...extra };
}

function wrote(posted: number, already: number, held: number, skipped: number): SourceStop["wrote"] {
  return { posted, already_present: already, held, skipped };
}

function settlementNo(signed: SignedSettlement): string {
  return String(signed.num ?? "").trim();
}

function settlementStatus(signed: SignedSettlement): string {
  const status = (signed as SignedSettlement & { status?: unknown }).status;
  return typeof status === "string" ? status.trim().toLowerCase() : "";
}

function readJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
}

function readSettlements(bytes: Buffer): { rows: SignedSettlement[]; refused: boolean } {
  const parsed = readJson(bytes);
  if (Array.isArray(parsed)) return { rows: parsed as SignedSettlement[], refused: false };
  if (parsed && typeof parsed === "object" && Array.isArray((parsed as { settlements?: unknown }).settlements)) {
    return { rows: (parsed as { settlements: SignedSettlement[] }).settlements, refused: false };
  }
  return { rows: [], refused: true };
}

function readExpenses(bytes: Buffer): { rows: unknown[]; refused: boolean } {
  const parsed = readJson(bytes);
  if (Array.isArray(parsed)) return { rows: parsed, refused: false };
  if (parsed && typeof parsed === "object" && Array.isArray((parsed as { expenses?: unknown }).expenses)) {
    return { rows: (parsed as { expenses: unknown[] }).expenses, refused: false };
  }
  return { rows: [], refused: true };
}

async function defaultClosed(actorUserId: string, numbers: string[]): Promise<Set<string>> {
  if (!numbers.length) return new Set();
  return withCompanyScope(actorUserId, USMCA_COMPANY_ID, async (client) => {
    const res = await client.query<{ source_document_ref: string }>(
      `SELECT source_document_ref
         FROM driver_finance.driver_settlements
        WHERE operating_company_id = $1::uuid
          AND voided_at IS NULL
          AND status = 'closed'
          AND source_document_ref = ANY($2::text[])`,
      [USMCA_COMPANY_ID, numbers],
    );
    return new Set(res.rows.map((r) => r.source_document_ref));
  });
}

export async function runFaroAwtDailyPull(deps: FaroAwtDailyPullDeps = {}): Promise<FaroAwtDailyPullResult> {
  const env = deps.env ?? process.env;
  const day = deps.day ?? addBusinessDateDays(companyBusinessDate(), -1);
  const actorUserId = deps.actorUserId ?? SYSTEM_ACTOR_USER_ID;
  const pull = deps.pull ?? ((login, d, portal) => downloadPortalReports(portal, login, d, deps.fetchImpl));
  const seedFaro = deps.seedFaro ?? seedFaroPurchaseReport;
  const postSettlement = deps.postSettlement ?? postSignedSettlementAsSigned;
  const importLoads = deps.importLoads ?? importAlwaysTrackLoadHistory;
  const createExpense = deps.createExpense ?? createExpenseInClientTx;
  const scope = deps.scope ?? (<T>(fn: (client: Queryable) => Promise<T>) => withCompanyScope(actorUserId, USMCA_COMPANY_ID, fn));
  const closedSettlementNumbers = deps.closedSettlementNumbers ?? ((numbers) => defaultClosed(actorUserId, numbers));

  const faroLogin = readPortalLogin(env, FARO_PORTAL_LOGIN_KEYS);
  const awtLogin = readPortalLogin(env, ALWAYSTRACK_PORTAL_LOGIN_KEYS);

  const faro = faroLogin.configured
    ? await runFaro(faroLogin, day, actorUserId, (login, d) => pull(login, d, "faro"), seedFaro)
    : stopped("faro", "login_missing", { missing: faroLogin.missing });
  const alwaystrack = awtLogin.configured
    ? await runAlwaysTrack(awtLogin, day, actorUserId, (login, d) => pull(login, d, "alwaystrack"), postSettlement, importLoads, createExpense, scope, closedSettlementNumbers)
    : stopped("alwaystrack", "login_missing", { missing: awtLogin.missing });

  return { job: FARO_AWT_DAILY_PULL_JOB_NAME, operating_company_id: USMCA_COMPANY_ID, day, faro, alwaystrack };
}

async function runFaro(
  login: Extract<PortalLogin, { configured: true }>,
  day: string,
  actorUserId: string,
  pull: (login: Extract<PortalLogin, { configured: true }>, day: string) => Promise<PortalReportFile[]>,
  seedFaro: typeof seedFaroPurchaseReport,
): Promise<SourceStop> {
  let files: PortalReportFile[];
  try {
    files = await pull(login, day);
  } catch (err) {
    return stopped("faro", "pull_failed", { detail: err instanceof Error ? err.message : "portal_pull_failed" });
  }
  const file = files.find((item) => item.kind === "faro_purchase_csv");
  const csv = file?.bytes.toString("utf8") ?? "";
  if (!file || !csv.trim()) return stopped("faro", "empty");
  const seeded: FaroSeedResult = await seedFaro({
    actorUserId,
    operatingCompanyId: USMCA_COMPANY_ID,
    csvText: csv,
    sourceFilename: file.filename,
    commit: true,
    onlyPurchaseDate: day,
  });
  const heldReason = seeded.dates.filter((d) => d.outcome === "held").map((d) => d.reason ?? "").join(" ");
  return {
    source: "faro",
    status: "pulled",
    wrote: wrote(seeded.posted.purchases, seeded.already_present.count, seeded.held.count, 0),
    detail: heldReason || undefined,
  };
}

async function runAlwaysTrack(
  login: Extract<PortalLogin, { configured: true }>,
  day: string,
  actorUserId: string,
  pull: (login: Extract<PortalLogin, { configured: true }>, day: string) => Promise<PortalReportFile[]>,
  postSettlement: typeof postSignedSettlementAsSigned,
  importLoads: typeof importAlwaysTrackLoadHistory,
  createExpense: typeof createExpenseInClientTx,
  scope: <T>(fn: (client: Queryable) => Promise<T>) => Promise<T>,
  closedSettlementNumbers: (numbers: string[]) => Promise<Set<string>>,
): Promise<SourceStop> {
  let files: PortalReportFile[];
  try {
    files = await pull(login, day);
  } catch (err) {
    return stopped("alwaystrack", "pull_failed", { detail: err instanceof Error ? err.message : "portal_pull_failed" });
  }
  const settlementFile = files.find((item) => item.kind === "awt_settlements");
  const loadFile = files.find((item) => item.kind === "awt_load_history");
  const expenseFile = files.find((item) => item.kind === "awt_expenses");
  const settlementRead = settlementFile ? readSettlements(settlementFile.bytes) : { rows: [], refused: false };
  const expenseRead = expenseFile ? readExpenses(expenseFile.bytes) : { rows: [], refused: false };
  const settlements = settlementRead.rows;
  const expenses = expenseRead.rows;
  const numbers = settlements.map(settlementNo).filter(Boolean);
  const closed = await closedSettlementNumbers(numbers);
  let posted = 0;
  let already = 0;
  let skipped = 0;
  const notes: string[] = [];
  if (settlementRead.refused) {
    skipped += 1;
    notes.push("settlements: the downloaded report is not a signed settlement document");
  }
  if (expenseRead.refused) {
    skipped += 1;
    notes.push("expenses: the downloaded report is not an expense document the writer accepts");
  }

  for (const signed of settlements) {
    const no = settlementNo(signed);
    if (!no) {
      skipped += 1;
      continue;
    }
    if (closed.has(no) || settlementStatus(signed) === "closed") {
      skipped += 1;
      notes.push(`${no}: closed settlement left closed`);
      continue;
    }
    const clean: SignedSettlement = { ...signed, confirm_expense_loads: undefined };
    try {
      const result = await scope(async (client) => postSettlement(client, { uuid: actorUserId, role: "Owner" }, {
        operating_company_id: USMCA_COMPANY_ID,
        signed: clean,
      }));
      if (result.status === "already_as_signed") already += 1;
      else posted += 1;
    } catch (err) {
      skipped += 1;
      notes.push(`${no}: ${err instanceof Error ? err.message : "writer refused"}`);
    }
  }

  if (loadFile && loadFile.bytes.length) {
    try {
      const imported = await importLoads({
        actor: { uuid: actorUserId, role: "Owner" },
        operatingCompanyId: USMCA_COMPANY_ID,
        sourceCompanyCode: "USMCA",
        buffer: loadFile.bytes,
        commit: true,
      });
      for (const row of imported.rows ?? []) {
        if (row.outcome === "refused" || row.outcome === "not_booked_status") {
          skipped += 1;
          notes.push(`${row.load_number}: ${row.refusal?.code ?? row.outcome}`);
        } else if (row.outcome === "skipped_existing") already += 1;
        else if (row.outcome.startsWith("booked_")) posted += 1;
      }
    } catch (err) {
      skipped += 1;
      notes.push(`loads: ${err instanceof Error ? err.message : "writer refused"}`);
    }
  }

  for (const raw of expenses) {
    const record = raw && typeof raw === "object" ? { ...(raw as Record<string, unknown>) } : null;
    if (!record) {
      skipped += 1;
      continue;
    }
    delete record.payment_account_uuid;
    record.operating_company_id = USMCA_COMPANY_ID;
    const parsedBody = createExpenseBodySchema.safeParse(record);
    if (!parsedBody.success) {
      skipped += 1;
      notes.push("expense: writer refused an incomplete document");
      continue;
    }
    try {
      const created = await scope(async (client) => createExpense(client, parsedBody.data, actorUserId));
      if (created && typeof created === "object" && "duplicateVendorDocumentNumber" in created && created.duplicateVendorDocumentNumber) {
        already += 1;
      } else if (created && typeof created === "object" && ("unavailable" in created || "loadAttributionMismatch" in created)) {
        skipped += 1;
      } else posted += 1;
    } catch (err) {
      skipped += 1;
      notes.push(`expense: ${err instanceof Error ? err.message : "writer refused"}`);
    }
  }

  const nothing = settlements.length === 0 && !loadFile?.bytes.length && expenses.length === 0 && skipped === 0;
  if (nothing) return stopped("alwaystrack", "empty");
  return {
    source: "alwaystrack",
    status: "pulled",
    wrote: wrote(posted, already, 0, skipped),
    detail: notes.slice(0, 20).join(" | ") || undefined,
  };
}
