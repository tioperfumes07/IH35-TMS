import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { FARO_PORTAL_LOGIN_KEYS, ALWAYSTRACK_PORTAL_LOGIN_KEYS } from "./login.js";
import { FARO_AWT_DAILY_PULL_CRON, FARO_AWT_DAILY_PULL_TIMEZONE } from "./cron.js";
import { FARO_AWT_DAILY_PULL_JOB_NAME, runFaroAwtDailyPull } from "./run.js";
import type { PortalReportFile } from "./pull.js";

const USMCA = "5c854333-6ea5-4faa-af31-67cb272fef80";
const ROOT = new URL("../../../../../", import.meta.url);

describe("faro / always track daily pull", () => {
  it("is registered beside the Relay cron at 07:00 America/Chicago", () => {
    const index = readFileSync(new URL("apps/backend/src/index.ts", ROOT), "utf8");
    const relayAt = index.indexOf("initializeRelayFuelIngestCron(app)");
    const dailyAt = index.indexOf("initializeFaroAwtDailyPullCron(app)");
    expect(relayAt).toBeGreaterThan(0);
    expect(dailyAt).toBeGreaterThan(relayAt);
    expect(index).toContain("registerFaroAwtDailyPullRoutes(app)");
    expect(FARO_AWT_DAILY_PULL_CRON).toBe("0 7 * * *");
    expect(FARO_AWT_DAILY_PULL_TIMEZONE).toBe("America/Chicago");
    const cronSrc = readFileSync(new URL("./cron.ts", import.meta.url), "utf8");
    expect(cronSrc).toContain("cron.schedule(");
    expect(cronSrc).toContain("FARO_AWT_DAILY_PULL_CRON");
    expect(cronSrc).toContain("FARO_AWT_DAILY_PULL_JOB_NAME");
    expect(FARO_AWT_DAILY_PULL_JOB_NAME).toBe("integrations.faro_awt_daily_pull");
  });

  it("fails closed when the portal login is missing and does not fetch or write", async () => {
    const fetchImpl = vi.fn();
    const seedFaro = vi.fn();
    const postSettlement = vi.fn();
    const importLoads = vi.fn();
    const createExpense = vi.fn();
    const result = await runFaroAwtDailyPull({
      env: {},
      day: "2026-12-16",
      fetchImpl: fetchImpl as never,
      seedFaro: seedFaro as never,
      postSettlement: postSettlement as never,
      importLoads: importLoads as never,
      createExpense: createExpense as never,
    });
    expect(result.operating_company_id).toBe(USMCA);
    expect(result.faro.status).toBe("login_missing");
    expect(result.faro.wrote).toBe(false);
    expect(result.faro.missing).toEqual([...FARO_PORTAL_LOGIN_KEYS]);
    expect(result.alwaystrack.status).toBe("login_missing");
    expect(result.alwaystrack.wrote).toBe(false);
    expect(result.alwaystrack.missing).toEqual([...ALWAYSTRACK_PORTAL_LOGIN_KEYS]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(seedFaro).not.toHaveBeenCalled();
    expect(postSettlement).not.toHaveBeenCalled();
    expect(importLoads).not.toHaveBeenCalled();
    expect(createExpense).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toMatch(/secret-value/);
  });

  it("does not treat an http base URL as a configured login", async () => {
    const seedFaro = vi.fn();
    const result = await runFaroAwtDailyPull({
      env: {
        FARO_PORTAL_BASE_URL: "http://faro.example/export",
        FARO_PORTAL_USERNAME: "user",
        FARO_PORTAL_PASSWORD: "secret-value",
        ALWAYSTRACK_PORTAL_BASE_URL: "",
        ALWAYSTRACK_PORTAL_USERNAME: "",
        ALWAYSTRACK_PORTAL_PASSWORD: "",
      },
      day: "2026-12-16",
      seedFaro: seedFaro as never,
      postSettlement: vi.fn() as never,
      importLoads: vi.fn() as never,
      createExpense: vi.fn() as never,
    });
    expect(result.faro.status).toBe("login_missing");
    expect(result.faro.missing).toContain("FARO_PORTAL_BASE_URL");
    expect(seedFaro).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("secret-value");
  });

  it("hands one Faro day to the purchase writer with no docs override, and leaves a billing-docs hold as held", async () => {
    const seedFaro = vi.fn().mockResolvedValue({
      commit: true,
      line_count: 1,
      gross_cents: 100,
      net_advance_cents: 90,
      already_present: { count: 0, gross_cents: 0 },
      posted: { count: 0, gross_cents: 0, purchases: 0 },
      held: { count: 1, gross_cents: 100 },
      dates: [{ purchase_date: "2026-12-16", outcome: "held", reason: 'feed_gate_blocked: [{"reds":[{"check_key":"purchase.invoice_billing_docs"}]}]' }],
      lines: [],
    });
    const result = await runFaroAwtDailyPull({
      env: {
        FARO_PORTAL_BASE_URL: "https://faro.example/export",
        FARO_PORTAL_USERNAME: "user",
        FARO_PORTAL_PASSWORD: "secret-value",
      },
      day: "2026-12-16",
      pull: async () => [purchaseFile("Date,Inv #\n12/16/2026,1\n")],
      seedFaro: seedFaro as never,
      postSettlement: vi.fn() as never,
      importLoads: vi.fn() as never,
      createExpense: vi.fn() as never,
      closedSettlementNumbers: async () => new Set(),
    });
    expect(seedFaro).toHaveBeenCalledTimes(1);
    const arg = seedFaro.mock.calls[0]![0] as Record<string, unknown>;
    expect(arg.onlyPurchaseDate).toBe("2026-12-16");
    expect(arg.commit).toBe(true);
    expect(arg).not.toHaveProperty("docsOverrideCode");
    expect(arg).not.toHaveProperty("docsOverride");
    expect(result.faro.status).toBe("pulled");
    expect(result.faro.wrote).toMatchObject({ posted: 0, held: 1 });
    expect(result.faro.detail).toContain("purchase.invoice_billing_docs");
    expect(JSON.stringify(result)).not.toContain("secret-value");
  });

  it("leaves a closed Always Track settlement closed and strips a payment account off an expense", async () => {
    const postSettlement = vi.fn().mockResolvedValue({ status: "posted", settlement_no: "5908" });
    const createExpense = vi.fn().mockResolvedValue({ id: "exp-1" });
    const result = await runFaroAwtDailyPull({
      env: {
        ALWAYSTRACK_PORTAL_BASE_URL: "https://awt.example/export",
        ALWAYSTRACK_PORTAL_USERNAME: "user",
        ALWAYSTRACK_PORTAL_PASSWORD: "secret-value",
        ALWAYSTRACK_PORTAL_ACCOUNT: "000000",
      },
      day: "2026-12-16",
      pull: async () => [
        settlementFile({
          settlements: [
            { num: "5907", status: "closed", confirm_expense_loads: [{ expense_number: "1" }] },
            { num: "5908" },
          ],
        }),
        expenseFile([{
          operating_company_id: "00000000-0000-4000-8000-000000000099",
          expense_date: "2026-12-16",
          amount_cents: 1525,
          vendor_document_number: "AWT-SL-5908-1",
          payment_account_uuid: "11111111-1111-1111-1111-111111111111",
          memo: "scale",
        }]),
      ],
      seedFaro: vi.fn() as never,
      postSettlement: postSettlement as never,
      importLoads: vi.fn() as never,
      createExpense: createExpense as never,
      scope: async (fn) => fn({ query: vi.fn() } as never),
      closedSettlementNumbers: async () => new Set(["5907"]),
    });
    expect(postSettlement).toHaveBeenCalledTimes(1);
    const posted = postSettlement.mock.calls[0]![2] as { signed: { num: string; confirm_expense_loads?: unknown } };
    expect(posted.signed.num).toBe("5908");
    expect(posted.signed.confirm_expense_loads).toBeUndefined();
    expect(createExpense).toHaveBeenCalledTimes(1);
    const expense = createExpense.mock.calls[0]![1] as { payment_account_uuid?: string; operating_company_id: string };
    expect(expense.payment_account_uuid).toBeUndefined();
    expect(expense.operating_company_id).toBe(USMCA);
    expect(result.alwaystrack.status).toBe("pulled");
    expect(result.alwaystrack.wrote).toMatchObject({ posted: 2, skipped: 1 });
    expect(result.alwaystrack.detail).toContain("5907: closed settlement left closed");
  });

  it("posts the FactorView sign-in and hands the Purchase Report CSV to the purchase writer", async () => {
    const password = "not-a-real-password";
    const csv = "Debtor,Date,Inv #,PO,Other Ref,Purchase,Escrow Rsv,Cash Rsv,Discount,Fees,Dispatch,Net Adv,Receipts,Sch Fee,ChgBack (Refund)\nACME,12/16/2026,169-1,,REF,1000,0,0,0,0,0,900,0,0,0\n";
    const calls: Array<{ url: string; method: string; body: string; cookie: string }> = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const method = String(init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? init.body : "";
      const cookie = new Headers(init?.headers).get("cookie") ?? "";
      calls.push({ url: String(url), method, body, cookie });
      if (method === "GET" && String(url).endsWith("/login")) {
        return new Response("<form id=\"formlogin\"></form>", { status: 200, headers: { "set-cookie": "PHPSESSID=sess-test; Path=/" } });
      }
      if (method === "POST" && String(url).endsWith("/login")) {
        return new Response("", { status: 302, headers: { location: "https://faro.example/account/home", "set-cookie": "PHPSESSID=sess-live; Path=/" } });
      }
      if (String(url).includes("/account/reports.php")) {
        return new Response("<a href=\"/account/export.php?report=purchase&amp;format=csv\">Purchase Report</a>", { status: 200 });
      }
      if (String(url).includes("/account/export.php") && String(url).includes("report=purchase")) {
        return new Response(csv, { status: 200, headers: { "content-type": "text/csv" } });
      }
      return new Response("missing", { status: 404 });
    });
    const seedFaro = vi.fn().mockResolvedValue({
      commit: true,
      line_count: 1,
      gross_cents: 100000,
      net_advance_cents: 90000,
      already_present: { count: 0, gross_cents: 0 },
      posted: { count: 0, gross_cents: 0, purchases: 0 },
      held: { count: 1, gross_cents: 100000 },
      dates: [{ purchase_date: "2026-12-16", outcome: "held", reason: "feed_gate_blocked: purchase.invoice_billing_docs" }],
      lines: [],
    });
    const result = await runFaroAwtDailyPull({
      env: {
        FARO_PORTAL_BASE_URL: "https://faro.example",
        FARO_PORTAL_USERNAME: "portal-user",
        FARO_PORTAL_PASSWORD: password,
      },
      day: "2026-12-16",
      fetchImpl: fetchImpl as never,
      seedFaro: seedFaro as never,
      postSettlement: vi.fn() as never,
      importLoads: vi.fn() as never,
      createExpense: vi.fn() as never,
    });
    const post = calls.find((call) => call.method === "POST");
    expect(post?.url).toBe("https://faro.example/login");
    expect(post?.body).toContain("username=portal-user");
    expect(post?.body).toContain(`userpass=${encodeURIComponent(password)}`);
    expect(post?.body).toContain("loginform=loginform");
    const report = calls.find((call) => call.url.includes("report=purchase"));
    expect(report?.method).toBe("GET");
    expect(report?.cookie).toContain("PHPSESSID=sess-live");
    expect(report?.url).not.toContain(password);
    expect(seedFaro).toHaveBeenCalledTimes(1);
    const arg = seedFaro.mock.calls[0]![0] as { csvText: string; sourceFilename: string; onlyPurchaseDate: string; commit: boolean };
    expect(arg.csvText).toBe(csv);
    expect(arg.sourceFilename).toBe("PURCHASE REPORT ALL.csv");
    expect(arg.onlyPurchaseDate).toBe("2026-12-16");
    expect(arg.commit).toBe(true);
    expect(arg).not.toHaveProperty("docsOverrideCode");
    expect(result.faro.wrote).toMatchObject({ posted: 0, held: 1 });
    expect(result.faro.detail).toContain("purchase.invoice_billing_docs");
    expect(result.alwaystrack.status).toBe("login_missing");
    expect(result.alwaystrack.wrote).toBe(false);
    expect(JSON.stringify(result)).not.toContain(password);
  });

  it("posts the Always Track sign-in and hands Load History, Settlements, and Expenses to the writers", async () => {
    const password = "not-a-real-password";
    const loadBytes = Buffer.from("LOAD HISTORY fixture");
    const calls: Array<{ url: string; method: string; body: string }> = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const method = String(init?.method ?? "GET").toUpperCase();
      const body = typeof init?.body === "string" ? init.body : "";
      calls.push({ url: String(url), method, body });
      if (method === "POST" && String(url).endsWith("/scripts/logon.php")) {
        return new Response(JSON.stringify({ error: "", location: "home.php" }), {
          status: 200,
          headers: { "set-cookie": "AWTSESS=sess-test; Path=/" },
        });
      }
      if (String(url).endsWith("/home.php")) {
        return new Response(
          [
            "<a href=\"reports/loadhistory.php\">Load History</a>",
            "<a href=\"reports/settlements.php\">Settlements</a>",
            "<a href=\"reports/expenses.php\">Expenses</a>",
          ].join(""),
          { status: 200 },
        );
      }
      if (String(url).includes("loadhistory.php")) return new Response(loadBytes, { status: 200 });
      if (String(url).includes("settlements.php")) {
        return new Response(JSON.stringify({ settlements: [{ num: "6001" }] }), { status: 200 });
      }
      if (String(url).includes("expenses.php")) {
        return new Response(JSON.stringify({
          expenses: [{
            expense_date: "2026-12-16",
            amount_cents: 1525,
            vendor_document_number: "AWT-SL-6001-1",
            payment_account_uuid: "11111111-1111-1111-1111-111111111111",
            memo: "scale",
          }],
        }), { status: 200 });
      }
      return new Response("missing", { status: 404 });
    });
    const postSettlement = vi.fn().mockResolvedValue({ status: "posted", settlement_no: "6001" });
    const importLoads = vi.fn().mockResolvedValue({ rows: [{ outcome: "skipped_existing", load_number: "13690" }] });
    const createExpense = vi.fn().mockResolvedValue({ duplicateVendorDocumentNumber: true });
    const result = await runFaroAwtDailyPull({
      env: {
        ALWAYSTRACK_PORTAL_BASE_URL: "https://awt.example/webapp",
        ALWAYSTRACK_PORTAL_USERNAME: "portal-user",
        ALWAYSTRACK_PORTAL_PASSWORD: password,
        ALWAYSTRACK_PORTAL_ACCOUNT: "000000",
      },
      day: "2026-12-16",
      fetchImpl: fetchImpl as never,
      seedFaro: vi.fn() as never,
      postSettlement: postSettlement as never,
      importLoads: importLoads as never,
      createExpense: createExpense as never,
      scope: async (fn) => fn({ query: vi.fn() } as never),
      closedSettlementNumbers: async () => new Set(),
    });
    const post = calls.find((call) => call.method === "POST");
    expect(post?.url).toBe("https://awt.example/webapp/scripts/logon.php");
    expect(post?.body).toContain("process=1");
    expect(post?.body).toContain("txtAccountLogin1=000000");
    expect(post?.body).toContain("txtUserNameLogin=portal-user");
    expect(post?.body).toContain(`txtPasswordLogin=${encodeURIComponent(password)}`);
    expect(calls.some((call) => call.url.includes("date=2026-12-16") && call.url.includes("loadhistory.php"))).toBe(true);
    expect(importLoads).toHaveBeenCalledTimes(1);
    expect(importLoads.mock.calls[0]![0].buffer.equals(loadBytes)).toBe(true);
    expect(postSettlement).toHaveBeenCalledTimes(1);
    expect(postSettlement.mock.calls[0]![2].signed.num).toBe("6001");
    expect(createExpense).toHaveBeenCalledTimes(1);
    expect(createExpense.mock.calls[0]![1].payment_account_uuid).toBeUndefined();
    expect(result.faro.status).toBe("login_missing");
    expect(result.faro.wrote).toBe(false);
    expect(result.alwaystrack.wrote).toMatchObject({ posted: 1, already_present: 2, skipped: 0 });
    expect(JSON.stringify(result)).not.toContain(password);
    expect(JSON.stringify(result)).not.toContain("000000");
  });

  it("writes nothing when the portal refuses the sign-in", async () => {
    const password = "not-a-real-password";
    const fetchImpl = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const method = String(init?.method ?? "GET").toUpperCase();
      if (method === "POST") return new Response("<form id=\"formlogin\" name=\"userpass\"></form>", { status: 200 });
      return new Response("<form id=\"formlogin\"></form>", { status: 200 });
    });
    const seedFaro = vi.fn();
    const result = await runFaroAwtDailyPull({
      env: {
        FARO_PORTAL_BASE_URL: "https://faro.example",
        FARO_PORTAL_USERNAME: "portal-user",
        FARO_PORTAL_PASSWORD: password,
      },
      day: "2026-12-16",
      fetchImpl: fetchImpl as never,
      seedFaro: seedFaro as never,
      postSettlement: vi.fn() as never,
      importLoads: vi.fn() as never,
      createExpense: vi.fn() as never,
    });
    expect(result.faro.status).toBe("pull_failed");
    expect(result.faro.wrote).toBe(false);
    expect(seedFaro).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(password);
  });
});

function purchaseFile(csv: string): PortalReportFile {
  return { kind: "faro_purchase_csv", report: "Purchase Report", filename: "PURCHASE REPORT ALL.csv", bytes: Buffer.from(csv) };
}

function settlementFile(body: unknown): PortalReportFile {
  return { kind: "awt_settlements", report: "Settlements", filename: "settlements.json", bytes: Buffer.from(JSON.stringify(body)) };
}

function expenseFile(body: unknown): PortalReportFile {
  return { kind: "awt_expenses", report: "Expenses", filename: "expenses.json", bytes: Buffer.from(JSON.stringify(body)) };
}
