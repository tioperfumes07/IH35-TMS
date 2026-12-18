/**
 * Sign in to one portal and download that business day's reports into memory.
 *
 * Faro is the FactorView client portal. The login form posts `loginform`, `username`, and
 * `userpass` to `{origin}/login`, then the session cookie opens `{origin}/account/reports.php`.
 * The file the purchase writer already reads is the Purchase Report CSV
 * (`PURCHASE REPORT ALL.csv`, header row starts `Debtor,Date,Inv #`).
 *
 * Always Track is All-Ways Track. The login page posts `process=1`, `txtAccountLogin1`,
 * `txtUserNameLogin`, and `txtPasswordLogin` to `{webapp}/scripts/logon.php` and returns a
 * JSON session location. That page's links are the Load History workbook, the Settlements
 * export, and the Expenses export for the Chicago business day.
 *
 * Bytes stay on the report object. Nothing is written to disk: Render's filesystem is
 * ephemeral, and the writers are the store of record. A password, account, cookie, or
 * session token is never put on a URL, an error, or a log line. The host is the https
 * base URL from the environment. A redirect onto another host is refused.
 */
import type { PortalLogin } from "./login.js";

export class PortalPullError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export const FARO_PURCHASE_REPORT = "Purchase Report";
export const FARO_PURCHASE_REPORT_FILENAME = "PURCHASE REPORT ALL.csv";
export const AWT_LOAD_HISTORY_REPORT = "Load History";
export const AWT_LOAD_HISTORY_FILENAME = "LOAD HISTORY.xlsx";
export const AWT_SETTLEMENTS_REPORT = "Settlements";
export const AWT_SETTLEMENTS_FILENAME = "settlements.json";
export const AWT_EXPENSES_REPORT = "Expenses";
export const AWT_EXPENSES_FILENAME = "expenses.json";

export type PortalReportKind = "faro_purchase_csv" | "awt_load_history" | "awt_settlements" | "awt_expenses";

/** One downloaded report. `bytes` is the in-memory file the writer reads. */
export type PortalReportFile = {
  kind: PortalReportKind;
  report: string;
  filename: string;
  bytes: Buffer;
};

type ConfiguredLogin = Extract<PortalLogin, { configured: true }>;
type FetchImpl = typeof fetch;

const MAX_BYTES = 20 * 1024 * 1024;

function assertHttps(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new PortalPullError("portal_login_not_https", "The portal URL is not https. Nothing was requested.");
  }
  if (parsed.protocol !== "https:") {
    throw new PortalPullError("portal_login_not_https", "The portal URL is not https. Nothing was requested.");
  }
  return parsed;
}

function sameHost(url: URL, host: string): void {
  if (url.host !== host) {
    throw new PortalPullError("portal_login_refused", "The portal sent the session off its host. Nothing was written.");
  }
}

function cookieHeader(jar: Map<string, string>): string {
  return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

function storeCookies(jar: Map<string, string>, res: Response): void {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const list = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
  const raw = list.length ? list : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie") as string] : []);
  for (const line of raw) {
    const pair = line.split(";")[0] ?? "";
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    if (!name || name.toLowerCase() === "path") continue;
    jar.set(name, pair.slice(eq + 1).trim());
  }
}

async function exchange(
  fetchImpl: FetchImpl,
  url: URL,
  jar: Map<string, string>,
  init: { method: string; body?: string; accept: string },
): Promise<{ status: number; location: string | null; bytes: Buffer }> {
  const headers = new Headers();
  headers.set("Accept", init.accept);
  const cookie = cookieHeader(jar);
  if (cookie) headers.set("Cookie", cookie);
  if (init.body !== undefined) headers.set("Content-Type", "application/x-www-form-urlencoded");
  let res: Response;
  try {
    res = await fetchImpl(url.toString(), {
      method: init.method,
      headers,
      body: init.body,
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "Error";
    throw new PortalPullError("portal_pull_failed", `Portal request failed (${name}). Nothing was written.`);
  }
  storeCookies(jar, res);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) {
    throw new PortalPullError("portal_pull_failed", "The portal report was larger than the job will hold in memory. Nothing was written.");
  }
  const location = res.headers.get("location");
  return { status: res.status, location, bytes };
}

function resolveOnHost(href: string, base: URL): URL {
  const next = assertHttps(new URL(href, base).toString());
  sameHost(next, base.host);
  return next;
}

function htmlLinks(html: string): Array<{ href: string; text: string }> {
  const links: Array<{ href: string; text: string }> = [];
  const re = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(re)) {
    const href = (match[1] ?? "").replace(/&amp;/g, "&").trim();
    const text = (match[2] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (href && !href.startsWith("#") && !href.toLowerCase().startsWith("javascript:")) links.push({ href, text });
  }
  return links;
}

function withDay(url: URL, day: string): URL {
  if (!url.searchParams.has("date")) url.searchParams.set("date", day);
  return url;
}

function faroOrigin(baseUrl: string): URL {
  const base = assertHttps(baseUrl);
  return new URL(`${base.protocol}//${base.host}`);
}

async function downloadFaro(login: ConfiguredLogin, day: string, fetchImpl: FetchImpl): Promise<PortalReportFile[]> {
  const origin = faroOrigin(login.baseUrl);
  const jar = new Map<string, string>();
  const loginUrl = resolveOnHost("/login", origin);
  await exchange(fetchImpl, loginUrl, jar, { method: "GET", accept: "text/html" });
  const form = new URLSearchParams({
    loginform: "loginform",
    username: login.username,
    userpass: login.password,
    submit: "Log In",
  });
  const posted = await exchange(fetchImpl, loginUrl, jar, {
    method: "POST",
    body: form.toString(),
    accept: "text/html",
  });
  const postedText = posted.bytes.toString("utf8");
  const sentBackToLogin = posted.location != null && /\/login(?:[/?#]|$)/i.test(posted.location);
  const stillLogin = sentBackToLogin || posted.status === 401 || posted.status === 403 || /id=["']formlogin["']|name=["']userpass["']/i.test(postedText);
  if (stillLogin || posted.status >= 400) {
    throw new PortalPullError("portal_login_refused", "The portal refused the sign-in. Nothing was written.");
  }
  const reportsUrl = withDay(resolveOnHost("/account/reports.php", origin), day);
  const reports = await exchange(fetchImpl, reportsUrl, jar, { method: "GET", accept: "text/html, text/csv" });
  if (reports.status >= 400) {
    throw new PortalPullError("portal_pull_refused", `Portal responded HTTP ${reports.status}. Nothing was written.`);
  }
  const reportsText = reports.bytes.toString("utf8");
  const csvBytes = looksLikePurchaseCsv(reportsText)
    ? reports.bytes
    : await downloadPurchaseLink(reportsText, reportsUrl, day, jar, fetchImpl);
  return [{
    kind: "faro_purchase_csv",
    report: FARO_PURCHASE_REPORT,
    filename: FARO_PURCHASE_REPORT_FILENAME,
    bytes: csvBytes,
  }];
}

function looksLikePurchaseCsv(text: string): boolean {
  const head = text.slice(0, 500);
  return /Inv\s*#/i.test(head) && /Debtor|Date/i.test(head);
}

async function downloadPurchaseLink(
  html: string,
  pageUrl: URL,
  day: string,
  jar: Map<string, string>,
  fetchImpl: FetchImpl,
): Promise<Buffer> {
  const link = htmlLinks(html).find((item) => /purchase/i.test(`${item.text} ${item.href}`));
  if (!link) {
    throw new PortalPullError("portal_report_missing", "The portal did not serve the Purchase Report. Nothing was written.");
  }
  const fileUrl = withDay(resolveOnHost(link.href, pageUrl), day);
  const file = await exchange(fetchImpl, fileUrl, jar, { method: "GET", accept: "text/csv, text/plain, */*" });
  if (file.status >= 400) {
    throw new PortalPullError("portal_pull_refused", `Portal responded HTTP ${file.status}. Nothing was written.`);
  }
  const text = file.bytes.toString("utf8");
  if (!looksLikePurchaseCsv(text)) {
    throw new PortalPullError("portal_report_missing", "The Purchase Report was not the CSV the purchase writer reads. Nothing was written.");
  }
  return file.bytes;
}

function awtRoot(baseUrl: string): URL {
  const base = assertHttps(baseUrl);
  let path = base.pathname;
  if (path.endsWith("login.php")) path = path.slice(0, -"login.php".length);
  if (!path.endsWith("/")) path += "/";
  if (path === "/") path = "/webapp/";
  base.pathname = path;
  base.search = "";
  base.hash = "";
  return base;
}

async function downloadAlwaysTrack(login: ConfiguredLogin, day: string, fetchImpl: FetchImpl): Promise<PortalReportFile[]> {
  if (!login.account || !/^\d{6}$/.test(login.account)) {
    throw new PortalPullError(
      "portal_login_refused",
      "Always Track sign-in needs the six-digit account the portal posts as txtAccountLogin1. Nothing was written.",
    );
  }
  const root = awtRoot(login.baseUrl);
  const jar = new Map<string, string>();
  const logonUrl = resolveOnHost("scripts/logon.php", root);
  const form = new URLSearchParams({
    process: "1",
    txtAccountLogin1: login.account,
    txtUserNameLogin: login.username,
    txtPasswordLogin: login.password,
    txtEmail2: "",
    txtAccountLogin2: "",
    txtUserName3: "",
    txtAccountLogin3: "",
    "g-recaptcha-response": "",
  });
  const posted = await exchange(fetchImpl, logonUrl, jar, {
    method: "POST",
    body: form.toString(),
    accept: "application/json, text/html",
  });
  if (posted.status >= 400) {
    throw new PortalPullError("portal_login_refused", "The portal refused the sign-in. Nothing was written.");
  }
  let location = "";
  try {
    const payload = JSON.parse(posted.bytes.toString("utf8")) as { error?: unknown; location?: unknown };
    if (String(payload.error ?? "").trim() !== "" || typeof payload.location !== "string" || payload.location.trim() === "") {
      throw new PortalPullError("portal_login_refused", "The portal refused the sign-in. Nothing was written.");
    }
    location = payload.location;
  } catch (err) {
    if (err instanceof PortalPullError) throw err;
    throw new PortalPullError("portal_login_refused", "The portal refused the sign-in. Nothing was written.");
  }
  const homeUrl = resolveOnHost(location, root);
  const home = await exchange(fetchImpl, homeUrl, jar, { method: "GET", accept: "text/html" });
  if (home.status >= 400) {
    throw new PortalPullError("portal_pull_refused", `Portal responded HTTP ${home.status}. Nothing was written.`);
  }
  const wanted: Array<{ kind: PortalReportKind; report: string; filename: string; test: RegExp }> = [
    { kind: "awt_load_history", report: AWT_LOAD_HISTORY_REPORT, filename: AWT_LOAD_HISTORY_FILENAME, test: /load\s*history/i },
    { kind: "awt_settlements", report: AWT_SETTLEMENTS_REPORT, filename: AWT_SETTLEMENTS_FILENAME, test: /settlement/i },
    { kind: "awt_expenses", report: AWT_EXPENSES_REPORT, filename: AWT_EXPENSES_FILENAME, test: /expense/i },
  ];
  const links = htmlLinks(home.bytes.toString("utf8"));
  const files: PortalReportFile[] = [];
  for (const item of wanted) {
    const link = links.find((candidate) => item.test.test(`${candidate.text} ${candidate.href}`));
    if (!link) continue;
    const fileUrl = withDay(resolveOnHost(link.href, homeUrl), day);
    const file = await exchange(fetchImpl, fileUrl, jar, { method: "GET", accept: "*/*" });
    if (file.status >= 400 || file.bytes.length === 0) continue;
    files.push({ kind: item.kind, report: item.report, filename: item.filename, bytes: file.bytes });
  }
  if (!files.length) {
    throw new PortalPullError("portal_report_missing", "The portal page did not offer the day's reports. Nothing was written.");
  }
  return files;
}

export async function downloadPortalReports(
  portal: "faro" | "alwaystrack",
  login: ConfiguredLogin,
  day: string,
  fetchImpl: FetchImpl = fetch,
): Promise<PortalReportFile[]> {
  if (!login.baseUrl.startsWith("https://")) {
    throw new PortalPullError("portal_login_not_https", "The portal base URL is not https. Nothing was requested.");
  }
  return portal === "faro" ? downloadFaro(login, day, fetchImpl) : downloadAlwaysTrack(login, day, fetchImpl);
}
