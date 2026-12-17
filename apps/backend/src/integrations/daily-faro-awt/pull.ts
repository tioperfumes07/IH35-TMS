/**
 * One HTTPS GET of a configured portal export. Basic auth is sent only after readPortalLogin
 * has accepted an https base URL. The password is never written into an error or a log line.
 */
import type { PortalLogin } from "./login.js";

export class PortalPullError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export function portalExportUrl(baseUrl: string, day: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set("date", day);
  return url.toString();
}

export async function pullPortalExport(
  login: Extract<PortalLogin, { configured: true }>,
  day: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (!login.baseUrl.startsWith("https://")) {
    throw new PortalPullError("portal_login_not_https", "The portal base URL is not https. Nothing was requested.");
  }
  const auth = Buffer.from(`${login.username}:${login.password}`, "utf8").toString("base64");
  let res: Response;
  try {
    res = await fetchImpl(portalExportUrl(login.baseUrl, day), {
      method: "GET",
      headers: { Authorization: `Basic ${auth}`, Accept: "text/csv, application/json" },
      redirect: "error",
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "Error";
    throw new PortalPullError("portal_pull_failed", `Portal request failed (${name}). Nothing was written.`);
  }
  if (!res.ok) {
    throw new PortalPullError("portal_pull_refused", `Portal responded HTTP ${res.status}. Nothing was written.`);
  }
  return res.text();
}
